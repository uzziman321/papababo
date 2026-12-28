import { and, desc, eq, inArray, isNotNull } from 'drizzle-orm';
import { db } from './index.ts';
import { members, priests, staffAlertReads, staffAlerts, users } from './schema.ts';
import { getPhoneSuffix9 } from './queries.ts';
import { formatNameWithChristianName } from '../lib/member-name.ts';

export interface StaffNotificationRecipient {
  userId: number;
  role: 'admin' | 'priest' | 'group_leader';
  displayName: string;
  telegramChatId: string;
}

/**
 * Resolves deduplicated private Telegram chat IDs for all active Priests,
 * Organizers (group_leader), and Admins so each receives a private notification
 * when a new member registers on Telegram.
 */
export async function listStaffNotificationTelegramRecipients(
  excludeChatId?: string | null,
): Promise<StaffNotificationRecipient[]> {
  const excluded = excludeChatId?.trim() || '';

  const [staffUsers, priestProfiles, linkedMembers] = await Promise.all([
    db
      .select({
        id: users.id,
        role: users.role,
        displayName: users.displayName,
        phone: users.phone,
        telegramChatId: users.telegramChatId,
      })
      .from(users)
      .where(
        and(
          eq(users.isActive, true),
          inArray(users.role, ['priest', 'group_leader', 'admin']),
        ),
      ),
    db
      .select({
        userId: priests.userId,
        phone: priests.phone,
        telegramChatId: priests.telegramChatId,
      })
      .from(priests)
      .where(eq(priests.isActive, true)),
    db
      .select({
        userId: members.userId,
        phone: members.phone,
        telegramChatId: members.telegramChatId,
      })
      .from(members)
      .where(and(eq(members.isActive, true), isNotNull(members.telegramChatId))),
  ]);

  const priestByUserId = new Map(priestProfiles.map((p) => [p.userId, p]));
  const memberChatByUserId = new Map<number, string>();
  const memberChatByPhoneSuffix = new Map<string, string>();

  for (const m of linkedMembers) {
    const cid = m.telegramChatId?.trim();
    if (!cid) continue;
    if (m.userId !== null && !memberChatByUserId.has(m.userId)) {
      memberChatByUserId.set(m.userId, cid);
    }
    const suf = getPhoneSuffix9(m.phone);
    if (suf.length >= 8 && !memberChatByPhoneSuffix.has(suf)) {
      memberChatByPhoneSuffix.set(suf, cid);
    }
  }

  const seenChatIds = new Set<string>();
  const recipients: StaffNotificationRecipient[] = [];

  for (const u of staffUsers) {
    const priestInfo = priestByUserId.get(u.id);
    const phone = (u.phone || priestInfo?.phone || '').trim();
    const suf = getPhoneSuffix9(phone);

    const chatId =
      u.telegramChatId?.trim() ||
      priestInfo?.telegramChatId?.trim() ||
      memberChatByUserId.get(u.id) ||
      (suf.length >= 8 ? memberChatByPhoneSuffix.get(suf) : undefined) ||
      '';

    if (!chatId || chatId === excluded || seenChatIds.has(chatId)) {
      continue;
    }

    seenChatIds.add(chatId);
    recipients.push({
      userId: u.id,
      role: u.role as 'admin' | 'priest' | 'group_leader',
      displayName: u.displayName?.trim() || 'Staff',
      telegramChatId: chatId,
    });
  }

  return recipients;
}

export async function createNewMemberRegistrationAlert(params: {
  memberId: number;
  fullName: string;
  christianName?: string | null;
  phone: string;
  telegramUsername: string | null;
}) {
  const displayLabel = formatNameWithChristianName(params.christianName, params.fullName);
  const cleanPhone = params.phone.trim();
  const cleanUsername = params.telegramUsername?.replace(/^@+/, '').trim() || null;
  const tgHandle = cleanUsername ? ` (@${cleanUsername})` : '';

  const [created] = await db
    .insert(staffAlerts)
    .values({
      alertType: 'new_member_telegram',
      memberId: params.memberId,
      titleEn: `New Member Registered: ${displayLabel}`,
      titleAm: `አዲስ አባል ተመዝግቧል፦ ${displayLabel}`,
      bodyEn: `${displayLabel}${tgHandle} registered via Telegram (${cleanPhone}).`,
      bodyAm: `${displayLabel}${tgHandle} በTelegram ተመዝግበዋል (${cleanPhone})።`,
      telegramSentCount: 0,
    })
    .returning();

  return created;
}

export async function updateStaffAlertTelegramSentCount(alertId: number, sentCount: number) {
  await db
    .update(staffAlerts)
    .set({ telegramSentCount: Math.max(0, Math.round(sentCount)) })
    .where(eq(staffAlerts.id, alertId));
}

export async function listStaffAlertsForUser(userId: number, limitCount = 30) {
  const safeLimit = Math.max(1, Math.min(100, Math.round(limitCount)));
  const [alerts, reads] = await Promise.all([
    db
      .select({
        id: staffAlerts.id,
        alertType: staffAlerts.alertType,
        memberId: staffAlerts.memberId,
        titleEn: staffAlerts.titleEn,
        titleAm: staffAlerts.titleAm,
        bodyEn: staffAlerts.bodyEn,
        bodyAm: staffAlerts.bodyAm,
        telegramSentCount: staffAlerts.telegramSentCount,
        createdAt: staffAlerts.createdAt,
      })
      .from(staffAlerts)
      .orderBy(desc(staffAlerts.createdAt))
      .limit(safeLimit),
    db
      .select({ alertId: staffAlertReads.alertId })
      .from(staffAlertReads)
      .where(eq(staffAlertReads.userId, userId)),
  ]);

  const readIds = new Set(reads.map((r) => r.alertId));
  const items = alerts.map((a) => ({
    ...a,
    isRead: readIds.has(a.id),
  }));

  const unreadCount = items.filter((a) => !a.isRead).length;
  return { alerts: items, unreadCount };
}

export async function markStaffAlertRead(userId: number, alertId: number) {
  const exists = await db
    .select({ id: staffAlerts.id })
    .from(staffAlerts)
    .where(eq(staffAlerts.id, alertId))
    .limit(1);
  if (exists.length === 0) {
    return { ok: false as const, status: 404 as const, error: 'Alert not found.' };
  }

  await db
    .insert(staffAlertReads)
    .values({ alertId, userId })
    .onConflictDoNothing({
      target: [staffAlertReads.alertId, staffAlertReads.userId],
    });

  return { ok: true as const };
}

export async function markAllStaffAlertsRead(userId: number) {
  const recentAlerts = await db
    .select({ id: staffAlerts.id })
    .from(staffAlerts)
    .orderBy(desc(staffAlerts.createdAt))
    .limit(100);

  if (recentAlerts.length === 0) {
    return { ok: true as const, markedCount: 0 };
  }

  const existingReads = await db
    .select({ alertId: staffAlertReads.alertId })
    .from(staffAlertReads)
    .where(eq(staffAlertReads.userId, userId));
  const readSet = new Set(existingReads.map((r) => r.alertId));

  const toInsert = recentAlerts
    .filter((a) => !readSet.has(a.id))
    .map((a) => ({ alertId: a.id, userId }));

  if (toInsert.length > 0) {
    await db
      .insert(staffAlertReads)
      .values(toInsert)
      .onConflictDoNothing({
        target: [staffAlertReads.alertId, staffAlertReads.userId],
      });
  }

  return { ok: true as const, markedCount: toInsert.length };
}
