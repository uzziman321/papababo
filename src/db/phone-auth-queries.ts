import crypto from 'crypto';
import { and, desc, eq, gte, inArray, isNull } from 'drizzle-orm';
import { db, formatDatabaseError } from './index.ts';
import {
  ensurePriestRecord,
  getPhoneSuffix9,
  normalizePhoneCanonical,
  normalizeUser,
  type DbUser,
  type UserRole,
} from './queries.ts';
import {
  groupLeaders,
  groups,
  members,
  phoneLoginCodes,
  priests,
  staffSessions,
  trustedDevices,
  users,
} from './schema.ts';

const OTP_TTL_MS = 5 * 60 * 1000; // 5 minutes
const OTP_MAX_ATTEMPTS = 5;
const OTP_RATE_LIMIT_WINDOW_MS = 10 * 60 * 1000; // 10 minutes
const OTP_RATE_LIMIT_MAX = 3;
export const STAFF_SESSION_MAX_AGE_SECONDS = 365 * 24 * 60 * 60; // 365 days
export const TRUSTED_DEVICE_MAX_AGE_SECONDS = 365 * 24 * 60 * 60; // 365 days
const SESSION_TTL_MS = STAFF_SESSION_MAX_AGE_SECONDS * 1000;
const SESSION_SLIDING_REFRESH_THRESHOLD_MS = 300 * 24 * 60 * 60 * 1000; // refresh when < 300 days left
const TRUSTED_DEVICE_TTL_MS = TRUSTED_DEVICE_MAX_AGE_SECONDS * 1000;

function hashOtp(salt: string, code: string): string {
  return crypto.createHash('sha256').update(`${salt}:${code}`, 'utf8').digest('hex');
}

function hashSessionToken(token: string): string {
  return crypto.createHash('sha256').update(token, 'utf8').digest('hex');
}

function phonesMatch(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b) return false;
  const ca = normalizePhoneCanonical(a);
  const cb = normalizePhoneCanonical(b);
  if (ca && cb && ca === cb) return true;
  const sa = getPhoneSuffix9(a);
  const sb = getPhoneSuffix9(b);
  return sa.length === 9 && sa === sb;
}

export function isAllowedWebStaffRole(role: UserRole): boolean {
  return role === 'admin' || role === 'priest' || role === 'group_leader';
}

export async function findStaffUserByPhone(rawPhone: string): Promise<{
  row: typeof users.$inferSelect;
  user: DbUser;
} | null> {
  const canonical = normalizePhoneCanonical(rawPhone);
  const suffix = getPhoneSuffix9(rawPhone);
  if (!canonical || suffix.length < 7) return null;

  try {
    // Strictly check the Admin-managed users table ONLY (never allow members-only records to sign in)
    const allUsers = await db.select().from(users);
    const matched = allUsers.find((u) => Boolean(u.phone) && phonesMatch(u.phone, rawPhone));
    if (matched) {
      return { row: matched, user: normalizeUser(matched) };
    }

    return null;
  } catch (error) {
    const dbErr = formatDatabaseError(error);
    console.error('findStaffUserByPhone database error:', dbErr.logDetail);
    throw new Error(dbErr.clientMessage, { cause: error });
  }
}

export async function isPhoneAlreadyUsedByMemberOnly(rawPhone: string): Promise<boolean> {
  try {
    const allMembers = await db
      .select({ id: members.id, phone: members.phone, isActive: members.isActive })
      .from(members);
    return allMembers.some((m) => m.isActive && phonesMatch(m.phone, rawPhone));
  } catch (error) {
    const dbErr = formatDatabaseError(error);
    console.error('isPhoneAlreadyUsedByMemberOnly database error:', dbErr.logDetail);
    throw new Error(dbErr.clientMessage, { cause: error });
  }
}

export async function resolveTelegramChatIdForStaffUser(
  userId: number,
  rawPhone: string,
): Promise<string | null> {
  try {
    const userRows = await db.select().from(users).where(eq(users.id, userId)).limit(1);
    const userRow = userRows[0];
    if (!userRow) return null;
    if (userRow.telegramChatId) return userRow.telegramChatId;

    // Check linked priest profile
    const priestRows = await db
      .select({ telegramChatId: priests.telegramChatId })
      .from(priests)
      .where(eq(priests.userId, userId))
      .limit(1);
    if (priestRows[0]?.telegramChatId) {
      await db
        .update(users)
        .set({ telegramChatId: priestRows[0].telegramChatId, updatedAt: new Date() })
        .where(eq(users.id, userId));
      return priestRows[0].telegramChatId;
    }

    // Check if this staff member already linked their phone as a congregation member on Telegram
    const memberRows = await db
      .select({ phone: members.phone, telegramChatId: members.telegramChatId })
      .from(members);
    const matchedMember = memberRows.find(
      (m) => Boolean(m.telegramChatId) && phonesMatch(m.phone, rawPhone),
    );
    if (matchedMember?.telegramChatId) {
      await db
        .update(users)
        .set({ telegramChatId: matchedMember.telegramChatId, updatedAt: new Date() })
        .where(eq(users.id, userId));
      return matchedMember.telegramChatId;
    }

    return null;
  } catch (error) {
    const dbErr = formatDatabaseError(error);
    console.error('resolveTelegramChatIdForStaffUser database error:', dbErr.logDetail);
    throw new Error(dbErr.clientMessage, { cause: error });
  }
}

export async function linkStaffTelegramByPhone(
  rawPhone: string,
  telegramChatId: string,
): Promise<{ user: DbUser } | null> {
  const found = await findStaffUserByPhone(rawPhone);
  if (!found) return null;
  if (found.user.role === 'pending' || !found.user.isActive) return null;

  const canonical = found.row.phone || normalizePhoneCanonical(rawPhone);
  const updated = await db
    .update(users)
    .set({
      phone: canonical,
      telegramChatId,
      updatedAt: new Date(),
    })
    .where(eq(users.id, found.row.id))
    .returning();

  // Also sync priest Telegram Chat ID if they have a priest profile and none is set yet
  if (found.user.role === 'priest' || found.user.role === 'admin') {
    const existingPriest = await db
      .select()
      .from(priests)
      .where(eq(priests.userId, found.row.id))
      .limit(1);
    if (existingPriest[0] && !existingPriest[0].telegramChatId) {
      await db
        .update(priests)
        .set({ telegramChatId, phone: existingPriest[0].phone || canonical })
        .where(eq(priests.id, existingPriest[0].id));
    }
  }

  return { user: normalizeUser(updated[0] ?? found.row) };
}

export async function createPhoneOtpCode(
  userId: number,
  rawPhone: string,
): Promise<{ id: number; code: string; expiresAt: Date } | { error: string; status: number }> {
  const canonicalPhone = normalizePhoneCanonical(rawPhone);
  const windowStart = new Date(Date.now() - OTP_RATE_LIMIT_WINDOW_MS);

  try {
    const recentCodes = await db
      .select({ id: phoneLoginCodes.id })
      .from(phoneLoginCodes)
      .where(
        and(
          eq(phoneLoginCodes.phone, canonicalPhone),
          gte(phoneLoginCodes.createdAt, windowStart),
        ),
      );

    if (recentCodes.length >= OTP_RATE_LIMIT_MAX) {
      return {
        error: 'Too many login code requests. Please wait a few minutes before requesting another code.',
        status: 429,
      };
    }

    // Invalidate any earlier unconsumed codes for this user so only the newest code works
    await db
      .update(phoneLoginCodes)
      .set({ consumedAt: new Date() })
      .where(and(eq(phoneLoginCodes.userId, userId), isNull(phoneLoginCodes.consumedAt)));

    const code = crypto.randomInt(100000, 1000000).toString();
    const codeSalt = crypto.randomBytes(16).toString('hex');
    const codeHash = hashOtp(codeSalt, code);
    const expiresAt = new Date(Date.now() + OTP_TTL_MS);

    const inserted = await db
      .insert(phoneLoginCodes)
      .values({
        userId,
        phone: canonicalPhone,
        codeSalt,
        codeHash,
        attempts: 0,
        expiresAt,
      })
      .returning({ id: phoneLoginCodes.id });

    return { id: inserted[0].id, code, expiresAt };
  } catch (error) {
    const dbErr = formatDatabaseError(error);
    console.error('createPhoneOtpCode database error:', dbErr.logDetail);
    throw new Error(dbErr.clientMessage, { cause: error });
  }
}

export async function deletePhoneOtpCodeById(otpId: number): Promise<void> {
  try {
    await db.delete(phoneLoginCodes).where(eq(phoneLoginCodes.id, otpId));
  } catch (error) {
    const dbErr = formatDatabaseError(error);
    console.error('deletePhoneOtpCodeById warning:', dbErr.logDetail);
  }
}

export async function createStaffSessionForUser(userId: number): Promise<string> {
  const sessionToken = `ph_${crypto.randomBytes(32).toString('base64url')}`;
  const tokenHash = hashSessionToken(sessionToken);
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS);

  await db.insert(staffSessions).values({
    userId,
    tokenHash,
    expiresAt,
  });

  return sessionToken;
}

export async function createTrustedDeviceForUser(userId: number): Promise<string> {
  const deviceToken = `td_${crypto.randomBytes(32).toString('base64url')}`;
  const tokenHash = hashSessionToken(deviceToken);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + TRUSTED_DEVICE_TTL_MS);

  await db.insert(trustedDevices).values({
    userId,
    tokenHash,
    expiresAt,
    lastUsedAt: now,
  });

  return deviceToken;
}

export async function verifyTrustedDeviceForUser(
  rawToken: string | null | undefined,
  expectedUserId: number,
): Promise<boolean> {
  if (!rawToken || !rawToken.startsWith('td_')) return false;
  const tokenHash = hashSessionToken(rawToken);
  const rows = await db
    .select({
      deviceId: trustedDevices.id,
      userId: trustedDevices.userId,
      expiresAt: trustedDevices.expiresAt,
      revokedAt: trustedDevices.revokedAt,
      user: users,
    })
    .from(trustedDevices)
    .innerJoin(users, eq(users.id, trustedDevices.userId))
    .where(eq(trustedDevices.tokenHash, tokenHash))
    .limit(1);

  const row = rows[0];
  if (!row) return false;
  if (row.userId !== expectedUserId) return false;
  if (row.revokedAt !== null || row.expiresAt.getTime() < Date.now()) {
    return false;
  }
  if (!row.user.isActive || !row.user.phone) return false;
  if (!isAllowedWebStaffRole(normalizeUser(row.user).role)) return false;

  const now = new Date();
  await db
    .update(trustedDevices)
    .set({
      lastUsedAt: now,
      expiresAt: new Date(now.getTime() + TRUSTED_DEVICE_TTL_MS),
    })
    .where(eq(trustedDevices.id, row.deviceId));

  return true;
}

export async function verifyPhoneOtpAndCreateSession(
  rawPhone: string,
  rawCode: string,
): Promise<
  { sessionToken: string; trustedDeviceToken: string; user: DbUser } | { error: string; status: number }
> {
  const canonicalPhone = normalizePhoneCanonical(rawPhone);
  const cleanedCode = rawCode.replace(/\D/g, '').trim();

  if (!canonicalPhone || cleanedCode.length !== 6) {
    return { error: 'Please enter a valid phone number and 6-digit code.', status: 400 };
  }

  const latestRows = await db
    .select()
    .from(phoneLoginCodes)
    .where(
      and(
        eq(phoneLoginCodes.phone, canonicalPhone),
        isNull(phoneLoginCodes.consumedAt),
      ),
    )
    .orderBy(desc(phoneLoginCodes.createdAt))
    .limit(1);

  const record = latestRows[0];
  if (!record) {
    return { error: 'No active login code found. Please request a new code.', status: 400 };
  }

  if (record.expiresAt.getTime() < Date.now()) {
    await db
      .update(phoneLoginCodes)
      .set({ consumedAt: new Date() })
      .where(eq(phoneLoginCodes.id, record.id));
    return { error: 'This login code has expired. Please request a new code.', status: 400 };
  }

  if (record.attempts >= OTP_MAX_ATTEMPTS) {
    await db
      .update(phoneLoginCodes)
      .set({ consumedAt: new Date() })
      .where(eq(phoneLoginCodes.id, record.id));
    return {
      error: 'Too many incorrect attempts. Please request a new 6-digit code.',
      status: 429,
    };
  }

  const expectedBuf = Buffer.from(record.codeHash, 'hex');
  const actualBuf = Buffer.from(hashOtp(record.codeSalt, cleanedCode), 'hex');
  const isMatch =
    expectedBuf.length === actualBuf.length && crypto.timingSafeEqual(expectedBuf, actualBuf);

  if (!isMatch) {
    const nextAttempts = record.attempts + 1;
    await db
      .update(phoneLoginCodes)
      .set({
        attempts: nextAttempts,
        consumedAt: nextAttempts >= OTP_MAX_ATTEMPTS ? new Date() : null,
      })
      .where(eq(phoneLoginCodes.id, record.id));
    return {
      error:
        nextAttempts >= OTP_MAX_ATTEMPTS
          ? 'Too many incorrect attempts. Please request a new 6-digit code.'
          : 'Incorrect 6-digit code. Please check Telegram and try again.',
      status: 401,
    };
  }

  // Consume OTP atomically (single-use compare-and-set prevents concurrent replay)
  const consumedRows = await db
    .update(phoneLoginCodes)
    .set({ consumedAt: new Date() })
    .where(and(eq(phoneLoginCodes.id, record.id), isNull(phoneLoginCodes.consumedAt)))
    .returning({ id: phoneLoginCodes.id });

  if (consumedRows.length === 0) {
    return { error: 'This login code has already been used. Please request a new code.', status: 400 };
  }

  const userRows = await db.select().from(users).where(eq(users.id, record.userId)).limit(1);
  const userRow = userRows[0];
  if (!userRow || !userRow.isActive || !userRow.phone) {
    return { error: 'This staff account is inactive or not registered on the Admin page.', status: 403 };
  }

  const normalized = normalizeUser(userRow);
  if (!isAllowedWebStaffRole(normalized.role)) {
    return {
      error: 'Only accounts registered on the Admin page are allowed to log in.',
      status: 403,
    };
  }

  const [sessionToken, trustedDeviceToken] = await Promise.all([
    createStaffSessionForUser(userRow.id),
    createTrustedDeviceForUser(userRow.id),
  ]);

  return { sessionToken, trustedDeviceToken, user: normalized };
}

export async function verifyStaffSessionToken(rawToken: string): Promise<DbUser | null> {
  if (!rawToken || !rawToken.startsWith('ph_')) return null;
  const tokenHash = hashSessionToken(rawToken);
  const rows = await db
    .select({
      sessionId: staffSessions.id,
      expiresAt: staffSessions.expiresAt,
      revokedAt: staffSessions.revokedAt,
      user: users,
    })
    .from(staffSessions)
    .innerJoin(users, eq(users.id, staffSessions.userId))
    .where(eq(staffSessions.tokenHash, tokenHash))
    .limit(1);

  const row = rows[0];
  if (!row) return null;
  const nowMs = Date.now();
  if (row.revokedAt !== null || row.expiresAt.getTime() < nowMs) {
    return null;
  }
  if (!row.user.isActive || !row.user.phone) return null;

  const normalized = normalizeUser(row.user);
  if (!isAllowedWebStaffRole(normalized.role)) return null;

  // Sliding session renewal so active staff stay signed in across reloads/reopens
  if (row.expiresAt.getTime() - nowMs < SESSION_SLIDING_REFRESH_THRESHOLD_MS) {
    await db
      .update(staffSessions)
      .set({ expiresAt: new Date(nowMs + SESSION_TTL_MS) })
      .where(eq(staffSessions.id, row.sessionId))
      .catch(() => {
        // Non-fatal sliding renewal failure
      });
  }

  return normalized;
}

export async function revokeStaffSessionToken(rawToken: string): Promise<void> {
  if (!rawToken || !rawToken.startsWith('ph_')) return;
  const tokenHash = hashSessionToken(rawToken);
  await db
    .update(staffSessions)
    .set({ revokedAt: new Date() })
    .where(and(eq(staffSessions.tokenHash, tokenHash), isNull(staffSessions.revokedAt)));
}

export async function revokeAllSessionsAndTrustedDevicesForUser(userId: number): Promise<void> {
  const now = new Date();
  await Promise.all([
    db
      .update(staffSessions)
      .set({ revokedAt: now })
      .where(and(eq(staffSessions.userId, userId), isNull(staffSessions.revokedAt))),
    db
      .update(trustedDevices)
      .set({ revokedAt: now })
      .where(and(eq(trustedDevices.userId, userId), isNull(trustedDevices.revokedAt))),
  ]);
}

export async function createStaffUserByPhone(input: {
  displayName: string;
  christianName: string;
  phone: string;
  role: Exclude<UserRole, 'pending'>;
  groupIds: number[];
}): Promise<{ user: DbUser } | { error: string; status: number }> {
  const rawPhone = (input.phone ?? '').trim();
  const cleanChristianName = (input.christianName ?? '')
    .replace(/[\u0000-\u001F\u007F]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (cleanChristianName.length < 2 || cleanChristianName.length > 120) {
    return {
      error: 'Please enter a valid Christian name / የክርስትና ስም (2 to 120 characters).',
      status: 400,
    };
  }

  if (!rawPhone) {
    return {
      error: 'Please enter a mobile phone number (e.g. 0911223344).',
      status: 400,
    };
  }

  const parsedPhone = normalizePhoneCanonical(rawPhone);
  const suffix = getPhoneSuffix9(rawPhone);
  if (!parsedPhone || suffix.length < 7) {
    return { error: 'Please enter a valid mobile phone number (e.g. 0911223344).', status: 400 };
  }
  const canonicalPhone = parsedPhone;

  // Enforce canonical phone uniqueness across all staff accounts
  const existingUsers = await db.select().from(users);
  if (existingUsers.some((u) => phonesMatch(u.phone, canonicalPhone))) {
    return {
      error: 'A staff account with this mobile phone number already exists.',
      status: 409,
    };
  }

  // Auto-resolve Telegram chat ID if this phone already linked via the bot as a member
  const memberRows = await db
    .select({ phone: members.phone, telegramChatId: members.telegramChatId })
    .from(members);
  const matchedMember = memberRows.find(
    (m) => Boolean(m.telegramChatId) && phonesMatch(m.phone, canonicalPhone),
  );
  const matchedTelegramChatId = matchedMember?.telegramChatId ?? null;

  const uid = `phone:${crypto.randomUUID()}`;
  const inserted = await db
    .insert(users)
    .values({
      uid,
      email: null,
      phone: canonicalPhone,
      telegramChatId: matchedTelegramChatId,
      displayName: input.displayName.trim(),
      christianName: cleanChristianName,
      role: input.role,
      preferredLanguage: 'am',
      preferredCalendar: 'ethiopian',
      isActive: true,
    })
    .returning();

  const created = inserted[0];

  if (input.role === 'priest') {
    const priest = await ensurePriestRecord(created.id);
    if (priest && (canonicalPhone || matchedTelegramChatId)) {
      await db
        .update(priests)
        .set({
          phone: canonicalPhone ?? priest.phone,
          telegramChatId: priest.telegramChatId ?? matchedTelegramChatId ?? null,
        })
        .where(eq(priests.id, priest.id));
    }
  }

  if (input.role === 'group_leader' && input.groupIds.length > 0) {
    const validGroups = await db
      .select({ id: groups.id })
      .from(groups)
      .where(inArray(groups.id, input.groupIds));
    if (validGroups.length > 0) {
      await db.insert(groupLeaders).values(
        validGroups.map((g) => ({
          userId: created.id,
          groupId: g.id,
        })),
      );
    }
  }

  return { user: normalizeUser(created) };
}
