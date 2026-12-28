import { initializeApp, getApps, getApp } from 'firebase/app';
import { getAuth, signOut } from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';

const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
export const auth = getAuth(app);

// Kept strictly in memory (never stored in localStorage/sessionStorage);
// page reloads seamlessly restore via the server-set HttpOnly session cookie.
let inMemoryPhoneSessionToken: string | null = null;

export function setPhoneSessionToken(token: string | null): void {
  inMemoryPhoneSessionToken = token;
}

export function clearPhoneSessionToken(): void {
  inMemoryPhoneSessionToken = null;
}

export function hasPhoneSessionToken(): boolean {
  return Boolean(inMemoryPhoneSessionToken);
}

export async function clearLegacyGoogleSession(): Promise<void> {
  try {
    await auth.authStateReady();
    if (auth.currentUser) {
      await signOut(auth);
    }
  } catch {
    // Non-blocking cleanup for previously cached browser sessions
  }
}

export async function logOut(): Promise<void> {
  const tokenToRevoke = inMemoryPhoneSessionToken;
  inMemoryPhoneSessionToken = null;

  try {
    const headers = new Headers({ 'X-Requested-With': 'fetch' });
    if (tokenToRevoke) {
      headers.set('Authorization', `Bearer ${tokenToRevoke}`);
    }
    await fetch('/api/auth/logout', {
      method: 'POST',
      credentials: 'same-origin',
      headers,
    });
  } catch (err) {
    console.warn('Phone session logout notice:', err);
  }

  await clearLegacyGoogleSession();
}

export async function authFetch(input: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  headers.set('X-Requested-With', 'fetch');

  if (inMemoryPhoneSessionToken) {
    headers.set('Authorization', `Bearer ${inMemoryPhoneSessionToken}`);
  }
  // Otherwise, credentials: 'same-origin' automatically sends the HttpOnly staff session cookie.

  if (typeof init.body === 'string' && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  return fetch(input, {
    ...init,
    credentials: 'same-origin',
    headers,
  });
}
