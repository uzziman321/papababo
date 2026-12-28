import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, lte } from 'drizzle-orm';
import { db } from './index.ts';
import {
  contributionAuditLogs,
  contributions,
  consultations,
  eventRsvps,
  events,
  fundraisingCampaigns,
  groups,
  members,
  priests,
  scheduledMessages,
  users,
} from './schema.ts';
import { getAllowedGroupIdsForUser } from './community-queries.ts';
import { getOrCreateParishSettings, type UserRole } from './queries.ts';
import {
  bookSingleConsultationForPriest,
  getPriestDailyDashboard,
  getPriestIdForUser,
} from './pastoral-queries.ts';
import {
  formatEatTime,
  formatParishDate,
  getEatDateParts,
  gregorianToEthiopian,
} from '../lib/ethiopian-calendar.ts';
import { normalizeEthiopianPhone } from '../lib/scheduler.ts';
import { formatNameWithChristianName, sanitizePersonName } from '../lib/member-name.ts';

// --- Messaging Hub Queries (Role & Group Scoped) ---

export async function listRecipientMembersForUser(userId: number, role: UserRole) {
  const allowedGroupIds = await getAllowedGroupIdsForUser(userId, role);

  if (allowedGroupIds !== 'all' && allowedGroupIds.length === 0) {
    return [];
  }

  // PRIVACY RULE #1: Never select consultation fields in group/messaging projections
  const baseQuery = db
    .select({
      id: members.id,
      fullName: members.fullName,
      fullNameAm: members.fullNameAm,
      phone: members.phone,
      groupId: members.groupId,
      groupNameEn: groups.nameEn,
      groupNameAm: groups.nameAm,
      hasTelegram: isNotNull(members.telegramChatId),
      contributionOptOut: members.contributionOptOut,
    })
    .from(members)
    .leftJoin(groups, eq(members.groupId, groups.id));

  if (Array.isArray(allowedGroupIds)) {
    return baseQuery
      .where(and(eq(members.isActive, true), inArray(members.groupId, allowedGroupIds)))
      .orderBy(asc(members.fullName));
  }

  return baseQuery.where(eq(members.isActive, true)).orderBy(asc(members.fullName));
}

export async function listMessagesForUser(userId: number, role: UserRole) {
  const allowedGroupIds = await getAllowedGroupIdsForUser(userId, role);
  if (allowedGroupIds !== 'all' && allowedGroupIds.length === 0) {
    return [];
  }

  const rows = await db
    .select({
      id: scheduledMessages.id,
      createdByUserId: scheduledMessages.createdByUserId,
      creatorName: users.displayName,
      groupId: scheduledMessages.groupId,
      groupNameEn: groups.nameEn,
      groupNameAm: groups.nameAm,
      targetMemberId: scheduledMessages.targetMemberId,
      targetMemberName: members.fullName,
      targetUserId: scheduledMessages.targetUserId,
      campaignId: scheduledMessages.campaignId,
      campaignTitleEn: fundraisingCampaigns.titleEn,
      eventId: scheduledMessages.eventId,
      eventTitleEn: events.titleEn,
      messageType: scheduledMessages.messageType,
      bodyText: scheduledMessages.bodyText,
      scheduledFor: scheduledMessages.scheduledFor,
      status: scheduledMessages.status,
      sentCount: scheduledMessages.sentCount,
      sentAt: scheduledMessages.sentAt,
      createdAt: scheduledMessages.createdAt,
    })
    .from(scheduledMessages)
    .leftJoin(users, eq(scheduledMessages.createdByUserId, users.id))
    .leftJoin(groups, eq(scheduledMessages.groupId, groups.id))
    .leftJoin(members, eq(scheduledMessages.targetMemberId, members.id))
    .leftJoin(fundraisingCampaigns, eq(scheduledMessages.campaignId, fundraisingCampaigns.id))
    .leftJoin(events, eq(scheduledMessages.eventId, events.id))
    .where(Array.isArray(allowedGroupIds) ? inArray(scheduledMessages.groupId, allowedGroupIds) : undefined)
    .orderBy(desc(scheduledMessages.scheduledFor))
    .limit(100);

  const targetUserIds = Array.from(
    new Set(rows.map((r) => r.targetUserId).filter((id): id is number => id !== null)),
  );
  const targetUserMap = new Map<number, { displayName: string; role: string }>();
  if (targetUserIds.length > 0) {
    const targetUsers = await db
      .select({ id: users.id, displayName: users.displayName, role: users.role })
      .from(users)
      .where(inArray(users.id, targetUserIds));
    for (const u of targetUsers) {
      targetUserMap.set(u.id, { displayName: u.displayName, role: u.role });
    }
  }

  return rows.map((r) => ({
    ...r,
    targetUserName: r.targetUserId ? (targetUserMap.get(r.targetUserId)?.displayName ?? null) : null,
    targetUserRole: r.targetUserId ? (targetUserMap.get(r.targetUserId)?.role ?? null) : null,
  }));
}

export async function createScheduledMessageForUser(input: {
  actorUserId: number;
  role: UserRole;
  messageType: 'announcement' | 'private' | 'campaign' | 'event';
  groupId?: number | null;
  targetMemberId: number | null;
  targetUserId?: number | null;
  campaignId: number | null;
  eventId: number | null;
  bodyText: string;
  scheduledFor: Date;
}) {
  if (input.role !== 'admin' && input.role !== 'priest' && input.role !== 'group_leader') {
    return { error: 'Forbidden.', status: 403 as const };
  }

  if (input.messageType === 'private') {
    if (!input.targetMemberId && !input.targetUserId) {
      return { error: 'Please select a recipient (member, organizer, or priest).', status: 400 as const };
    }
    if (input.targetMemberId) {
      const memberRows = await db
        .select({ id: members.id })
        .from(members)
        .where(and(eq(members.id, input.targetMemberId), eq(members.isActive, true)))
        .limit(1);
      if (memberRows.length === 0) {
        return { error: 'Member not found.', status: 404 as const };
      }
    } else if (input.targetUserId) {
      const userRows = await db
        .select({ id: users.id })
        .from(users)
        .where(and(eq(users.id, input.targetUserId), eq(users.isActive, true)))
        .limit(1);
      if (userRows.length === 0) {
        return { error: 'Recipient not found.', status: 404 as const };
      }
    }
  } else if (input.messageType === 'campaign') {
    if (!input.campaignId) {
      return { error: 'Please select a fundraising campaign.', status: 400 as const };
    }
    const campRows = await db
      .select({
        id: fundraisingCampaigns.id,
        approvalStatus: fundraisingCampaigns.approvalStatus,
      })
      .from(fundraisingCampaigns)
      .where(eq(fundraisingCampaigns.id, input.campaignId))
      .limit(1);
    if (campRows.length === 0) {
      return { error: 'Campaign not found.', status: 404 as const };
    }
    if (campRows[0].approvalStatus !== 'approved') {
      return {
        error: 'Campaign must be approved by the Priest or Admin before broadcasting to members.',
        status: 400 as const,
      };
    }
  } else if (input.messageType === 'event') {
    if (!input.eventId) {
      return { error: 'Please select an event.', status: 400 as const };
    }
    const evRows = await db
      .select({ id: events.id, approvalStatus: events.approvalStatus })
      .from(events)
      .where(eq(events.id, input.eventId))
      .limit(1);
    if (evRows.length === 0) {
      return { error: 'Event not found.', status: 404 as const };
    }
    if (evRows[0].approvalStatus !== 'approved') {
      return {
        error: 'Event must be approved by the Priest or Admin before broadcasting to members.',
        status: 400 as const,
      };
    }
  }

  const inserted = await db
    .insert(scheduledMessages)
    .values({
      createdByUserId: input.actorUserId,
      groupId: null,
      targetMemberId: input.messageType === 'private' ? input.targetMemberId : null,
      targetUserId:
        input.messageType === 'private' && !input.targetMemberId ? (input.targetUserId ?? null) : null,
      campaignId: input.messageType === 'campaign' ? input.campaignId : null,
      eventId: input.messageType === 'event' ? input.eventId : null,
      messageType: input.messageType,
      bodyText: input.bodyText.trim(),
      scheduledFor: input.scheduledFor,
      status: 'queued',
      sentCount: 0,
    })
    .returning();

  return { message: inserted[0] };
}

export async function cancelScheduledMessageForUser(
  actorUserId: number,
  role: UserRole,
  messageId: number,
) {
  const existing = await db
    .select()
    .from(scheduledMessages)
    .where(eq(scheduledMessages.id, messageId))
    .limit(1);
  if (existing.length === 0) {
    return { error: 'Message not found.', status: 404 as const };
  }
  const msg = existing[0];
  if (msg.status !== 'queued') {
    return { error: 'Only queued messages can be cancelled.', status: 400 as const };
  }
  if (role === 'group_leader' && msg.createdByUserId !== actorUserId) {
    return { error: 'Forbidden: You can only cancel messages you scheduled.', status: 403 as const };
  }

  const updated = await db
    .update(scheduledMessages)
    .set({ status: 'cancelled' })
    .where(eq(scheduledMessages.id, messageId))
    .returning();

  return { message: updated[0] };
}

// --- Priest Telegram & Morning Briefing Queries (Strictly Priest-Only) ---

export async function getPriestTelegramConfig(userId: number, role?: UserRole) {
  const priestId = await getPriestIdForUser(userId, role);
  const rows = await db
    .select({
      priestId: priests.id,
      telegramChatId: priests.telegramChatId,
      morningBriefingHourEat: priests.morningBriefingHourEat,
      titleEn: priests.titleEn,
      titleAm: priests.titleAm,
    })
    .from(priests)
    .where(eq(priests.id, priestId))
    .limit(1);

  return (
    rows[0] ?? {
      priestId,
      telegramChatId: null,
      morningBriefingHourEat: 6,
      titleEn: 'Father',
      titleAm: 'አባ',
    }
  );
}

export async function updatePriestTelegramConfig(
  userId: number,
  telegramChatId: string | null,
  morningBriefingHourEat: number,
  role?: UserRole,
) {
  const priestId = await getPriestIdForUser(userId, role);
  const updated = await db
    .update(priests)
    .set({
      telegramChatId: telegramChatId?.trim() || null,
      morningBriefingHourEat,
    })
    .where(eq(priests.id, priestId))
    .returning();

  return updated[0];
}

function escapeTelegramMd(raw: string): string {
  return raw.replace(/([_*`[\]])/g, '\\$1');
}

export async function buildPriestMorningBriefingText(
  priestId: number,
  options?: { escapeMarkdown?: boolean },
): Promise<string> {
  const esc = options?.escapeMarkdown ? escapeTelegramMd : (s: string) => s;
  const dashboard = await getPriestDailyDashboard(priestId);
  const now = new Date();
  const dateEth = formatParishDate(now, 'ethiopian', 'am', true);

  const lines: string[] = [
    `🕊️ *መጋቤ አእላፍ — የዕለቱ የጥሪ መርሐ ግብር*`,
    `📅 ${dateEth}`,
    ``,
    `📞 *የዛሬ ጥሪ ቀጠሮዎች፦* ${dashboard.summary.todayCount} (${dashboard.summary.confirmedTodayCount} ያረጋገጡ)`,
  ];

  if (dashboard.todayConsultations.length === 0) {
    lines.push('', 'ለዛሬ የተያዘ የጥሪ ቀጠሮ የለም።');
  } else {
    lines.push('', '*የዛሬ ቀጠሮዎች (በኢትዮጵያ ሰዓት)፦*');
    for (const c of dashboard.todayConsultations) {
      const timeStr = formatEatTime(new Date(c.scheduledStart), 'am');
      const displayLabel = formatNameWithChristianName(
        c.memberChristianName,
        c.memberNameAm || c.memberName,
      );
      lines.push(
        `• ${timeStr} — ${esc(displayLabel)} (${esc(c.phone)}) · ${esc(c.confirmationStatus.replace(/_/g, ' '))}`,
      );
    }
  }

  return lines.join('\n');
}

export async function listActivePriestsForBriefing(currentEatHour: number) {
  return db
    .select({
      priestId: priests.id,
      telegramChatId: priests.telegramChatId,
      morningBriefingHourEat: priests.morningBriefingHourEat,
    })
    .from(priests)
    .where(
      and(
        eq(priests.isActive, true),
        isNotNull(priests.telegramChatId),
        eq(priests.morningBriefingHourEat, currentEatHour),
      ),
    );
}

// --- Dispatcher Queries ---

export async function listDueQueuedMessages(now: Date) {
  return db
    .select()
    .from(scheduledMessages)
    .where(and(eq(scheduledMessages.status, 'queued'), lte(scheduledMessages.scheduledFor, now)))
    .orderBy(asc(scheduledMessages.scheduledFor))
    .limit(50);
}

export async function resolveTelegramRecipientsForMessage(msg: {
  messageType: string;
  groupId: number | null;
  targetMemberId: number | null;
  targetUserId?: number | null;
}) {
  // Private message to one selected member
  if (msg.targetMemberId) {
    const memberRows = await db
      .select({
        id: members.id,
        fullName: members.fullName,
        phone: members.phone,
        telegramChatId: members.telegramChatId,
      })
      .from(members)
      .where(and(eq(members.id, msg.targetMemberId), eq(members.isActive, true)))
      .limit(1);
    const m = memberRows[0];
    if (!m) return [];
    if (m.telegramChatId?.trim()) {
      return [{ id: m.id, fullName: m.fullName, telegramChatId: m.telegramChatId.trim() }];
    }
    const last9 = m.phone.replace(/\D/g, '').slice(-9);
    if (last9.length >= 8) {
      const staffRows = await db
        .select({ phone: users.phone, telegramChatId: users.telegramChatId })
        .from(users)
        .where(and(eq(users.isActive, true), isNotNull(users.telegramChatId)));
      const matched = staffRows.find(
        (u) => u.phone && u.phone.replace(/\D/g, '').endsWith(last9),
      );
      if (matched?.telegramChatId?.trim()) {
        return [{ id: m.id, fullName: m.fullName, telegramChatId: matched.telegramChatId.trim() }];
      }
    }
    return [];
  }

  // Private message to one selected staff user (Organizer, Priest, or Admin)
  if (msg.targetUserId) {
    const [uRows, pRows] = await Promise.all([
      db
        .select({
          id: users.id,
          displayName: users.displayName,
          phone: users.phone,
          telegramChatId: users.telegramChatId,
        })
        .from(users)
        .where(and(eq(users.id, msg.targetUserId), eq(users.isActive, true)))
        .limit(1),
      db
        .select({ telegramChatId: priests.telegramChatId, phone: priests.phone })
        .from(priests)
        .where(and(eq(priests.userId, msg.targetUserId), eq(priests.isActive, true)))
        .limit(1),
    ]);
    const u = uRows[0];
    if (!u) return [];
    let chatId = u.telegramChatId?.trim() || pRows[0]?.telegramChatId?.trim() || null;
    if (!chatId) {
      const phoneStr = u.phone || pRows[0]?.phone || '';
      const last9 = phoneStr.replace(/\D/g, '').slice(-9);
      if (last9.length >= 8) {
        const memRows = await db
          .select({ phone: members.phone, telegramChatId: members.telegramChatId })
          .from(members)
          .where(and(eq(members.isActive, true), isNotNull(members.telegramChatId)));
        const matched = memRows.find((m) => m.phone.replace(/\D/g, '').endsWith(last9));
        chatId = matched?.telegramChatId?.trim() ?? null;
      }
    }
    if (!chatId) return [];
    return [{ id: -u.id, fullName: u.displayName || 'Staff', telegramChatId: chatId }];
  }

  const conditions = [eq(members.isActive, true), isNotNull(members.telegramChatId)];
  if (msg.groupId) {
    conditions.push(eq(members.groupId, msg.groupId));
  }
  if (msg.messageType === 'contribution_reminder') {
    conditions.push(eq(members.contributionOptOut, false));
  }

  const candidates = await db
    .select({
      id: members.id,
      fullName: members.fullName,
      telegramChatId: members.telegramChatId,
    })
    .from(members)
    .where(and(...conditions));

  if (msg.messageType === 'contribution_reminder' && candidates.length > 0) {
    const eat = getEatDateParts(new Date());
    const ec = gregorianToEthiopian(eat.year, eat.month, eat.day);
    const alreadySubmitted = await db
      .select({ memberId: contributions.memberId })
      .from(contributions)
      .where(
        and(
          eq(contributions.periodYear, ec.year),
          eq(contributions.periodMonth, ec.month),
          inArray(contributions.status, ['verified', 'pending']),
        ),
      );
    const skipIds = new Set(alreadySubmitted.map((r) => r.memberId));
    return candidates.filter((c) => !skipIds.has(c.id));
  }

  // For community-wide broadcasts (events, announcements, fundraising campaigns),
  // also deliver to linked staff accounts (Admin, Priest, Organizers) deduplicated by chat ID
  // so anyone who linked their phone via the Telegram bot receives the notification.
  if (
    !msg.groupId &&
    (msg.messageType === 'event' ||
      msg.messageType === 'announcement' ||
      msg.messageType === 'campaign')
  ) {
    const seenChatIds = new Set<string>();
    const combined: Array<{ id: number; fullName: string; telegramChatId: string | null }> = [];

    for (const c of candidates) {
      if (c.telegramChatId && !seenChatIds.has(c.telegramChatId)) {
        seenChatIds.add(c.telegramChatId);
        combined.push(c);
      }
    }

    const [linkedUsers, linkedPriests] = await Promise.all([
      db
        .select({
          id: users.id,
          displayName: users.displayName,
          telegramChatId: users.telegramChatId,
        })
        .from(users)
        .where(and(eq(users.isActive, true), isNotNull(users.telegramChatId))),
      db
        .select({
          id: priests.id,
          titleEn: priests.titleEn,
          telegramChatId: priests.telegramChatId,
        })
        .from(priests)
        .where(and(eq(priests.isActive, true), isNotNull(priests.telegramChatId))),
    ]);

    for (const u of linkedUsers) {
      if (u.telegramChatId && !seenChatIds.has(u.telegramChatId)) {
        seenChatIds.add(u.telegramChatId);
        combined.push({
          id: -u.id,
          fullName: u.displayName || 'Staff',
          telegramChatId: u.telegramChatId,
        });
      }
    }

    for (const p of linkedPriests) {
      if (p.telegramChatId && !seenChatIds.has(p.telegramChatId)) {
        seenChatIds.add(p.telegramChatId);
        combined.push({
          id: -(100000 + p.id),
          fullName: p.titleEn || 'Priest',
          telegramChatId: p.telegramChatId,
        });
      }
    }

    return combined;
  }

  return candidates;
}

export async function markScheduledMessageSent(messageId: number, sentCount: number) {
  await db
    .update(scheduledMessages)
    .set({
      status: 'sent',
      sentCount,
      sentAt: new Date(),
    })
    .where(eq(scheduledMessages.id, messageId));
}

export async function markScheduledMessageFailed(messageId: number) {
  await db
    .update(scheduledMessages)
    .set({
      status: 'failed',
      sentCount: 0,
      sentAt: new Date(),
    })
    .where(eq(scheduledMessages.id, messageId));
}

export async function listUpcomingConsultationsNeedingReminder(now: Date, withinHours = 24) {
  const cutoff = new Date(now.getTime() + withinHours * 60 * 60 * 1000);
  return db
    .select({
      consultationId: consultations.id,
      scheduledStart: consultations.scheduledStart,
      mode: consultations.mode,
      memberId: members.id,
      memberName: members.fullName,
      memberNameAm: members.fullNameAm,
      telegramChatId: members.telegramChatId,
    })
    .from(consultations)
    .innerJoin(members, eq(consultations.memberId, members.id))
    .where(
      and(
        eq(consultations.outcome, 'scheduled'),
        isNull(consultations.reminderSentAt),
        isNotNull(members.telegramChatId),
        gte(consultations.scheduledStart, now),
        lte(consultations.scheduledStart, cutoff),
      ),
    )
    .orderBy(asc(consultations.scheduledStart))
    .limit(50);
}

export async function markConsultationReminderSent(consultationId: number) {
  await db
    .update(consultations)
    .set({ reminderSentAt: new Date(), updatedAt: new Date() })
    .where(eq(consultations.id, consultationId));
}

// --- Telegram Bot Member Queries (PRIVACY RULE #3: Strict Self-Scope via telegramChatId) ---

export async function findMemberByTelegramChatId(chatId: string) {
  const rows = await db
    .select({
      id: members.id,
      priestId: members.priestId,
      groupId: members.groupId,
      fullName: members.fullName,
      fullNameAm: members.fullNameAm,
      christianName: members.christianName,
      phone: members.phone,
      telegramChatId: members.telegramChatId,
      isUrgent: members.isUrgent,
      isCommunicant: members.isCommunicant,
      contributionOptOut: members.contributionOptOut,
    })
    .from(members)
    .where(and(eq(members.telegramChatId, chatId), eq(members.isActive, true)))
    .limit(1);

  return rows[0] ?? null;
}

/**
 * Resolves the active member row for a Telegram chat ID. If this Telegram chat is
 * already linked to an active Staff account (Admin, Priest, or Organizer) that does
 * not yet have a member profile, automatically links or creates their member profile
 * so commands like /communicant, /events, /appointment, and /receipt work seamlessly
 * without asking them to re-link their phone in a loop.
 */
export async function findOrEnsureMemberByTelegramChatId(chatId: string) {
  const cleanChatId = chatId.trim();
  if (!cleanChatId) return null;

  const existing = await findMemberByTelegramChatId(cleanChatId);
  if (existing) return existing;

  const [userRows, priestRows] = await Promise.all([
    db
      .select({
        id: users.id,
        displayName: users.displayName,
        christianName: users.christianName,
        phone: users.phone,
        role: users.role,
      })
      .from(users)
      .where(and(eq(users.telegramChatId, cleanChatId), eq(users.isActive, true)))
      .limit(1),
    db
      .select({
        userId: priests.userId,
        titleEn: priests.titleEn,
        titleAm: priests.titleAm,
        phone: priests.phone,
      })
      .from(priests)
      .where(and(eq(priests.telegramChatId, cleanChatId), eq(priests.isActive, true)))
      .limit(1),
  ]);

  let staffUser = userRows[0] ?? null;
  if (!staffUser && priestRows[0]) {
    const fallback = await db
      .select({
        id: users.id,
        displayName: users.displayName,
        christianName: users.christianName,
        phone: users.phone,
        role: users.role,
      })
      .from(users)
      .where(and(eq(users.id, priestRows[0].userId), eq(users.isActive, true)))
      .limit(1);
    staffUser = fallback[0] ?? null;
  }

  if (!staffUser || staffUser.role === 'pending') {
    return null;
  }

  const rawPhone = (staffUser.phone || priestRows[0]?.phone || '').trim();
  const normalizedPhone = rawPhone ? normalizeEthiopianPhone(rawPhone) : `tg-${cleanChatId}`;
  const digitsOnly = normalizedPhone.replace(/\D/g, '');
  const last9 = digitsOnly.slice(-9);

  const priestId = await resolvePrimaryParishPriestId();
  if (!priestId) return null;

  return db.transaction(async (tx) => {
    const recheck = await tx
      .select({
        id: members.id,
        priestId: members.priestId,
        groupId: members.groupId,
        fullName: members.fullName,
        fullNameAm: members.fullNameAm,
        christianName: members.christianName,
        phone: members.phone,
        telegramChatId: members.telegramChatId,
        isUrgent: members.isUrgent,
        isCommunicant: members.isCommunicant,
        contributionOptOut: members.contributionOptOut,
      })
      .from(members)
      .where(and(eq(members.telegramChatId, cleanChatId), eq(members.isActive, true)))
      .limit(1);
    if (recheck[0]) return recheck[0];

    const allMembers = await tx
      .select({
        id: members.id,
        userId: members.userId,
        phone: members.phone,
        telegramChatId: members.telegramChatId,
        isActive: members.isActive,
      })
      .from(members);

    const byChatInactive = allMembers.find((m) => m.telegramChatId === cleanChatId);
    const byUserOrPhone =
      allMembers.find((m) => m.userId === staffUser!.id && m.isActive) ??
      (last9.length >= 8
        ? allMembers.find((m) => m.isActive && m.phone.replace(/\D/g, '').endsWith(last9))
        : undefined) ??
      byChatInactive;

    if (byUserOrPhone) {
      if (byChatInactive && byChatInactive.id !== byUserOrPhone.id) {
        await tx
          .update(members)
          .set({ telegramChatId: null, updatedAt: new Date() })
          .where(eq(members.id, byChatInactive.id));
      }
      const [bound] = await tx
        .update(members)
        .set({
          userId: staffUser!.id,
          telegramChatId: cleanChatId,
          isActive: true,
          updatedAt: new Date(),
        })
        .where(eq(members.id, byUserOrPhone.id))
        .returning({
          id: members.id,
          priestId: members.priestId,
          groupId: members.groupId,
          fullName: members.fullName,
          fullNameAm: members.fullNameAm,
          christianName: members.christianName,
          phone: members.phone,
          telegramChatId: members.telegramChatId,
          isUrgent: members.isUrgent,
          isCommunicant: members.isCommunicant,
          contributionOptOut: members.contributionOptOut,
        });
      return bound ?? null;
    }

    const displayName = staffUser!.displayName?.trim() || priestRows[0]?.titleEn || normalizedPhone;
    const hasEthiopic = /[\u1200-\u137F]/.test(displayName);

    const [created] = await tx
      .insert(members)
      .values({
        userId: staffUser!.id,
        priestId,
        fullName: displayName,
        fullNameAm: hasEthiopic ? displayName : '',
        christianName: (staffUser!.christianName ?? '').trim(),
        phone: normalizedPhone,
        telegramChatId: cleanChatId,
        consultationFrequencyDays: 30,
        isUrgent: false,
        isCommunicant: false,
        nextConsultationDueAt: new Date(),
        contributionOptOut: false,
        isActive: true,
      })
      .returning({
        id: members.id,
        priestId: members.priestId,
        groupId: members.groupId,
        fullName: members.fullName,
        fullNameAm: members.fullNameAm,
        christianName: members.christianName,
        phone: members.phone,
        telegramChatId: members.telegramChatId,
        isUrgent: members.isUrgent,
        isCommunicant: members.isCommunicant,
        contributionOptOut: members.contributionOptOut,
      });

    return created ?? null;
  });
}

async function resolvePrimaryParishPriestId(): Promise<number | null> {
  const activePriest = await db
    .select({ id: priests.id })
    .from(priests)
    .innerJoin(users, eq(priests.userId, users.id))
    .where(and(eq(users.role, 'priest'), eq(priests.isActive, true)))
    .orderBy(asc(priests.id))
    .limit(1);
  if (activePriest.length > 0) return activePriest[0].id;

  const anyActivePriest = await db
    .select({ id: priests.id })
    .from(priests)
    .where(eq(priests.isActive, true))
    .orderBy(asc(priests.id))
    .limit(1);
  if (anyActivePriest.length > 0) return anyActivePriest[0].id;

  const anyPriest = await db
    .select({ id: priests.id })
    .from(priests)
    .orderBy(asc(priests.id))
    .limit(1);
  if (anyPriest.length > 0) return anyPriest[0].id;

  const fallbackStaff = await db
    .select({ id: users.id, role: users.role })
    .from(users)
    .where(eq(users.isActive, true))
    .orderBy(asc(users.id));
  const preferred =
    fallbackStaff.find((u) => u.role === 'priest') ??
    fallbackStaff.find((u) => u.role === 'admin');
  if (!preferred) return null;

  return getPriestIdForUser(preferred.id, preferred.role as UserRole);
}

export async function linkMemberByPhoneFromTelegram(
  chatId: string,
  username: string | null,
  rawPhone: string,
) {
  const normalized = normalizeEthiopianPhone(rawPhone);
  const digitsOnly = normalized.replace(/\D/g, '');
  const last9 = digitsOnly.slice(-9);
  if (last9.length < 8) {
    return { error: 'Invalid phone number format.' };
  }

  const allActive = await db
    .select({
      id: members.id,
      fullName: members.fullName,
      fullNameAm: members.fullNameAm,
      phone: members.phone,
      isCommunicant: members.isCommunicant,
    })
    .from(members)
    .where(eq(members.isActive, true));

  const matched = allActive.find((m) => {
    const mDigits = m.phone.replace(/\D/g, '');
    return mDigits.endsWith(last9);
  });

  if (!matched) {
    return { error: 'Phone number not found in parish directory.' };
  }

  // Clear previous chatId binding if this Telegram account was linked elsewhere
  await db
    .update(members)
    .set({ telegramChatId: null, updatedAt: new Date() })
    .where(eq(members.telegramChatId, chatId));

  await db
    .update(members)
    .set({
      telegramChatId: chatId,
      telegramUsername: username,
      updatedAt: new Date(),
    })
    .where(eq(members.id, matched.id));

  return { member: matched };
}

export async function registerMemberFromTelegram(params: {
  chatId: string;
  username: string | null;
  rawPhone: string;
  fullName: string;
  christianName: string;
  isCommunicant?: boolean;
}) {
  const cleanName = sanitizePersonName(params.fullName);
  if (cleanName.length < 2 || cleanName.length > 120) {
    return { error: 'Please provide a valid full name (2 to 120 characters).' };
  }

  const cleanChristianName = sanitizePersonName(params.christianName);
  if (cleanChristianName.length < 2 || cleanChristianName.length > 120) {
    return {
      error: 'Please provide a valid Christian name / የክርስትና ስም (2 to 120 characters).',
    };
  }

  const normalized = normalizeEthiopianPhone(params.rawPhone);
  const digitsOnly = normalized.replace(/\D/g, '');
  const last9 = digitsOnly.slice(-9);
  if (last9.length < 8) {
    return { error: 'Invalid phone number format.' };
  }

  const priestId = await resolvePrimaryParishPriestId();
  if (!priestId) {
    return { error: 'Parish directory is not initialized yet. Please contact your administrator.' };
  }

  return db.transaction(async (tx) => {
    const existingByChat = await tx
      .select({
        id: members.id,
        fullName: members.fullName,
        fullNameAm: members.fullNameAm,
        christianName: members.christianName,
        phone: members.phone,
        isCommunicant: members.isCommunicant,
      })
      .from(members)
      .where(and(eq(members.telegramChatId, params.chatId), eq(members.isActive, true)))
      .limit(1);

    if (existingByChat.length > 0) {
      return { member: existingByChat[0], alreadyRegistered: true as const };
    }

    const allActive = await tx
      .select({
        id: members.id,
        fullName: members.fullName,
        fullNameAm: members.fullNameAm,
        christianName: members.christianName,
        phone: members.phone,
        isCommunicant: members.isCommunicant,
      })
      .from(members)
      .where(eq(members.isActive, true));

    const matchedByPhone = allActive.find((m) => {
      const mDigits = m.phone.replace(/\D/g, '');
      return mDigits.endsWith(last9);
    });

    if (matchedByPhone) {
      await tx
        .update(members)
        .set({ telegramChatId: null, updatedAt: new Date() })
        .where(eq(members.telegramChatId, params.chatId));

      const nextChristianName = matchedByPhone.christianName?.trim() || cleanChristianName;
      await tx
        .update(members)
        .set({
          telegramChatId: params.chatId,
          telegramUsername: params.username,
          ...(matchedByPhone.christianName?.trim() ? {} : { christianName: nextChristianName }),
          updatedAt: new Date(),
        })
        .where(eq(members.id, matchedByPhone.id));

      return {
        member: { ...matchedByPhone, christianName: nextChristianName },
        alreadyRegistered: true as const,
      };
    }

    // Clear any stale chatId left on an inactive member record
    await tx
      .update(members)
      .set({ telegramChatId: null, updatedAt: new Date() })
      .where(eq(members.telegramChatId, params.chatId));

    const hasEthiopic = /[\u1200-\u137F]/.test(cleanName);

    const [created] = await tx
      .insert(members)
      .values({
        priestId,
        fullName: cleanName,
        fullNameAm: hasEthiopic ? cleanName : '',
        christianName: cleanChristianName,
        phone: normalized,
        telegramChatId: params.chatId,
        telegramUsername: params.username,
        consultationFrequencyDays: 30,
        isUrgent: false,
        isCommunicant: Boolean(params.isCommunicant),
        nextConsultationDueAt: new Date(),
        contributionOptOut: false,
        isActive: true,
      })
      .returning({
        id: members.id,
        fullName: members.fullName,
        fullNameAm: members.fullNameAm,
        christianName: members.christianName,
        phone: members.phone,
        isCommunicant: members.isCommunicant,
      });

    return { member: created, alreadyRegistered: false as const };
  });
}

export async function updateMemberCommunicantFromTelegram(chatId: string, isCommunicant: boolean) {
  const updated = await db
    .update(members)
    .set({
      isCommunicant: Boolean(isCommunicant),
      updatedAt: new Date(),
    })
    .where(and(eq(members.telegramChatId, chatId), eq(members.isActive, true)))
    .returning({
      id: members.id,
      fullName: members.fullName,
      fullNameAm: members.fullNameAm,
      isCommunicant: members.isCommunicant,
    });

  return updated[0] ?? null;
}

export async function getNextUpcomingConsultationForMember(memberId: number) {
  const rows = await db
    .select({
      id: consultations.id,
      scheduledStart: consultations.scheduledStart,
      scheduledEnd: consultations.scheduledEnd,
      mode: consultations.mode,
      confirmationStatus: consultations.confirmationStatus,
      outcome: consultations.outcome,
    })
    .from(consultations)
    .where(
      and(
        eq(consultations.memberId, memberId),
        eq(consultations.outcome, 'scheduled'),
        gte(consultations.scheduledStart, new Date(Date.now() - 2 * 60 * 60 * 1000)),
      ),
    )
    .orderBy(asc(consultations.scheduledStart))
    .limit(1);

  return rows[0] ?? null;
}

export async function handleMemberConsultationCallback(
  memberId: number,
  consultationId: number,
  action: 'confirmed' | 'declined' | 'reschedule_requested',
) {
  const rows = await db
    .select({
      id: consultations.id,
      priestId: consultations.priestId,
      memberId: consultations.memberId,
      mode: consultations.mode,
      scheduledStart: consultations.scheduledStart,
      outcome: consultations.outcome,
    })
    .from(consultations)
    .where(and(eq(consultations.id, consultationId), eq(consultations.memberId, memberId)))
    .limit(1);

  if (rows.length === 0) {
    return { error: 'Appointment not found for your account.' };
  }

  const current = rows[0];
  if (current.outcome !== 'scheduled') {
    return {
      error:
        current.outcome === 'completed'
          ? 'This appointment has already been completed.'
          : 'This appointment is no longer active or was already rescheduled.',
    };
  }

  if (action === 'confirmed') {
    const updated = await db
      .update(consultations)
      .set({ confirmationStatus: 'confirmed', updatedAt: new Date() })
      .where(and(eq(consultations.id, consultationId), eq(consultations.outcome, 'scheduled')))
      .returning({ id: consultations.id });
    if (updated.length === 0) {
      return { error: 'This appointment is no longer active.' };
    }
    return { status: 'confirmed' as const, rescheduledTo: null, priestId: current.priestId };
  }

  if (action === 'declined') {
    const updated = await db
      .update(consultations)
      .set({
        confirmationStatus: 'declined',
        outcome: 'rescheduled',
        updatedAt: new Date(),
      })
      .where(and(eq(consultations.id, consultationId), eq(consultations.outcome, 'scheduled')))
      .returning({ id: consultations.id });
    if (updated.length === 0) {
      return { error: 'This appointment is no longer active.' };
    }
    return { status: 'declined' as const, rescheduledTo: null, priestId: current.priestId };
  }

  // Reschedule requested: atomically mark current slot rescheduled before booking next slot
  // so double-tapping cannot create duplicate consultations.
  const updated = await db
    .update(consultations)
    .set({
      confirmationStatus: 'reschedule_requested',
      outcome: 'rescheduled',
      updatedAt: new Date(),
    })
    .where(and(eq(consultations.id, consultationId), eq(consultations.outcome, 'scheduled')))
    .returning({ id: consultations.id });

  if (updated.length === 0) {
    return { error: 'This appointment was already updated or rescheduled.' };
  }

  const rebooked = await bookSingleConsultationForPriest({
    priestId: current.priestId,
    memberId: current.memberId,
    mode: 'phone',
  });

  return {
    status: 'reschedule_requested' as const,
    rescheduledTo:
      'consultation' in rebooked && rebooked.consultation
        ? rebooked.consultation.scheduledStart
        : null,
    priestId: current.priestId,
  };
}

export async function recordTelegramReceiptSubmission(input: {
  memberId: number;
  amountEtb: number | null;
  transactionReference: string;
  receiptImageUrl: string;
}) {
  const memberRows = await db
    .select({
      id: members.id,
      groupId: members.groupId,
      fullName: members.fullName,
    })
    .from(members)
    .where(eq(members.id, input.memberId))
    .limit(1);

  if (memberRows.length === 0) {
    return { error: 'Member profile not found. Please contact an Organizer.' };
  }

  const parish = await getOrCreateParishSettings();
  const amount =
    input.amountEtb && input.amountEtb > 0
      ? Math.round(input.amountEtb)
      : Math.max(1, parish.suggestedMonthlyEtb ?? 200);

  const eat = getEatDateParts(new Date());
  const ec = gregorianToEthiopian(eat.year, eat.month, eat.day);

  const inserted = await db
    .insert(contributions)
    .values({
      memberId: memberRows[0].id,
      groupId: memberRows[0].groupId ?? null,
      periodYear: ec.year,
      periodMonth: ec.month,
      amountEtb: amount,
      paymentDate: new Date(),
      paymentMethod: 'telebirr',
      transactionReference: input.transactionReference.slice(0, 120),
      receiptImageUrl: input.receiptImageUrl,
      status: 'pending',
    })
    .returning();

  await db.insert(contributionAuditLogs).values({
    contributionId: inserted[0].id,
    actorUserId: null,
    action: 'created',
    previousStatus: null,
    newStatus: 'pending',
    amountEtb: amount,
    details: 'Submitted via Telegram bot for Organizer verification.',
  });

  return {
    contribution: inserted[0],
    groupName: parish.parishNameAm || parish.parishNameEn || 'Community',
    ethiopianPeriod: `${ec.month}/${ec.year} E.C.`,
  };
}

export async function listUpcomingEventsForMemberFromBot(_memberId: number) {
  const now = new Date();
  return db
    .select()
    .from(events)
    .where(and(gte(events.startsAt, now), eq(events.approvalStatus, 'approved')))
    .orderBy(asc(events.startsAt))
    .limit(5);
}

export async function upsertMemberEventRsvpFromBot(
  memberId: number,
  eventId: number,
  status: 'going' | 'maybe' | 'declined',
) {
  const evRows = await db.select().from(events).where(eq(events.id, eventId)).limit(1);
  if (evRows.length === 0 || evRows[0].approvalStatus !== 'approved') {
    return { error: 'Event not found or not published yet.' };
  }

  const ev = evRows[0];

  const existing = await db
    .select({ id: eventRsvps.id })
    .from(eventRsvps)
    .where(and(eq(eventRsvps.eventId, eventId), eq(eventRsvps.memberId, memberId)))
    .limit(1);

  if (existing.length > 0) {
    await db
      .update(eventRsvps)
      .set({ status, respondedAt: new Date() })
      .where(eq(eventRsvps.id, existing[0].id));
  } else {
    await db.insert(eventRsvps).values({
      eventId,
      memberId,
      status,
      volunteerRole: '',
    });
  }

  return { eventTitle: ev.titleEn, status };
}

export async function getPriestTelegramChatIdByPriestId(priestId: number): Promise<string | null> {
  const rows = await db
    .select({ telegramChatId: priests.telegramChatId })
    .from(priests)
    .where(eq(priests.id, priestId))
    .limit(1);
  return rows[0]?.telegramChatId ?? null;
}

export async function getConsultationWithMemberForNotify(consultationId: number) {
  const rows = await db
    .select({
      consultationId: consultations.id,
      scheduledStart: consultations.scheduledStart,
      mode: consultations.mode,
      memberName: members.fullName,
      memberNameAm: members.fullNameAm,
      telegramChatId: members.telegramChatId,
    })
    .from(consultations)
    .innerJoin(members, eq(consultations.memberId, members.id))
    .where(eq(consultations.id, consultationId))
    .limit(1);

  return rows[0] ?? null;
}
