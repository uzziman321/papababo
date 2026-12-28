import { and, asc, desc, eq, inArray, lte, sql } from 'drizzle-orm';
import { db } from './index.ts';
import {
  directMessages,
  eventComments,
  eventLikes,
  events,
  groups,
  members,
  prayerReminders,
  priests,
  scheduledMessages,
  users,
} from './schema.ts';
import type { UserRole } from './queries.ts';
import { ensureDefaultPrayerReminders } from './prayer-queries.ts';

export type DirectMessageChannel = 'priest' | 'group_leader';

// --- Event Social Engagement (Likes & Comments from Members via Telegram) ---

export async function getEventSocialCountsMap(eventIds: number[]) {
  const result = new Map<number, { likeCount: number; commentCount: number }>();
  if (eventIds.length === 0) return result;

  const [likeRows, commentRows] = await Promise.all([
    db
      .select({
        eventId: eventLikes.eventId,
        cnt: sql<number>`count(*)::int`,
      })
      .from(eventLikes)
      .where(inArray(eventLikes.eventId, eventIds))
      .groupBy(eventLikes.eventId),
    db
      .select({
        eventId: eventComments.eventId,
        cnt: sql<number>`count(*)::int`,
      })
      .from(eventComments)
      .where(inArray(eventComments.eventId, eventIds))
      .groupBy(eventComments.eventId),
  ]);

  for (const r of likeRows) {
    result.set(r.eventId, { likeCount: Number(r.cnt), commentCount: 0 });
  }
  for (const r of commentRows) {
    const existing = result.get(r.eventId) ?? { likeCount: 0, commentCount: 0 };
    existing.commentCount = Number(r.cnt);
    result.set(r.eventId, existing);
  }
  return result;
}

export async function toggleEventLikeFromTelegram(memberId: number, eventId: number) {
  const evRows = await db
    .select({
      id: events.id,
      titleEn: events.titleEn,
      titleAm: events.titleAm,
      approvalStatus: events.approvalStatus,
    })
    .from(events)
    .where(eq(events.id, eventId))
    .limit(1);
  if (evRows.length === 0 || evRows[0].approvalStatus !== 'approved') {
    return { error: 'Event not found or not published yet.' };
  }
  const ev = evRows[0];

  const existing = await db
    .select({ id: eventLikes.id })
    .from(eventLikes)
    .where(and(eq(eventLikes.eventId, eventId), eq(eventLikes.memberId, memberId)))
    .limit(1);

  let liked = false;
  if (existing.length > 0) {
    await db.delete(eventLikes).where(eq(eventLikes.id, existing[0].id));
    liked = false;
  } else {
    await db.insert(eventLikes).values({ eventId, memberId }).onConflictDoNothing();
    liked = true;
  }

  const [{ cnt }] = await db
    .select({ cnt: sql<number>`count(*)::int` })
    .from(eventLikes)
    .where(eq(eventLikes.eventId, eventId));

  return {
    liked,
    likeCount: Number(cnt),
    eventTitle: ev.titleEn,
  };
}

export async function addEventCommentFromTelegram(
  memberId: number,
  eventId: number,
  body: string,
) {
  const cleaned = body.trim().slice(0, 1000);
  if (!cleaned) {
    return { error: 'Comment cannot be empty.' };
  }

  const evRows = await db
    .select({
      id: events.id,
      titleEn: events.titleEn,
      approvalStatus: events.approvalStatus,
    })
    .from(events)
    .where(eq(events.id, eventId))
    .limit(1);
  if (evRows.length === 0 || evRows[0].approvalStatus !== 'approved') {
    return { error: 'Event not found or not published yet.' };
  }
  const ev = evRows[0];

  const [inserted] = await db
    .insert(eventComments)
    .values({
      eventId,
      memberId,
      body: cleaned,
    })
    .returning();

  const [{ cnt }] = await db
    .select({ cnt: sql<number>`count(*)::int` })
    .from(eventComments)
    .where(eq(eventComments.eventId, eventId));

  return {
    comment: inserted,
    eventTitle: ev.titleEn,
    commentCount: Number(cnt),
  };
}

export async function listEventCommentsForTelegram(_memberId: number, eventId: number) {
  const evRows = await db
    .select({
      id: events.id,
      titleEn: events.titleEn,
      titleAm: events.titleAm,
      approvalStatus: events.approvalStatus,
    })
    .from(events)
    .where(eq(events.id, eventId))
    .limit(1);
  if (evRows.length === 0 || evRows[0].approvalStatus !== 'approved') {
    return { error: 'Event not found or not published yet.' };
  }
  const ev = evRows[0];

  const comments = await db
    .select({
      id: eventComments.id,
      body: eventComments.body,
      createdAt: eventComments.createdAt,
      memberName: members.fullName,
      memberNameAm: members.fullNameAm,
    })
    .from(eventComments)
    .innerJoin(members, eq(eventComments.memberId, members.id))
    .where(eq(eventComments.eventId, eventId))
    .orderBy(desc(eventComments.createdAt))
    .limit(12);

  return {
    event: ev,
    comments: comments.reverse(),
  };
}

export async function getEventEngagementForStaff(params: {
  actorUserId: number;
  role: UserRole;
  eventId: number;
}) {
  if (params.role !== 'admin' && params.role !== 'priest' && params.role !== 'group_leader') {
    return { error: 'Forbidden.', status: 403 as const };
  }
  const evRows = await db
    .select({ id: events.id, groupId: events.groupId, titleEn: events.titleEn })
    .from(events)
    .where(eq(events.id, params.eventId))
    .limit(1);
  if (evRows.length === 0) {
    return { error: 'Event not found.', status: 404 as const };
  }

  const [likes, comments] = await Promise.all([
    db
      .select({
        memberId: eventLikes.memberId,
        memberName: members.fullName,
        memberNameAm: members.fullNameAm,
        createdAt: eventLikes.createdAt,
      })
      .from(eventLikes)
      .innerJoin(members, eq(eventLikes.memberId, members.id))
      .where(eq(eventLikes.eventId, params.eventId))
      .orderBy(desc(eventLikes.createdAt)),
    db
      .select({
        id: eventComments.id,
        memberId: eventComments.memberId,
        memberName: members.fullName,
        memberNameAm: members.fullNameAm,
        body: eventComments.body,
        createdAt: eventComments.createdAt,
      })
      .from(eventComments)
      .innerJoin(members, eq(eventComments.memberId, members.id))
      .where(eq(eventComments.eventId, params.eventId))
      .orderBy(asc(eventComments.createdAt)),
  ]);

  return {
    likeCount: likes.length,
    likes,
    comments,
  };
}

// --- Private 1-to-1 Member Direct Messages (Telegram <-> Priest or Group Leader) ---

export async function createMemberDirectMessageFromTelegram(
  memberId: number,
  channel: DirectMessageChannel,
  body: string,
) {
  const cleaned = body.trim().slice(0, 2000);
  if (!cleaned) {
    return { error: 'Message cannot be empty.' };
  }

  const memRows = await db
    .select({
      id: members.id,
      fullName: members.fullName,
      fullNameAm: members.fullNameAm,
      christianName: members.christianName,
      phone: members.phone,
      groupId: members.groupId,
      priestId: members.priestId,
      groupNameEn: groups.nameEn,
    })
    .from(members)
    .leftJoin(groups, eq(members.groupId, groups.id))
    .where(and(eq(members.id, memberId), eq(members.isActive, true)))
    .limit(1);

  if (memRows.length === 0) {
    return { error: 'Member profile not found.' };
  }
  const member = memRows[0];

  const [inserted] = await db
    .insert(directMessages)
    .values({
      memberId: member.id,
      channel,
      groupId: null,
      senderType: 'member',
      senderUserId: null,
      body: cleaned,
      isReadByStaff: false,
      deliveredViaTelegram: true,
    })
    .returning();

  let priestChatId: string | null = null;
  if (channel === 'priest') {
    const pRows = await db
      .select({ telegramChatId: priests.telegramChatId })
      .from(priests)
      .where(eq(priests.id, member.priestId))
      .limit(1);
    priestChatId = pRows[0]?.telegramChatId ?? null;
  }

  return {
    message: inserted,
    member,
    priestChatId,
  };
}

async function assertStaffCanAccessThread(params: {
  actorUserId: number;
  role: UserRole;
  memberId: number;
  channel: DirectMessageChannel;
}): Promise<{ ok: true; member: { id: number; fullName: string; fullNameAm: string; phone: string; groupId: number | null; telegramChatId: string | null } } | { ok: false; status: 403 | 404; error: string }> {
  const memRows = await db
    .select({
      id: members.id,
      fullName: members.fullName,
      fullNameAm: members.fullNameAm,
      phone: members.phone,
      groupId: members.groupId,
      telegramChatId: members.telegramChatId,
    })
    .from(members)
    .where(eq(members.id, params.memberId))
    .limit(1);

  if (memRows.length === 0) {
    return { ok: false, status: 404, error: 'Member not found.' };
  }
  const member = memRows[0];

  if (params.role === 'admin') {
    return { ok: true, member };
  }

  if (params.role === 'priest') {
    if (params.channel !== 'priest') {
      return {
        ok: false,
        status: 403,
        error: 'Forbidden: Organizer conversations are handled by assigned Organizers.',
      };
    }
    return { ok: true, member };
  }

  if (params.role === 'group_leader') {
    if (params.channel !== 'group_leader') {
      return {
        ok: false,
        status: 403,
        error: 'Forbidden: Private conversations with Megabe Aelaf are strictly confidential.',
      };
    }
    return { ok: true, member };
  }

  return { ok: false, status: 403, error: 'Forbidden.' };
}

export async function listDirectMessageThreadsForStaff(_actorUserId: number, role: UserRole) {
  if (role !== 'admin' && role !== 'priest' && role !== 'group_leader') {
    return [];
  }

  const whereClause =
    role === 'admin'
      ? undefined
      : role === 'priest'
        ? eq(directMessages.channel, 'priest')
        : eq(directMessages.channel, 'group_leader');

  const rows = await db
    .select({
      id: directMessages.id,
      memberId: directMessages.memberId,
      channel: directMessages.channel,
      groupId: directMessages.groupId,
      senderType: directMessages.senderType,
      body: directMessages.body,
      isReadByStaff: directMessages.isReadByStaff,
      createdAt: directMessages.createdAt,
      memberName: members.fullName,
      memberNameAm: members.fullNameAm,
      memberPhone: members.phone,
      memberTelegramChatId: members.telegramChatId,
      groupNameEn: groups.nameEn,
      groupNameAm: groups.nameAm,
    })
    .from(directMessages)
    .innerJoin(members, eq(directMessages.memberId, members.id))
    .leftJoin(groups, eq(directMessages.groupId, groups.id))
    .where(whereClause)
    .orderBy(desc(directMessages.createdAt))
    .limit(500);

  const threadMap = new Map<
    string,
    {
      threadKey: string;
      memberId: number;
      memberName: string;
      memberNameAm: string;
      memberPhone: string;
      hasTelegram: boolean;
      channel: DirectMessageChannel;
      groupId: number | null;
      groupNameEn: string | null;
      groupNameAm: string | null;
      lastMessageBody: string;
      lastMessageSender: 'member' | 'staff';
      lastMessageAt: Date;
      unreadCount: number;
      messageCount: number;
    }
  >();

  for (const r of rows) {
    const channel: DirectMessageChannel = r.channel === 'group_leader' ? 'group_leader' : 'priest';
    const key = `${r.memberId}:${channel}`;
    const existing = threadMap.get(key);
    if (!existing) {
      threadMap.set(key, {
        threadKey: key,
        memberId: r.memberId,
        memberName: r.memberName,
        memberNameAm: r.memberNameAm,
        memberPhone: r.memberPhone,
        hasTelegram: Boolean(r.memberTelegramChatId),
        channel,
        groupId: r.groupId,
        groupNameEn: r.groupNameEn,
        groupNameAm: r.groupNameAm,
        lastMessageBody: r.body,
        lastMessageSender: r.senderType === 'staff' ? 'staff' : 'member',
        lastMessageAt: r.createdAt,
        unreadCount: r.senderType === 'member' && !r.isReadByStaff ? 1 : 0,
        messageCount: 1,
      });
    } else {
      existing.messageCount += 1;
      if (r.senderType === 'member' && !r.isReadByStaff) {
        existing.unreadCount += 1;
      }
    }
  }

  return Array.from(threadMap.values()).sort(
    (a, b) => b.lastMessageAt.getTime() - a.lastMessageAt.getTime(),
  );
}

export async function getDirectMessageThreadMessages(params: {
  actorUserId: number;
  role: UserRole;
  memberId: number;
  channel: DirectMessageChannel;
}) {
  const access = await assertStaffCanAccessThread(params);
  if (!access.ok) {
    return { error: access.error, status: access.status };
  }

  await db
    .update(directMessages)
    .set({ isReadByStaff: true })
    .where(
      and(
        eq(directMessages.memberId, params.memberId),
        eq(directMessages.channel, params.channel),
        eq(directMessages.senderType, 'member'),
        eq(directMessages.isReadByStaff, false),
      ),
    );

  const messages = await db
    .select({
      id: directMessages.id,
      memberId: directMessages.memberId,
      channel: directMessages.channel,
      senderType: directMessages.senderType,
      senderUserId: directMessages.senderUserId,
      senderName: users.displayName,
      senderRole: users.role,
      body: directMessages.body,
      deliveredViaTelegram: directMessages.deliveredViaTelegram,
      createdAt: directMessages.createdAt,
    })
    .from(directMessages)
    .leftJoin(users, eq(directMessages.senderUserId, users.id))
    .where(
      and(
        eq(directMessages.memberId, params.memberId),
        eq(directMessages.channel, params.channel),
      ),
    )
    .orderBy(asc(directMessages.createdAt))
    .limit(200);

  return {
    member: access.member,
    channel: params.channel,
    messages,
  };
}

export async function createStaffDirectMessageReply(params: {
  actorUserId: number;
  role: UserRole;
  memberId: number;
  channel: DirectMessageChannel;
  body: string;
}) {
  const access = await assertStaffCanAccessThread(params);
  if (!access.ok) {
    return { error: access.error, status: access.status };
  }

  const cleaned = params.body.trim().slice(0, 2000);
  if (!cleaned) {
    return { error: 'Reply message cannot be empty.', status: 400 as const };
  }

  const [inserted] = await db
    .insert(directMessages)
    .values({
      memberId: params.memberId,
      channel: params.channel,
      groupId: params.channel === 'group_leader' ? access.member.groupId : null,
      senderType: 'staff',
      senderUserId: params.actorUserId,
      body: cleaned,
      isReadByStaff: true,
      deliveredViaTelegram: false,
    })
    .returning();

  return {
    message: inserted,
    member: access.member,
  };
}

export async function markDirectMessageDelivered(messageId: number) {
  await db
    .update(directMessages)
    .set({ deliveredViaTelegram: true })
    .where(eq(directMessages.id, messageId));
}

// --- Admin System Health & Telegram Delivery Monitor ---

export async function getAdminSystemHealthOverview() {
  await ensureDefaultPrayerReminders();
  const now = new Date();
  const [
    userCounts,
    memberStats,
    groupCountRows,
    eventCountRows,
    msgCounts,
    dueNowRows,
    unreadDmRows,
    recentMessages,
    prayers,
  ] = await Promise.all([
    db
      .select({ role: users.role, cnt: sql<number>`count(*)::int` })
      .from(users)
      .groupBy(users.role),
    db
      .select({
        totalActive: sql<number>`count(*)::int`,
        telegramLinked: sql<number>`count(${members.telegramChatId})::int`,
      })
      .from(members)
      .where(eq(members.isActive, true)),
    db.select({ cnt: sql<number>`count(*)::int` }).from(groups),
    db.select({ cnt: sql<number>`count(*)::int` }).from(events),
    db
      .select({
        status: scheduledMessages.status,
        cnt: sql<number>`count(*)::int`,
        totalSent: sql<number>`coalesce(sum(${scheduledMessages.sentCount}), 0)::int`,
      })
      .from(scheduledMessages)
      .groupBy(scheduledMessages.status),
    db
      .select({ cnt: sql<number>`count(*)::int` })
      .from(scheduledMessages)
      .where(and(eq(scheduledMessages.status, 'queued'), lte(scheduledMessages.scheduledFor, now))),
    db
      .select({ cnt: sql<number>`count(*)::int` })
      .from(directMessages)
      .where(and(eq(directMessages.senderType, 'member'), eq(directMessages.isReadByStaff, false))),
    db
      .select({
        id: scheduledMessages.id,
        messageType: scheduledMessages.messageType,
        status: scheduledMessages.status,
        sentCount: scheduledMessages.sentCount,
        scheduledFor: scheduledMessages.scheduledFor,
        sentAt: scheduledMessages.sentAt,
        bodyText: scheduledMessages.bodyText,
        creatorName: users.displayName,
        groupNameEn: groups.nameEn,
      })
      .from(scheduledMessages)
      .leftJoin(users, eq(scheduledMessages.createdByUserId, users.id))
      .leftJoin(groups, eq(scheduledMessages.groupId, groups.id))
      .orderBy(desc(scheduledMessages.scheduledFor))
      .limit(12),
    db
      .select({
        id: prayerReminders.id,
        nameEn: prayerReminders.nameEn,
        nameAm: prayerReminders.nameAm,
        messageAm: prayerReminders.messageAm,
        eatHour: prayerReminders.eatHour,
        eatMinute: prayerReminders.eatMinute,
        isEnabled: prayerReminders.isEnabled,
        lastSentEatDate: prayerReminders.lastSentEatDate,
        lastSentCount: prayerReminders.lastSentCount,
      })
      .from(prayerReminders)
      .orderBy(asc(prayerReminders.sortOrder)),
  ]);

  const usersByRole = { admin: 0, priest: 0, group_leader: 0, pending: 0 };
  for (const r of userCounts) {
    if (r.role === 'admin' || r.role === 'priest' || r.role === 'group_leader' || r.role === 'pending') {
      usersByRole[r.role] = Number(r.cnt);
    }
  }

  const messagesByStatus = { queued: 0, sent: 0, failed: 0, cancelled: 0, totalDeliveries: 0 };
  for (const r of msgCounts) {
    if (r.status === 'queued' || r.status === 'sent' || r.status === 'failed' || r.status === 'cancelled') {
      messagesByStatus[r.status] = Number(r.cnt);
    }
    messagesByStatus.totalDeliveries += Number(r.totalSent ?? 0);
  }

  return {
    databaseOk: true,
    serverUptimeSeconds: Math.floor(process.uptime()),
    checkedAt: now.toISOString(),
    usersByRole,
    members: {
      totalActive: Number(memberStats[0]?.totalActive ?? 0),
      telegramLinked: Number(memberStats[0]?.telegramLinked ?? 0),
    },
    totals: {
      groups: Number(groupCountRows[0]?.cnt ?? 0),
      events: Number(eventCountRows[0]?.cnt ?? 0),
      unreadPrivateMessages: Number(unreadDmRows[0]?.cnt ?? 0),
    },
    messaging: {
      ...messagesByStatus,
      dueNow: Number(dueNowRows[0]?.cnt ?? 0),
    },
    recentMessages,
    prayers,
  };
}
