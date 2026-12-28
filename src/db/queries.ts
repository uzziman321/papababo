import { and, asc, count, eq, gte, inArray, isNull, lt, ne } from 'drizzle-orm';
import { getEatDateParts } from '../lib/ethiopian-calendar.ts';
import { db } from './index.ts';
import {
  availabilityRules,
  consultations,
  events,
  fundraisingCampaigns,
  groupLeaders,
  groups,
  members,
  parishSettings,
  priests,
  scheduledMessages,
  staffSessions,
  trustedDevices,
  users,
} from './schema.ts';

export type UserRole = 'admin' | 'priest' | 'group_leader' | 'pending';

export interface DbUser {
  id: number;
  uid: string;
  email: string;
  phone: string | null;
  hasTelegram: boolean;
  displayName: string;
  christianName: string;
  role: UserRole;
  preferredLanguage: 'am' | 'en';
  preferredCalendar: 'ethiopian' | 'gregorian';
  isActive: boolean;
}

export function normalizePhoneCanonical(raw: string): string {
  const cleaned = raw.replace(/[\s\-().]/g, '');
  if (!cleaned) return '';
  if (cleaned.startsWith('+')) return cleaned;
  if (cleaned.startsWith('00') && cleaned.length > 4) return `+${cleaned.slice(2)}`;
  if (cleaned.startsWith('251') && cleaned.length >= 12) return `+${cleaned}`;
  if (cleaned.startsWith('0') && cleaned.length === 10 && (cleaned[1] === '9' || cleaned[1] === '7')) {
    return `+251${cleaned.slice(1)}`;
  }
  if (cleaned.length === 9 && (cleaned[0] === '9' || cleaned[0] === '7')) {
    return `+251${cleaned}`;
  }
  return cleaned;
}

export function getPhoneSuffix9(raw: string): string {
  const digits = raw.replace(/\D/g, '');
  return digits.length >= 9 ? digits.slice(-9) : digits;
}

export function normalizeUser(row: typeof users.$inferSelect): DbUser {
  const role: UserRole =
    row.role === 'admin' || row.role === 'priest' || row.role === 'group_leader'
      ? row.role
      : 'pending';
  return {
    id: row.id,
    uid: row.uid,
    email: row.email ?? '',
    phone: row.phone ?? null,
    hasTelegram: Boolean(row.telegramChatId),
    displayName: row.displayName,
    christianName: row.christianName ?? '',
    role,
    preferredLanguage: row.preferredLanguage === 'am' ? 'am' : 'en',
    preferredCalendar: row.preferredCalendar === 'gregorian' ? 'gregorian' : 'ethiopian',
    isActive: row.isActive,
  };
}

export async function getOrCreateParishSettings() {
  try {
    const existing = await db.select().from(parishSettings).limit(1);
    if (existing.length > 0) {
      return existing[0];
    }
    const inserted = await db.insert(parishSettings).values({}).returning();
    return inserted[0];
  } catch (error) {
    console.error('Failed to load or initialize parish settings:', error);
    throw new Error('Could not load parish settings. Please try again.', { cause: error });
  }
}

export async function updateParishSettings(input: {
  parishNameEn: string;
  parishNameAm: string;
  defaultLanguage: 'am' | 'en';
  defaultCalendar: 'ethiopian' | 'gregorian';
  maxDailyCalls?: number;
  suggestedMonthlyEtb?: number;
}) {
  try {
    const current = await getOrCreateParishSettings();
    const nextMaxDailyCalls =
      input.maxDailyCalls !== undefined
        ? Math.max(1, Math.min(100, Math.round(input.maxDailyCalls)))
        : current.maxDailyCalls;
    const nextSuggestedMonthlyEtb =
      input.suggestedMonthlyEtb !== undefined
        ? Math.max(0, Math.min(1000000, Math.round(input.suggestedMonthlyEtb)))
        : current.suggestedMonthlyEtb;

    const updated = await db
      .update(parishSettings)
      .set({
        parishNameEn: input.parishNameEn.trim(),
        parishNameAm: input.parishNameAm.trim(),
        defaultLanguage: input.defaultLanguage,
        defaultCalendar: input.defaultCalendar,
        maxDailyCalls: nextMaxDailyCalls,
        suggestedMonthlyEtb: nextSuggestedMonthlyEtb,
        updatedAt: new Date(),
      })
      .where(eq(parishSettings.id, current.id))
      .returning();

    if (input.maxDailyCalls !== undefined) {
      await db.update(availabilityRules).set({ dailyLimit: nextMaxDailyCalls });
    }

    return updated[0];
  } catch (error) {
    console.error('Failed to update parish settings:', error);
    throw new Error('Could not update parish settings.', { cause: error });
  }
}

export async function updateAutoScheduleSettings(input: {
  autoScheduleEnabled?: boolean;
  autoScheduleHorizonDays?: number;
  autoScheduleNotifyMembers?: boolean;
}) {
  try {
    const current = await getOrCreateParishSettings();
    const nextEnabled =
      input.autoScheduleEnabled !== undefined
        ? Boolean(input.autoScheduleEnabled)
        : current.autoScheduleEnabled;
    const nextHorizon =
      input.autoScheduleHorizonDays !== undefined
        ? Math.max(3, Math.min(60, Math.round(input.autoScheduleHorizonDays)))
        : current.autoScheduleHorizonDays;
    const nextNotify =
      input.autoScheduleNotifyMembers !== undefined
        ? Boolean(input.autoScheduleNotifyMembers)
        : current.autoScheduleNotifyMembers;

    const updated = await db
      .update(parishSettings)
      .set({
        autoScheduleEnabled: nextEnabled,
        autoScheduleHorizonDays: nextHorizon,
        autoScheduleNotifyMembers: nextNotify,
        updatedAt: new Date(),
      })
      .where(eq(parishSettings.id, current.id))
      .returning();

    return updated[0];
  } catch (error) {
    console.error('Failed to update auto-schedule settings:', error);
    throw new Error('Could not save automatic scheduler settings.', { cause: error });
  }
}

export async function recordAutoScheduleRun(scheduledCount: number) {
  try {
    const current = await getOrCreateParishSettings();
    const updated = await db
      .update(parishSettings)
      .set({
        autoScheduleLastRunAt: new Date(),
        autoScheduleLastScheduledCount: Math.max(0, Math.round(scheduledCount)),
        updatedAt: new Date(),
      })
      .where(eq(parishSettings.id, current.id))
      .returning();
    return updated[0];
  } catch (error) {
    console.error('Failed to record auto-schedule run:', error);
    return null;
  }
}

export async function ensurePriestRecord(userId: number) {
  const existing = await db
    .select()
    .from(priests)
    .where(eq(priests.userId, userId))
    .limit(1);

  if (existing.length > 0) {
    return existing[0];
  }

  const created = await db
    .insert(priests)
    .values({ userId })
    .onConflictDoNothing()
    .returning();

  const priestRow =
    created[0] ??
    (await db.select().from(priests).where(eq(priests.userId, userId)).limit(1))[0];

  if (priestRow) {
    // Seed sensible default Mon-Sat availability rules in EAT (UTC+3)
    const existingRules = await db
      .select({ id: availabilityRules.id })
      .from(availabilityRules)
      .where(eq(availabilityRules.priestId, priestRow.id))
      .limit(1);
    if (existingRules.length === 0) {
      const parish = await getOrCreateParishSettings();
      await db.insert(availabilityRules).values(
        [1, 2, 3, 4, 5, 6].map((dayOfWeek) => ({
          priestId: priestRow.id,
          dayOfWeek,
          startTimeEat: '09:00',
          endTimeEat: '17:00',
          sessionLengthMinutes: 30,
          dailyLimit: parish.maxDailyCalls,
          isActive: true,
        })),
      );
    }
  }
  return priestRow;
}

export async function syncAuthenticatedUser(
  uid: string,
  email: string,
  displayName: string,
  emailVerified = false,
): Promise<DbUser> {
  try {
    const normalizedEmail = email.trim().toLowerCase();
    const initialAdminEnv = (
      process.env['INITIAL_ADMIN_EMAIL'] ??
      process.env['INITIAL_PRIEST_EMAIL'] ??
      ''
    )
      .trim()
      .toLowerCase();

    // Check if any admin exists yet so the very first authenticated user is bootstrapped safely as Admin
    const [{ adminCount }] = await db
      .select({ adminCount: count() })
      .from(users)
      .where(eq(users.role, 'admin'));

    const shouldBootstrapAdmin =
      adminCount === 0 || (initialAdminEnv !== '' && normalizedEmail === initialAdminEnv);

    const existingByUid = await db.select().from(users).where(eq(users.uid, uid)).limit(1);
    if (existingByUid.length > 0) {
      const current = existingByUid[0];
      const canPromoteToAdmin =
        (adminCount === 0 && current.role === 'pending') ||
        (initialAdminEnv !== '' && normalizedEmail === initialAdminEnv);
      const nextRole = canPromoteToAdmin ? 'admin' : current.role;
      const updated = await db
        .update(users)
        .set({
          email: normalizedEmail,
          displayName: current.displayName || displayName,
          role: nextRole,
          updatedAt: new Date(),
        })
        .where(eq(users.id, current.id))
        .returning();
      if (nextRole === 'priest') {
        await ensurePriestRecord(updated[0].id);
      }
      return normalizeUser(updated[0]);
    }

    // Bind verified Google Sign-In to an Admin pre-created staff account matching this email
    if (emailVerified && normalizedEmail) {
      const existingByEmail = await db
        .select()
        .from(users)
        .where(eq(users.email, normalizedEmail))
        .limit(1);
      if (
        existingByEmail.length > 0 &&
        (existingByEmail[0].uid.startsWith('pre:') || existingByEmail[0].uid.startsWith('phone:'))
      ) {
        const preUser = existingByEmail[0];
        const nextRole =
          shouldBootstrapAdmin && preUser.role === 'pending' ? 'admin' : preUser.role;
        const bound = await db
          .update(users)
          .set({
            uid,
            displayName: preUser.displayName || displayName,
            role: nextRole,
            updatedAt: new Date(),
          })
          .where(eq(users.id, preUser.id))
          .returning();
        if (nextRole === 'priest') {
          await ensurePriestRecord(bound[0].id);
        }
        return normalizeUser(bound[0]);
      }
    }

    const inserted = await db
      .insert(users)
      .values({
        uid,
        email: normalizedEmail,
        displayName,
        role: shouldBootstrapAdmin ? 'admin' : 'pending',
        preferredLanguage: 'en',
        preferredCalendar: 'ethiopian',
      })
      .onConflictDoUpdate({
        target: users.uid,
        set: {
          email: normalizedEmail,
          updatedAt: new Date(),
        },
      })
      .returning();

    if (inserted[0].role === 'priest') {
      await ensurePriestRecord(inserted[0].id);
    }
    return normalizeUser(inserted[0]);
  } catch (error) {
    console.error('Database user sync failed:', error);
    throw new Error('Could not verify your account right now. Please try again.', {
      cause: error,
    });
  }
}

export async function updateUserPreferences(
  userId: number,
  preferredLanguage: 'am' | 'en',
  preferredCalendar: 'ethiopian' | 'gregorian',
) {
  try {
    const updated = await db
      .update(users)
      .set({
        preferredLanguage,
        preferredCalendar,
        updatedAt: new Date(),
      })
      .where(eq(users.id, userId))
      .returning();
    return normalizeUser(updated[0]);
  } catch (error) {
    console.error('Failed to update user preferences:', error);
    throw new Error('Could not save preferences.', { cause: error });
  }
}

// Single community under the Priest — returns groups for backward compatibility if needed.
export async function listGroupsForUser(_userId: number, role: UserRole) {
  try {
    if (role === 'admin' || role === 'priest' || role === 'group_leader') {
      return await db.select().from(groups).orderBy(asc(groups.nameEn));
    }
    return [];
  } catch (error) {
    console.error('Failed to list groups:', error);
    throw new Error('Could not load community groups.', { cause: error });
  }
}

export async function createCommunityGroup(input: {
  nameEn: string;
  nameAm: string;
  description: string;
  suggestedMonthlyEtb: number;
}) {
  try {
    const inserted = await db
      .insert(groups)
      .values({
        nameEn: input.nameEn.trim(),
        nameAm: input.nameAm.trim(),
        description: input.description.trim(),
        suggestedMonthlyEtb: input.suggestedMonthlyEtb,
      })
      .returning();
    return inserted[0];
  } catch (error) {
    console.error('Failed to create community group:', error);
    throw new Error('Could not create community group.', { cause: error });
  }
}

export async function listAllUsersWithGroups() {
  try {
    const [allUsers, assignments, linkedMembers] = await Promise.all([
      db.select().from(users).orderBy(asc(users.id)),
      db.select().from(groupLeaders),
      db
        .select({
          id: members.id,
          userId: members.userId,
          fullName: members.fullName,
          fullNameAm: members.fullNameAm,
          phone: members.phone,
        })
        .from(members),
    ]);
    const map = new Map<number, number[]>();
    for (const row of assignments) {
      const list = map.get(row.userId) ?? [];
      list.push(row.groupId);
      map.set(row.userId, list);
    }
    const memberByUserId = new Map<
      number,
      { id: number; fullName: string; fullNameAm: string; phone: string }
    >();
    for (const m of linkedMembers) {
      if (m.userId !== null) {
        memberByUserId.set(m.userId, {
          id: m.id,
          fullName: m.fullName,
          fullNameAm: m.fullNameAm,
          phone: m.phone,
        });
      }
    }
    return allUsers.map((u) => {
      const linked = memberByUserId.get(u.id) ?? null;
      return {
        ...normalizeUser(u),
        assignedGroupIds: map.get(u.id) ?? [],
        linkedMemberId: linked?.id ?? null,
        linkedMemberName: linked?.fullName ?? null,
        linkedMemberPhone: linked?.phone ?? null,
      };
    });
  } catch (error) {
    console.error('Failed to list users:', error);
    throw new Error('Could not load team accounts.', { cause: error });
  }
}

export async function updateUserRoleAndGroups(
  targetUserId: number,
  role: UserRole,
  groupIds: number[],
  phoneInput?: string | null,
  options?: {
    isActive?: boolean;
    displayName?: string;
    christianName?: string;
  },
) {
  try {
    let nextPhone: string | null | undefined = undefined;
    let resolvedTelegramChatId: string | null | undefined = undefined;

    if (phoneInput !== undefined) {
      const trimmed = (phoneInput ?? '').trim();
      if (trimmed === '') {
        nextPhone = null;
      } else {
        const canonical = normalizePhoneCanonical(trimmed);
        const suffix = getPhoneSuffix9(trimmed);
        if (!canonical || suffix.length < 7) {
          throw new Error('Please enter a valid mobile phone number.');
        }
        const otherUsers = await db.select({ id: users.id, phone: users.phone }).from(users);
        const duplicate = otherUsers.find((u) => {
          if (u.id === targetUserId || !u.phone) return false;
          const uc = normalizePhoneCanonical(u.phone);
          const us = getPhoneSuffix9(u.phone);
          return uc === canonical || (suffix.length === 9 && us === suffix);
        });
        if (duplicate) {
          throw new Error('Another staff account already uses this mobile phone number.');
        }
        nextPhone = canonical;

        // If this phone is already linked to Telegram in members, inherit its chat ID automatically
        const memberRows = await db
          .select({ phone: members.phone, telegramChatId: members.telegramChatId })
          .from(members);
        const matchedMember = memberRows.find((m) => {
          if (!m.telegramChatId) return false;
          const mc = normalizePhoneCanonical(m.phone);
          const ms = getPhoneSuffix9(m.phone);
          return mc === canonical || (suffix.length === 9 && ms === suffix);
        });
        if (matchedMember?.telegramChatId) {
          resolvedTelegramChatId = matchedMember.telegramChatId;
        }
      }
    }

    const existingTargetRows = await db
      .select({ id: users.id, phone: users.phone })
      .from(users)
      .where(eq(users.id, targetUserId))
      .limit(1);
    if (existingTargetRows.length === 0) {
      return null;
    }
    const previousPhone = existingTargetRows[0].phone ?? null;
    const phoneChanged = nextPhone !== undefined && nextPhone !== previousPhone;

    const updateFields: Partial<typeof users.$inferInsert> = {
      role,
      updatedAt: new Date(),
    };
    if (nextPhone !== undefined) {
      updateFields.phone = nextPhone;
    }
    if (options?.displayName !== undefined && options.displayName.trim().length >= 2) {
      updateFields.displayName = options.displayName.trim();
    }
    if (options?.christianName !== undefined && options.christianName.trim().length >= 2) {
      updateFields.christianName = options.christianName.trim();
    }
    if (options?.isActive !== undefined) {
      updateFields.isActive = options.isActive;
    }
    if (phoneChanged) {
      // Clear previous Telegram link when phone number changes so OTPs never go to the old owner
      updateFields.telegramChatId = resolvedTelegramChatId ?? null;
    } else if (resolvedTelegramChatId !== undefined) {
      updateFields.telegramChatId = resolvedTelegramChatId;
    }

    const updated = await db
      .update(users)
      .set(updateFields)
      .where(eq(users.id, targetUserId))
      .returning();

    if (updated.length === 0) {
      return null;
    }

    if (options?.isActive === false || role === 'pending' || phoneChanged) {
      const revokedAt = new Date();
      await Promise.all([
        db
          .update(staffSessions)
          .set({ revokedAt })
          .where(and(eq(staffSessions.userId, targetUserId), isNull(staffSessions.revokedAt))),
        db
          .update(trustedDevices)
          .set({ revokedAt })
          .where(and(eq(trustedDevices.userId, targetUserId), isNull(trustedDevices.revokedAt))),
      ]);
    }

    if (role === 'priest') {
      const priest = await ensurePriestRecord(targetUserId);
      if (priest && nextPhone) {
        await db
          .update(priests)
          .set({
            phone: nextPhone,
            telegramChatId: priest.telegramChatId ?? resolvedTelegramChatId ?? null,
          })
          .where(eq(priests.id, priest.id));
      }
    }

    // Replace group leader assignments cleanly
    await db.delete(groupLeaders).where(eq(groupLeaders.userId, targetUserId));
    if (role === 'group_leader' && groupIds.length > 0) {
      const validGroups = await db
        .select({ id: groups.id })
        .from(groups)
        .where(inArray(groups.id, groupIds));
      if (validGroups.length > 0) {
        await db.insert(groupLeaders).values(
          validGroups.map((g) => ({
            userId: targetUserId,
            groupId: g.id,
          })),
        );
      }
    }

    // Members interact exclusively via Telegram — ensure no stale web user link remains
    await db
      .update(members)
      .set({ userId: null, updatedAt: new Date() })
      .where(eq(members.userId, targetUserId));

    return normalizeUser(updated[0]);
  } catch (error) {
    console.error('Failed to update user role and groups:', error);
    if (
      error instanceof Error &&
      (error.message.includes('mobile phone') || error.message.includes('already uses'))
    ) {
      throw error;
    }
    throw new Error('Could not update role assignment.', { cause: error });
  }
}

export async function deleteUserAccount(
  targetUserId: number,
  actingAdminUserId: number,
): Promise<{ deleted: true; userId: number } | { deleted: false; status: number; error: string }> {
  if (targetUserId === actingAdminUserId) {
    return {
      deleted: false,
      status: 400,
      error: 'You cannot delete your own active Admin account.',
    };
  }

  try {
    return await db.transaction(async (tx) => {
      const existingRows = await tx
        .select()
        .from(users)
        .where(eq(users.id, targetUserId))
        .limit(1);

      if (existingRows.length === 0) {
        return { deleted: false as const, status: 404, error: 'User not found.' };
      }

      const targetUser = existingRows[0];

      if (targetUser.role === 'admin' && targetUser.isActive) {
        const otherActiveAdmins = await tx
          .select({ value: count() })
          .from(users)
          .where(
            and(
              eq(users.role, 'admin'),
              eq(users.isActive, true),
              ne(users.id, targetUserId),
            ),
          );
        if ((otherActiveAdmins[0]?.value ?? 0) === 0) {
          return {
            deleted: false as const,
            status: 400,
            error: 'Cannot delete the last active Admin account.',
          };
        }
      }

      // If this user has a priest profile with assigned members, reassign those members safely before cascade-deleting the priest profile
      const targetPriestRows = await tx
        .select({ id: priests.id })
        .from(priests)
        .where(eq(priests.userId, targetUserId))
        .limit(1);

      if (targetPriestRows.length > 0) {
        const targetPriestId = targetPriestRows[0].id;
        const memberCountRows = await tx
          .select({ value: count() })
          .from(members)
          .where(eq(members.priestId, targetPriestId));

        if ((memberCountRows[0]?.value ?? 0) > 0) {
          const otherPriests = await tx
            .select({ id: priests.id })
            .from(priests)
            .where(ne(priests.id, targetPriestId))
            .orderBy(asc(priests.id))
            .limit(1);

          let fallbackPriestId = otherPriests[0]?.id;
          if (!fallbackPriestId) {
            const insertedFallback = await tx
              .insert(priests)
              .values({
                userId: actingAdminUserId,
                titleEn: 'Megabe Aelaf',
                titleAm: 'መጋቤ አዕላፍ',
              })
              .returning({ id: priests.id });
            fallbackPriestId = insertedFallback[0].id;
          }

          await tx
            .update(members)
            .set({ priestId: fallbackPriestId, updatedAt: new Date() })
            .where(eq(members.priestId, targetPriestId));
        }
      }

      // Reassign non-null restricted audit/creator foreign keys to the acting Admin so historical records stay intact
      await tx
        .update(events)
        .set({ createdByUserId: actingAdminUserId })
        .where(eq(events.createdByUserId, targetUserId));

      await tx
        .update(fundraisingCampaigns)
        .set({ responsibleLeaderId: actingAdminUserId })
        .where(eq(fundraisingCampaigns.responsibleLeaderId, targetUserId));

      await tx
        .update(scheduledMessages)
        .set({ createdByUserId: actingAdminUserId })
        .where(eq(scheduledMessages.createdByUserId, targetUserId));

      // Delete user (cascades sessions, trusted devices, OTP codes, group leader links, and priest profile)
      await tx.delete(users).where(eq(users.id, targetUserId));

      return { deleted: true as const, userId: targetUserId };
    });
  } catch (error) {
    console.error('Failed to delete user account:', error);
    throw new Error('Could not delete user account.', { cause: error });
  }
}

export async function getPriestConsultationCountToday(userId: number) {
  try {
    const priest = await ensurePriestRecord(userId);
    if (!priest) return 0;
    const eat = getEatDateParts(new Date());
    const startOfTodayUtc = new Date(Date.UTC(eat.year, eat.month - 1, eat.day, -3, 0, 0, 0));
    const startOfTomorrowUtc = new Date(startOfTodayUtc.getTime() + 24 * 60 * 60 * 1000);
    const rows = await db
      .select({ value: count() })
      .from(consultations)
      .where(
        and(
          eq(consultations.priestId, priest.id),
          eq(consultations.outcome, 'scheduled'),
          gte(consultations.scheduledStart, startOfTodayUtc),
          lt(consultations.scheduledStart, startOfTomorrowUtc),
        ),
      );
    return Number(rows[0]?.value ?? 0);
  } catch (error) {
    console.error('Failed to count consultations:', error);
    throw new Error('Could not load consultation count.', { cause: error });
  }
}
