import type { Request, Response, NextFunction } from 'express';
import type { DbUser } from '../db/queries.ts';
import { verifyStaffSessionToken } from '../db/phone-auth-queries.ts';

export const STAFF_SESSION_COOKIE_NAME = 'megabe_staff_sid';
export const TRUSTED_DEVICE_COOKIE_NAME = 'megabe_trusted_device';

export interface AuthRequest extends Request {
  dbUser?: DbUser;
  phoneSessionToken?: string;
  authMethod?: 'phone';
}

export function extractCookieValue(req: Request, name: string): string | null {
  const cookieHeader = req.headers.cookie;
  if (!cookieHeader) return null;
  const parts = cookieHeader.split(';');
  for (const part of parts) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    if (key === name) {
      try {
        return decodeURIComponent(part.slice(idx + 1).trim());
      } catch {
        return part.slice(idx + 1).trim();
      }
    }
  }
  return null;
}

export function isCsrfSafeForCookieMutation(req: Request): boolean {
  const method = req.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') {
    return true;
  }
  // Custom header set by browser fetch (cannot be forged cross-origin without CORS preflight)
  if (req.header('x-requested-with') === 'fetch') {
    return true;
  }
  // Fallback: verify Origin matches current Host / X-Forwarded-Host
  const origin = req.header('origin');
  const host = (req.header('x-forwarded-host') || req.header('host') || '').split(',')[0]?.trim();
  if (origin && host) {
    try {
      const originHost = new URL(origin).host;
      return originHost === host;
    } catch {
      return false;
    }
  }
  return false;
}

export const requireAuth = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  const authHeader = req.headers.authorization;
  const bearerToken =
    authHeader && authHeader.startsWith('Bearer ')
      ? authHeader.slice('Bearer '.length).trim()
      : '';

  // 1. Phone-authenticated opaque session token via Authorization header
  if (bearerToken.startsWith('ph_')) {
    try {
      const dbUser = await verifyStaffSessionToken(bearerToken);
      if (!dbUser) {
        res.status(401).json({ error: 'Unauthorized: Invalid or expired phone session.' });
        return;
      }
      req.dbUser = dbUser;
      req.phoneSessionToken = bearerToken;
      req.authMethod = 'phone';
      next();
      return;
    } catch (error) {
      console.error('Phone session verification failed:', error);
      res.status(401).json({ error: 'Unauthorized: Could not verify phone session.' });
      return;
    }
  }

  // 2. HttpOnly cookie fallback for phone-authenticated staff (enforces CSRF header/origin on mutations)
  const cookieToken = extractCookieValue(req, STAFF_SESSION_COOKIE_NAME);
  if (cookieToken && cookieToken.startsWith('ph_')) {
    if (!isCsrfSafeForCookieMutation(req)) {
      res.status(403).json({ error: 'Forbidden: Missing required request verification header.' });
      return;
    }
    try {
      const dbUser = await verifyStaffSessionToken(cookieToken);
      if (!dbUser) {
        res.status(401).json({ error: 'Unauthorized: Session expired. Please sign in again.' });
        return;
      }
      req.dbUser = dbUser;
      req.phoneSessionToken = cookieToken;
      req.authMethod = 'phone';
      next();
      return;
    } catch (error) {
      console.error('Cookie session verification failed:', error);
      res.status(401).json({ error: 'Unauthorized: Could not verify session.' });
      return;
    }
  }

  res.status(401).json({ error: 'Unauthorized: Missing sign-in token.' });
};

// Strictly Admin-only: system operations, role management, parish settings, group creation
export const requireAdmin = (
  req: AuthRequest,
  res: Response,
  next: NextFunction,
): void => {
  if (!req.dbUser || req.dbUser.role !== 'admin') {
    res.status(403).json({
      error: 'Forbidden: This resource is restricted to System Administrators.',
    });
    return;
  }
  next();
};

// PRIVACY RULE #1: Enforced strictly on the server — Group Leaders can NEVER access consultation data or member call profiles.
export const requirePriestOrAdmin = (
  req: AuthRequest,
  res: Response,
  next: NextFunction,
): void => {
  if (!req.dbUser || (req.dbUser.role !== 'priest' && req.dbUser.role !== 'admin')) {
    res.status(403).json({
      error: 'Forbidden: This resource is restricted to Megabe Aelaf and Administrators.',
    });
    return;
  }
  next();
};

// Group operations: creating/publishing events, viewing/managing contributions & payment reminders, fundraising
export const requireLeaderOrAdmin = (
  req: AuthRequest,
  res: Response,
  next: NextFunction,
): void => {
  if (!req.dbUser || (req.dbUser.role !== 'group_leader' && req.dbUser.role !== 'admin')) {
    res.status(403).json({
      error: 'Forbidden: This action is restricted to Group Leaders and Administrators.',
    });
    return;
  }
  next();
};

// Approved web application staff (Admin, Megabe Aelaf, Group Leaders — Congregation Members use Telegram exclusively)
export const requireStaff = (
  req: AuthRequest,
  res: Response,
  next: NextFunction,
): void => {
  if (
    !req.dbUser ||
    (req.dbUser.role !== 'admin' &&
      req.dbUser.role !== 'priest' &&
      req.dbUser.role !== 'group_leader')
  ) {
    res.status(403).json({
      error: 'Forbidden: Web app access is restricted to approved Admin, Megabe Aelaf, and Group Leader accounts.',
    });
    return;
  }
  next();
};
