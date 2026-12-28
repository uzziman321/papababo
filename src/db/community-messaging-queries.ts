import { and, asc, desc, eq, gte, isNotNull, ne, or, sql } from 'drizzle-orm';
import { db } from './index.ts';
import { communityMessages, members, priests, users } from './schema.ts';
import { getPhoneSuffix9, type UserRole } from './queries.ts';
import { listAllPrayerTelegramChatIds } from './prayer-queries.ts';

export type MessageParticipantKind = 'member' | 'user';
export type MessageRecipientCategory = 'member' | 'organizer' | 'priest';

export interface MessageDirectoryPerson {
  key: string; // 'member:12' | 'user:3'
  kind: MessageParticipantKind;
  id: number;
  role: 'member' | 'group_leader' | 'priest' | 'admin';
  category: MessageRecipientCategory;
  name: string;
  nameAm: string;
  phone: string;
  hasTelegram: boolean;
  telegramChatId: string | null;
  telegramUsername: string | null;
}

export interface PublicMessageDirectoryPerson {
  key: string;
  kind: MessageParticipantKind;
  id: number;
  role: 'member' | 'group_leader' | 'priest' | 'admin';
  category: MessageRecipientCategory;
  name: string;
  nameAm: string;
  phone: string;
  hasTelegram: boolean;
  telegramUsername: string | null;
}

export interface TelegramActor {
  kind: MessageParticipantKind;
  id: number;
  userId: number | null;
  memberId: number | null;
  name: string;
  role: 'member' | 'group_leader' | 'priest' | 'admin';
  chatId: string;
}

function toCategory(role: string): MessageRecipientCategory {
  if (role === 'priest') return 'priest';
  if (role === 'group_leader' || role === 'admin') return 'organizer';
  return 'member';
}

function normalizeStaffRole(role: string): 'group_leader' | 'priest' | 'admin' {
  if (role === 'admin' || role === 'priest') return role;
  return 'group_leader';
}

export async function listMessageDirectoryWithChatIds(): Promise<MessageDirectoryPerson[]> {
  const [memberRows, userRows, priestRows] = await Promise.all([
    db
      .select({
        id: members.id,
        userId: members.userId,
        fullName: members.fullName,
        fullNameAm: members.fullNameAm,
        phone: members.phone,
        telegramChatId: members.telegramChatId,
        telegramUsername: members.telegramUsername,
      })
      .from(members)
      .where(eq(members.isActive, true))
      .orderBy(asc(members.fullName)),
    db
      .select({
        id: users.id,
        displayName: users.displayName,
        phone: users.phone,
        role: users.role,
        telegramChatId: users.telegramChatId,
      })
      .from(users)
      .where(and(eq(users.isActive, true), ne(users.role, 'pending')))
      .orderBy(asc(users.displayName)),
    db
      .select({
        userId: priests.userId,
        titleEn: priests.titleEn,
        titleAm: priests.titleAm,
        phone: priests.phone,
        telegramChatId: priests.telegramChatId,
      })
      .from(priests)
      .where(eq(priests.isActive, true)),
  ]);

  const priestByUserId = new Map(priestRows.map((p) => [p.userId, p]));

  // Build phone suffix -> chatId fallback map so cross-linked phone accounts still deliver via Telegram
  const chatIdByPhoneSuffix = new Map<string, string>();
  for (const m of memberRows) {
    const cid = m.telegramChatId?.trim();
    const suf = getPhoneSuffix9(m.phone);
    if (cid && suf.length >= 8) chatIdByPhoneSuffix.set(suf, cid);
  }
  for (const u of userRows) {
    const cid = u.telegramChatId?.trim() || priestByUserId.get(u.id)?.telegramChatId?.trim() || null;
    const suf = getPhoneSuffix9(u.phone ?? '');
    if (cid && suf.length >= 8 && !chatIdByPhoneSuffix.has(suf)) {
      chatIdByPhoneSuffix.set(suf, cid);
    }
  }

  const list: MessageDirectoryPerson[] = [];
  const staffUserIds = new Set<number>();
  const staffChatIds = new Set<string>();
  const staffPhoneSuffixes = new Set<string>();

  for (const u of userRows) {
    const staffRole = normalizeStaffRole(u.role);
    const priestInfo = priestByUserId.get(u.id);
    const phone = (u.phone || priestInfo?.phone || '').trim();
    const suf = getPhoneSuffix9(phone);
    const resolvedChatId =
      u.telegramChatId?.trim() ||
      priestInfo?.telegramChatId?.trim() ||
      (suf.length >= 8 ? chatIdByPhoneSuffix.get(suf) ?? null : null);

    staffUserIds.add(u.id);
    if (resolvedChatId) staffChatIds.add(resolvedChatId);
    if (suf.length >= 8) staffPhoneSuffixes.add(suf);

    const displayName =
      u.displayName?.trim() ||
      (staffRole === 'priest'
        ? priestInfo?.titleEn || 'Megabe Aelaf'
        : staffRole === 'admin'
          ? 'Administrator'
          : 'Organizer');

    const nameAm =
      staffRole === 'priest'
        ? priestInfo?.titleAm && !displayName.includes(priestInfo.titleAm)
          ? `${priestInfo.titleAm} ${displayName}`.trim()
          : displayName
        : displayName;

    list.push({
      key: `user:${u.id}`,
      kind: 'user',
      id: u.id,
      role: staffRole,
      category: toCategory(staffRole),
      name: displayName,
      nameAm,
      phone,
      hasTelegram: Boolean(resolvedChatId),
      telegramChatId: resolvedChatId,
      telegramUsername: null,
    });
  }

  for (const m of memberRows) {
    const suf = getPhoneSuffix9(m.phone);
    const resolvedChatId =
      m.telegramChatId?.trim() ||
      (suf.length >= 8 ? chatIdByPhoneSuffix.get(suf) ?? null : null);

    // Avoid duplicating a person in the messaging directory if they already appear as Staff
    if (
      (m.userId !== null && staffUserIds.has(m.userId)) ||
      (resolvedChatId && staffChatIds.has(resolvedChatId)) ||
      (suf.length >= 8 && staffPhoneSuffixes.has(suf))
    ) {
      continue;
    }

    list.push({
      key: `member:${m.id}`,
      kind: 'member',
      id: m.id,
      role: 'member',
      category: 'member',
      name: m.fullName.trim() || m.fullNameAm.trim() || m.phone,
      nameAm: m.fullNameAm.trim() || m.fullName.trim() || m.phone,
      phone: m.phone.trim(),
      hasTelegram: Boolean(resolvedChatId),
      telegramChatId: resolvedChatId,
      telegramUsername: m.telegramUsername ?? null,
    });
  }

  return list;
}

export async function listPublicMessageDirectory(exclude?: {
  kind: MessageParticipantKind;
  id: number;
}): Promise<PublicMessageDirectoryPerson[]> {
  const full = await listMessageDirectoryWithChatIds();
  return full
    .filter((p) => !(exclude && p.kind === exclude.kind && p.id === exclude.id))
    .map(({ telegramChatId: _omit, ...rest }) => rest);
}

export async function findTelegramActorByChatId(chatId: string): Promise<TelegramActor | null> {
  const cleanChatId = chatId.trim();
  if (!cleanChatId) return null;

  const [userRows, priestRows, memberRows] = await Promise.all([
    db
      .select({
        id: users.id,
        displayName: users.displayName,
        phone: users.phone,
        role: users.role,
      })
      .from(users)
      .where(and(eq(users.telegramChatId, cleanChatId), eq(users.isActive, true), ne(users.role, 'pending')))
      .limit(1),
    db
      .select({
        userId: priests.userId,
        titleEn: priests.titleEn,
        titleAm: priests.titleAm,
      })
      .from(priests)
      .where(and(eq(priests.telegramChatId, cleanChatId), eq(priests.isActive, true)))
      .limit(1),
    db
      .select({
        id: members.id,
        fullName: members.fullName,
        fullNameAm: members.fullNameAm,
        phone: members.phone,
      })
      .from(members)
      .where(and(eq(members.telegramChatId, cleanChatId), eq(members.isActive, true)))
      .limit(1),
  ]);

  const linkedMember = memberRows[0] ?? null;

  let linkedUser = userRows[0] ?? null;
  if (!linkedUser && priestRows[0]) {
    const fallbackUsers = await db
      .select({
        id: users.id,
        displayName: users.displayName,
        phone: users.phone,
        role: users.role,
      })
      .from(users)
      .where(and(eq(users.id, priestRows[0].userId), eq(users.isActive, true), ne(users.role, 'pending')))
      .limit(1);
    linkedUser = fallbackUsers[0] ?? null;
  }

  // Prefer member identity when they are a congregation member, unless they are active staff
  if (linkedUser) {
    const role = normalizeStaffRole(linkedUser.role);
    return {
      kind: 'user',
      id: linkedUser.id,
      userId: linkedUser.id,
      memberId: linkedMember?.id ?? null,
      name: linkedUser.displayName?.trim() || linkedMember?.fullNameAm || linkedMember?.fullName || linkedUser.phone || 'Staff',
      role,
      chatId: cleanChatId,
    };
  }

  if (linkedMember) {
    return {
      kind: 'member',
      id: linkedMember.id,
      userId: null,
      memberId: linkedMember.id,
      name: linkedMember.fullNameAm?.trim() || linkedMember.fullName.trim() || linkedMember.phone,
      role: 'member',
      chatId: cleanChatId,
    };
  }

  return null;
}

export async function createPublicCommunityMessage(params: {
  senderKind: MessageParticipantKind;
  senderId: number;
  senderName: string;
  senderRole: 'member' | 'group_leader' | 'priest' | 'admin';
  senderChatId?: string | null;
  body: string;
}) {
  const cleaned = params.body.trim().slice(0, 1500);
  if (cleaned.length < 2) {
    return { error: 'Please write a message (at least 2 characters).', status: 400 as const };
  }

  // Rate limit: max 6 public messages per 10 minutes per sender to prevent community spam
  const windowStart = new Date(Date.now() - 10 * 60 * 1000);
  const senderCondition =
    params.senderKind === 'user'
      ? eq(communityMessages.senderUserId, params.senderId)
      : eq(communityMessages.senderMemberId, params.senderId);

  const recentCountRows = await db
    .select({ cnt: sql<number>`count(*)::int` })
    .from(communityMessages)
    .where(
      and(
        eq(communityMessages.visibility, 'public'),
        eq(communityMessages.senderKind, params.senderKind),
        senderCondition,
        gte(communityMessages.createdAt, windowStart),
      ),
    );

  if (Number(recentCountRows[0]?.cnt ?? 0) >= 6) {
    return {
      error: 'Please wait a few minutes before posting another public message.',
      status: 429 as const,
    };
  }

  const [inserted] = await db
    .insert(communityMessages)
    .values({
      visibility: 'public',
      senderKind: params.senderKind,
      senderMemberId: params.senderKind === 'member' ? params.senderId : null,
      senderUserId: params.senderKind === 'user' ? params.senderId : null,
      senderName: params.senderName.trim() || 'Community Member',
      senderRole: params.senderRole,
      recipientKind: null,
      recipientMemberId: null,
      recipientUserId: null,
      recipientName: null,
      recipientRole: null,
      body: cleaned,
      deliveredCount: 0,
      isReadByRecipient: true,
    })
    .returning();

  const allChatIds = await listAllPrayerTelegramChatIds();
  const senderChat = params.senderChatId?.trim();
  const recipientChatIds = senderChat
    ? allChatIds.filter((cid) => cid !== senderChat)
    : allChatIds;

  return {
    message: inserted,
    recipientChatIds,
  };
}

export async function createPrivateCommunityMessage(params: {
  senderKind: MessageParticipantKind;
  senderId: number;
  senderName: string;
  senderRole: 'member' | 'group_leader' | 'priest' | 'admin';
  recipientKind: MessageParticipantKind;
  recipientId: number;
  body: string;
}) {
  const cleaned = params.body.trim().slice(0, 2000);
  if (cleaned.length < 1) {
    return { error: 'Message cannot be empty.', status: 400 as const };
  }

  if (params.senderKind === params.recipientKind && params.senderId === params.recipientId) {
    return { error: 'You cannot send a private message to yourself.', status: 400 as const };
  }

  const directory = await listMessageDirectoryWithChatIds();
  const target = directory.find(
    (p) => p.kind === params.recipientKind && p.id === params.recipientId,
  );
  if (!target) {
    return { error: 'Selected recipient was not found.', status: 404 as const };
  }

  const [inserted] = await db
    .insert(communityMessages)
    .values({
      visibility: 'private',
      senderKind: params.senderKind,
      senderMemberId: params.senderKind === 'member' ? params.senderId : null,
      senderUserId: params.senderKind === 'user' ? params.senderId : null,
      senderName: params.senderName.trim() || 'Community Member',
      senderRole: params.senderRole,
      recipientKind: target.kind,
      recipientMemberId: target.kind === 'member' ? target.id : null,
      recipientUserId: target.kind === 'user' ? target.id : null,
      recipientName: target.nameAm || target.name,
      recipientRole: target.role,
      body: cleaned,
      deliveredCount: 0,
      isReadByRecipient: false,
    })
    .returning();

  return {
    message: inserted,
    recipient: target,
    recipientChatId: target.telegramChatId,
  };
}

export async function markCommunityMessageDeliveredCount(messageId: number, deliveredCount: number) {
  await db
    .update(communityMessages)
    .set({ deliveredCount })
    .where(eq(communityMessages.id, messageId));
}

export async function listPublicCommunityMessages(limit = 60) {
  return db
    .select({
      id: communityMessages.id,
      visibility: communityMessages.visibility,
      senderKind: communityMessages.senderKind,
      senderMemberId: communityMessages.senderMemberId,
      senderUserId: communityMessages.senderUserId,
      senderName: communityMessages.senderName,
      senderRole: communityMessages.senderRole,
      body: communityMessages.body,
      deliveredCount: communityMessages.deliveredCount,
      createdAt: communityMessages.createdAt,
    })
    .from(communityMessages)
    .where(eq(communityMessages.visibility, 'public'))
    .orderBy(desc(communityMessages.createdAt))
    .limit(limit);
}

export async function listPrivateCommunityThreadsForStaff(actorUserId: number, _role: UserRole) {
  // Strictly scope to private threads where this signed-in staff user is sender OR recipient
  const rows = await db
    .select()
    .from(communityMessages)
    .where(
      and(
        eq(communityMessages.visibility, 'private'),
        or(
          and(
            eq(communityMessages.senderKind, 'user'),
            eq(communityMessages.senderUserId, actorUserId),
          ),
          and(
            eq(communityMessages.recipientKind, 'user'),
            eq(communityMessages.recipientUserId, actorUserId),
          ),
        ),
      ),
    )
    .orderBy(desc(communityMessages.createdAt))
    .limit(500);

  const directory = await listMessageDirectoryWithChatIds();
  const dirMap = new Map(directory.map((p) => [p.key, p]));

  const threadMap = new Map<
    string,
    {
      threadKey: string;
      peerKind: MessageParticipantKind;
      peerId: number;
      peerName: string;
      peerNameAm: string;
      peerRole: 'member' | 'group_leader' | 'priest' | 'admin';
      peerPhone: string;
      hasTelegram: boolean;
      lastMessageBody: string;
      lastMessageFromSelf: boolean;
      lastMessageAt: Date;
      unreadCount: number;
      messageCount: number;
    }
  >();

  for (const r of rows) {
    const isFromSelf = r.senderKind === 'user' && r.senderUserId === actorUserId;
    const peerKind: MessageParticipantKind | null = isFromSelf
      ? (r.recipientKind as MessageParticipantKind | null)
      : (r.senderKind as MessageParticipantKind);
    const peerId = isFromSelf
      ? r.recipientKind === 'user'
        ? r.recipientUserId
        : r.recipientMemberId
      : r.senderKind === 'user'
        ? r.senderUserId
        : r.senderMemberId;

    if (!peerKind || !peerId) continue;

    const key = `pm:${peerKind}:${peerId}`;
    const dirPerson = dirMap.get(`${peerKind}:${peerId}`);
    const fallbackName = isFromSelf ? r.recipientName || 'Recipient' : r.senderName || 'Sender';
    const fallbackRole = (isFromSelf ? r.recipientRole : r.senderRole) || 'member';

    const existing = threadMap.get(key);
    if (!existing) {
      threadMap.set(key, {
        threadKey: key,
        peerKind,
        peerId,
        peerName: dirPerson?.name ?? fallbackName,
        peerNameAm: dirPerson?.nameAm ?? fallbackName,
        peerRole: (dirPerson?.role ?? fallbackRole) as 'member' | 'group_leader' | 'priest' | 'admin',
        peerPhone: dirPerson?.phone ?? '',
        hasTelegram: dirPerson?.hasTelegram ?? false,
        lastMessageBody: r.body,
        lastMessageFromSelf: isFromSelf,
        lastMessageAt: r.createdAt,
        unreadCount: !isFromSelf && !r.isReadByRecipient ? 1 : 0,
        messageCount: 1,
      });
    } else {
      existing.messageCount += 1;
      if (!isFromSelf && !r.isReadByRecipient) {
        existing.unreadCount += 1;
      }
    }
  }

  return Array.from(threadMap.values()).sort(
    (a, b) => b.lastMessageAt.getTime() - a.lastMessageAt.getTime(),
  );
}

export async function getPrivateCommunityMessagesForStaff(params: {
  actorUserId: number;
  peerKind: MessageParticipantKind;
  peerId: number;
}) {
  const peerAsSender =
    params.peerKind === 'user'
      ? and(
          eq(communityMessages.senderKind, 'user'),
          eq(communityMessages.senderUserId, params.peerId),
          eq(communityMessages.recipientKind, 'user'),
          eq(communityMessages.recipientUserId, params.actorUserId),
        )
      : and(
          eq(communityMessages.senderKind, 'member'),
          eq(communityMessages.senderMemberId, params.peerId),
          eq(communityMessages.recipientKind, 'user'),
          eq(communityMessages.recipientUserId, params.actorUserId),
        );

  const peerAsRecipient =
    params.peerKind === 'user'
      ? and(
          eq(communityMessages.senderKind, 'user'),
          eq(communityMessages.senderUserId, params.actorUserId),
          eq(communityMessages.recipientKind, 'user'),
          eq(communityMessages.recipientUserId, params.peerId),
        )
      : and(
          eq(communityMessages.senderKind, 'user'),
          eq(communityMessages.senderUserId, params.actorUserId),
          eq(communityMessages.recipientKind, 'member'),
          eq(communityMessages.recipientMemberId, params.peerId),
        );

  // Mark incoming messages from this peer as read
  await db
    .update(communityMessages)
    .set({ isReadByRecipient: true })
    .where(
      and(
        eq(communityMessages.visibility, 'private'),
        eq(communityMessages.isReadByRecipient, false),
        peerAsSender,
      ),
    );

  const [messages, directory] = await Promise.all([
    db
      .select()
      .from(communityMessages)
      .where(and(eq(communityMessages.visibility, 'private'), or(peerAsSender, peerAsRecipient)))
      .orderBy(asc(communityMessages.createdAt))
      .limit(200),
    listMessageDirectoryWithChatIds(),
  ]);

  const peerInfo = directory.find((p) => p.kind === params.peerKind && p.id === params.peerId) ?? null;

  return {
    peer: peerInfo
      ? {
          kind: peerInfo.kind,
          id: peerInfo.id,
          name: peerInfo.name,
          nameAm: peerInfo.nameAm,
          role: peerInfo.role,
          phone: peerInfo.phone,
          hasTelegram: peerInfo.hasTelegram,
        }
      : null,
    messages: messages.map((m) => ({
      id: m.id,
      senderKind: m.senderKind as MessageParticipantKind,
      senderName: m.senderName,
      senderRole: m.senderRole,
      isFromSelf: m.senderKind === 'user' && m.senderUserId === params.actorUserId,
      body: m.body,
      deliveredViaTelegram: m.deliveredCount > 0,
      createdAt: m.createdAt,
    })),
  };
}
