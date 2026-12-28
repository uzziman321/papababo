import { and, asc, desc, eq, gte, isNotNull, lte, ne } from 'drizzle-orm';
import { db } from './index.ts';
import { availabilityRules, consultations, groups, members, priests, users } from './schema.ts';
import { getOrCreateParishSettings, type UserRole } from './queries.ts';
import {
  computeAutoSchedulePlan,
  findNextAvailableSlot,
  getEatDayKey,
  getEatDayRangeUtc,
  normalizeEthiopianPhone,
  slotsOverlap,
  type AvailabilityRuleInput,
  type ConsultationConfirmation,
  type ConsultationMode,
  type ConsultationOutcome,
} from '../lib/scheduler.ts';

export async function getPriestIdForUser(userId: number, role?: UserRole): Promise<number> {
  if (role === 'admin') {
    const activePriest = await db
      .select({ id: priests.id })
      .from(priests)
      .innerJoin(users, eq(priests.userId, users.id))
      .where(and(eq(users.role, 'priest'), eq(priests.isActive, true)))
      .orderBy(asc(priests.id))
      .limit(1);
    if (activePriest.length > 0) {
      return activePriest[0].id;
    }
    const anyPriest = await db
      .select({ id: priests.id })
      .from(priests)
      .orderBy(asc(priests.id))
      .limit(1);
    if (anyPriest.length > 0) {
      return anyPriest[0].id;
    }
  }

  const existing = await db
    .select({ id: priests.id })
    .from(priests)
    .where(eq(priests.userId, userId))
    .limit(1);

  if (existing.length > 0) {
    return existing[0].id;
  }

  const created = await db.insert(priests).values({ userId }).onConflictDoNothing().returning();
  if (created.length > 0) return created[0].id;

  const retry = await db
    .select({ id: priests.id })
    .from(priests)
    .where(eq(priests.userId, userId))
    .limit(1);
  if (retry.length === 0) {
    throw new Error('Priest profile not found.');
  }
  return retry[0].id;
}

export async function listActivePriestIdsForAutoSchedule(): Promise<number[]> {
  const [activePriestRows, memberPriestRows] = await Promise.all([
    db
      .select({ id: priests.id })
      .from(priests)
      .where(eq(priests.isActive, true))
      .orderBy(asc(priests.id)),
    db
      .selectDistinct({ priestId: members.priestId })
      .from(members)
      .where(eq(members.isActive, true)),
  ]);

  const ids = new Set<number>();
  for (const row of activePriestRows) ids.add(row.id);
  for (const row of memberPriestRows) ids.add(row.priestId);
  return Array.from(ids);
}

export async function listMembersForPriest(priestId: number) {
  try {
    const [rows, notedConsultations] = await Promise.all([
      db
        .select({
          id: members.id,
          priestId: members.priestId,
          groupId: members.groupId,
          groupNameEn: groups.nameEn,
          groupNameAm: groups.nameAm,
          fullName: members.fullName,
          fullNameAm: members.fullNameAm,
          christianName: members.christianName,
          phone: members.phone,
          telegramChatId: members.telegramChatId,
          telegramUsername: members.telegramUsername,
          consultationFrequencyDays: members.consultationFrequencyDays,
          isUrgent: members.isUrgent,
          isCommunicant: members.isCommunicant,
          lastConsultationAt: members.lastConsultationAt,
          nextConsultationDueAt: members.nextConsultationDueAt,
          contributionOptOut: members.contributionOptOut,
          isActive: members.isActive,
          createdAt: members.createdAt,
        })
        .from(members)
        .leftJoin(groups, eq(members.groupId, groups.id))
        .where(and(eq(members.priestId, priestId), eq(members.isActive, true)))
        .orderBy(asc(members.fullName)),
      db
        .select({
          memberId: consultations.memberId,
          followUpNote: consultations.followUpNote,
          scheduledStart: consultations.scheduledStart,
        })
        .from(consultations)
        .where(and(eq(consultations.priestId, priestId), isNotNull(consultations.followUpNote)))
        .orderBy(desc(consultations.scheduledStart), desc(consultations.updatedAt)),
    ]);

    const latestNoteByMember = new Map<number, { note: string; at: Date }>();
    for (const item of notedConsultations) {
      const cleaned = item.followUpNote?.trim();
      if (cleaned && !latestNoteByMember.has(item.memberId)) {
        latestNoteByMember.set(item.memberId, { note: cleaned, at: item.scheduledStart });
      }
    }

    return rows.map((r) => {
      const latest = latestNoteByMember.get(r.id);
      return {
        ...r,
        lastFollowUpNote: latest?.note ?? null,
        lastFollowUpNoteAt: latest?.at ?? null,
      };
    });
  } catch (error) {
    console.error('Failed to list members:', error);
    throw new Error('Could not load member directory.', { cause: error });
  }
}

export async function createMemberForPriest(
  priestId: number,
  input: {
    fullName: string;
    fullNameAm: string;
    christianName: string;
    phone: string;
    groupId: number | null;
    telegramChatId: string | null;
    telegramUsername: string | null;
    consultationFrequencyDays: number;
    isUrgent: boolean;
    isCommunicant: boolean;
    contributionOptOut: boolean;
  },
) {
  try {
    const normalizedPhone = normalizeEthiopianPhone(input.phone);
    let resolvedTelegramChatId = input.telegramChatId?.trim() || null;

    if (!resolvedTelegramChatId) {
      const digitsOnly = normalizedPhone.replace(/\D/g, '');
      const last9 = digitsOnly.slice(-9);
      if (last9.length >= 8) {
        const linkedStaff = await db
          .select({ phone: users.phone, telegramChatId: users.telegramChatId })
          .from(users)
          .where(and(eq(users.isActive, true), isNotNull(users.telegramChatId)));
        const matchedStaff = linkedStaff.find(
          (u) => u.phone && u.phone.replace(/\D/g, '').endsWith(last9),
        );
        if (matchedStaff?.telegramChatId) {
          const alreadyClaimed = await db
            .select({ id: members.id })
            .from(members)
            .where(eq(members.telegramChatId, matchedStaff.telegramChatId))
            .limit(1);
          if (alreadyClaimed.length === 0) {
            resolvedTelegramChatId = matchedStaff.telegramChatId;
          }
        }
      }
    }

    const now = new Date();
    const inserted = await db
      .insert(members)
      .values({
        priestId,
        groupId: input.groupId,
        fullName: input.fullName.trim(),
        fullNameAm: input.fullNameAm.trim(),
        christianName: input.christianName.trim(),
        phone: normalizedPhone,
        telegramChatId: resolvedTelegramChatId,
        telegramUsername: input.telegramUsername?.trim().replace(/^@/, '') || null,
        consultationFrequencyDays: input.consultationFrequencyDays,
        isUrgent: input.isUrgent,
        isCommunicant: input.isCommunicant,
        nextConsultationDueAt: now, // Eligible for scheduling immediately
        contributionOptOut: input.contributionOptOut,
      })
      .returning();

    return inserted[0];
  } catch (error) {
    console.error('Failed to create member:', error);
    throw new Error('Could not create member. Check that the Telegram ID is unique.', {
      cause: error,
    });
  }
}

export async function updateMemberForPriest(
  priestId: number,
  memberId: number,
  input: Partial<{
    fullName: string;
    fullNameAm: string;
    christianName: string;
    phone: string;
    groupId: number | null;
    telegramChatId: string | null;
    telegramUsername: string | null;
    consultationFrequencyDays: number;
    isUrgent: boolean;
    isCommunicant: boolean;
    contributionOptOut: boolean;
    isActive: boolean;
  }>,
) {
  try {
    const patch: Record<string, unknown> = { updatedAt: new Date() };
    if (input.fullName !== undefined) patch['fullName'] = input.fullName.trim();
    if (input.fullNameAm !== undefined) patch['fullNameAm'] = input.fullNameAm.trim();
    if (input.christianName !== undefined) patch['christianName'] = input.christianName.trim();
    if (input.phone !== undefined) patch['phone'] = normalizeEthiopianPhone(input.phone);
    if (input.groupId !== undefined) patch['groupId'] = input.groupId;
    if (input.telegramChatId !== undefined) {
      patch['telegramChatId'] = input.telegramChatId?.trim() || null;
    }
    if (input.telegramUsername !== undefined) {
      patch['telegramUsername'] = input.telegramUsername?.trim().replace(/^@/, '') || null;
    }
    if (input.consultationFrequencyDays !== undefined) {
      patch['consultationFrequencyDays'] = input.consultationFrequencyDays;
    }
    if (input.isUrgent !== undefined) patch['isUrgent'] = input.isUrgent;
    if (input.isCommunicant !== undefined) patch['isCommunicant'] = input.isCommunicant;
    if (input.contributionOptOut !== undefined) {
      patch['contributionOptOut'] = input.contributionOptOut;
    }
    if (input.isActive !== undefined) patch['isActive'] = input.isActive;

    const updated = await db
      .update(members)
      .set(patch)
      .where(and(eq(members.id, memberId), eq(members.priestId, priestId)))
      .returning();

    return updated[0] ?? null;
  } catch (error) {
    console.error('Failed to update member:', error);
    const pgCode =
      (error as { code?: string; cause?: { code?: string } })?.code ??
      (error as { cause?: { code?: string } })?.cause?.code;
    if (pgCode === '23505') {
      throw new Error('A member with this phone number or Telegram ID already exists.', {
        cause: error,
      });
    }
    throw new Error('Could not update member details.', { cause: error });
  }
}

export async function deleteMemberForPriest(priestId: number, memberId: number) {
  try {
    const deleted = await db
      .delete(members)
      .where(and(eq(members.id, memberId), eq(members.priestId, priestId)))
      .returning({
        id: members.id,
        fullName: members.fullName,
        fullNameAm: members.fullNameAm,
      });

    return deleted[0] ?? null;
  } catch (error) {
    console.error('Failed to delete member:', error);
    throw new Error('Could not delete member.', { cause: error });
  }
}

export async function bulkImportMembersForPriest(
  priestId: number,
  rows: Array<{
    fullName: string;
    fullNameAm?: string;
    christianName?: string;
    phone: string;
    groupName?: string;
    consultationFrequencyDays?: number;
    isUrgent?: boolean;
    isCommunicant?: boolean;
    telegramChatId?: string;
  }>,
) {
  try {
    const existingMembers = await db
      .select({ phone: members.phone })
      .from(members)
      .where(and(eq(members.priestId, priestId), eq(members.isActive, true)));

    const knownPhones = new Set(existingMembers.map((m) => normalizeEthiopianPhone(m.phone)));

    const [allGroups, linkedStaffUsers, claimedMembers] = await Promise.all([
      db.select().from(groups),
      db
        .select({ phone: users.phone, telegramChatId: users.telegramChatId })
        .from(users)
        .where(and(eq(users.isActive, true), isNotNull(users.telegramChatId))),
      db
        .select({ telegramChatId: members.telegramChatId })
        .from(members)
        .where(isNotNull(members.telegramChatId)),
    ]);
    const claimedChatIds = new Set(
      claimedMembers.map((m) => m.telegramChatId?.trim()).filter((v): v is string => Boolean(v)),
    );
    const groupByName = new Map<string, number>();
    for (const g of allGroups) {
      groupByName.set(g.nameEn.trim().toLowerCase(), g.id);
      if (g.nameAm.trim()) {
        groupByName.set(g.nameAm.trim().toLowerCase(), g.id);
      }
    }

    const toInsert: Array<typeof members.$inferInsert> = [];
    let skippedDuplicates = 0;
    let skippedInvalid = 0;
    const now = new Date();

    for (const row of rows) {
      const fullName = row.fullName.trim();
      const phone = normalizeEthiopianPhone(row.phone);
      if (!fullName || phone.length < 9) {
        skippedInvalid++;
        continue;
      }
      if (knownPhones.has(phone)) {
        skippedDuplicates++;
        continue;
      }
      knownPhones.add(phone);

      let matchedGroupId: number | null = null;
      if (row.groupName?.trim()) {
        const key = row.groupName.trim().toLowerCase();
        matchedGroupId = groupByName.get(key) ?? null;
      }

      const rawChatId = row.telegramChatId?.trim() || '';
      const validNumericChatId = /^-?\d{5,20}$/.test(rawChatId) ? rawChatId : null;
      let resolvedChatId =
        validNumericChatId && !claimedChatIds.has(validNumericChatId) ? validNumericChatId : null;
      if (!resolvedChatId) {
        const last9 = phone.replace(/\D/g, '').slice(-9);
        if (last9.length >= 8) {
          const matchedStaff = linkedStaffUsers.find(
            (u) => u.phone && u.phone.replace(/\D/g, '').endsWith(last9),
          );
          const candidateChatId = matchedStaff?.telegramChatId?.trim();
          if (candidateChatId && !claimedChatIds.has(candidateChatId)) {
            resolvedChatId = candidateChatId;
            claimedChatIds.add(candidateChatId);
          }
        }
      } else {
        claimedChatIds.add(resolvedChatId);
      }

      toInsert.push({
        priestId,
        groupId: matchedGroupId,
        fullName,
        fullNameAm: (row.fullNameAm ?? '').trim(),
        christianName: (row.christianName ?? '').trim(),
        phone,
        telegramChatId: resolvedChatId,
        consultationFrequencyDays: Math.max(
          7,
          Math.min(365, Number(row.consultationFrequencyDays) || 30),
        ),
        isUrgent: Boolean(row.isUrgent),
        isCommunicant: Boolean(row.isCommunicant),
        nextConsultationDueAt: now,
      });
    }

    if (toInsert.length > 0) {
      await db.insert(members).values(toInsert).onConflictDoNothing();
    }

    return {
      importedCount: toInsert.length,
      skippedDuplicates,
      skippedInvalid,
    };
  } catch (error) {
    console.error('Bulk member import failed:', error);
    throw new Error('Could not import members from spreadsheet.', { cause: error });
  }
}

export async function getAvailabilityForPriest(priestId: number) {
  try {
    const rules = await db
      .select()
      .from(availabilityRules)
      .where(eq(availabilityRules.priestId, priestId))
      .orderBy(asc(availabilityRules.dayOfWeek));

    // Ensure all 7 days (0..6) are returned cleanly even if some are inactive
    const map = new Map(rules.map((r) => [r.dayOfWeek, r]));
    const fullWeek = [0, 1, 2, 3, 4, 5, 6].map((dayOfWeek) => {
      const found = map.get(dayOfWeek);
      if (found) return found;
      return {
        id: 0,
        priestId,
        dayOfWeek,
        startTimeEat: '09:00',
        endTimeEat: '17:00',
        sessionLengthMinutes: 30,
        dailyLimit: 8,
        isActive: dayOfWeek !== 0, // Sunday inactive by default
      };
    });
    return fullWeek;
  } catch (error) {
    console.error('Failed to load availability rules:', error);
    throw new Error('Could not load priest availability.', { cause: error });
  }
}

export async function replaceAvailabilityForPriest(
  priestId: number,
  rules: AvailabilityRuleInput[],
) {
  try {
    await db.delete(availabilityRules).where(eq(availabilityRules.priestId, priestId));
    if (rules.length > 0) {
      await db.insert(availabilityRules).values(
        rules.map((r) => ({
          priestId,
          dayOfWeek: r.dayOfWeek,
          startTimeEat: r.startTimeEat,
          endTimeEat: r.endTimeEat,
          sessionLengthMinutes: r.sessionLengthMinutes,
          dailyLimit: r.dailyLimit,
          isActive: r.isActive,
        })),
      );
    }
    return await getAvailabilityForPriest(priestId);
  } catch (error) {
    console.error('Failed to save availability rules:', error);
    throw new Error('Could not save availability settings.', { cause: error });
  }
}

export async function runAutoSchedulerForPriest(
  priestId: number,
  horizonDays: number,
  defaultMode: ConsultationMode,
  replanPending = false,
) {
  try {
    const now = new Date();
    const { start: todayStart } = getEatDayRangeUtc(now);

    const [activeMembers, rules, initialFromToday, parish] = await Promise.all([
      db
        .select({
          id: members.id,
          fullName: members.fullName,
          consultationFrequencyDays: members.consultationFrequencyDays,
          isUrgent: members.isUrgent,
          lastConsultationAt: members.lastConsultationAt,
          nextConsultationDueAt: members.nextConsultationDueAt,
        })
        .from(members)
        .where(and(eq(members.priestId, priestId), eq(members.isActive, true))),
      getAvailabilityForPriest(priestId),
      db
        .select({
          id: consultations.id,
          memberId: consultations.memberId,
          scheduledStart: consultations.scheduledStart,
          scheduledEnd: consultations.scheduledEnd,
          confirmationStatus: consultations.confirmationStatus,
          outcome: consultations.outcome,
          scheduledByPriest: consultations.scheduledByPriest,
        })
        .from(consultations)
        .where(
          and(
            eq(consultations.priestId, priestId),
            gte(consultations.scheduledStart, todayStart),
          ),
        ),
      getOrCreateParishSettings(),
    ]);

    const maxDailyCalls = parish.maxDailyCalls;

    const parseMin = (hhmm: string) => {
      const [h, m] = hhmm.split(':').map(Number);
      return (h || 0) * 60 + (m || 0);
    };
    const activeRuleByDay = new Map(rules.filter((r) => r.isActive).map((r) => [r.dayOfWeek, r]));

    // Check if any upcoming day exceeds maxDailyCalls OR if any auto-scheduled call falls outside availability hours.
    // Priest-scheduled appointments are always preserved and never trigger replanning.
    const countByDay = new Map<string, number>();
    let hasOutsideAvailability = false;
    let preservedPriestCount = 0;
    for (const c of initialFromToday) {
      if (c.outcome !== 'rescheduled') {
        const key = getEatDayKey(c.scheduledStart);
        countByDay.set(key, (countByDay.get(key) ?? 0) + 1);
      }
      if (c.outcome === 'scheduled' && c.scheduledEnd.getTime() > now.getTime() && c.scheduledByPriest) {
        preservedPriestCount += 1;
      }
      if (
        !c.scheduledByPriest &&
        c.outcome === 'scheduled' &&
        c.scheduledStart.getTime() >= now.getTime()
      ) {
        const startEatMs = c.scheduledStart.getTime() + 3 * 60 * 60 * 1000;
        const endEatMs = c.scheduledEnd.getTime() + 3 * 60 * 60 * 1000;
        const startShift = new Date(startEatMs);
        const endShift = new Date(endEatMs);
        const rule = activeRuleByDay.get(startShift.getUTCDay());
        if (!rule) {
          hasOutsideAvailability = true;
        } else {
          const sMin = startShift.getUTCHours() * 60 + startShift.getUTCMinutes();
          const eMin = endShift.getUTCHours() * 60 + endShift.getUTCMinutes();
          if (sMin < parseMin(rule.startTimeEat) || eMin > parseMin(rule.endTimeEat)) {
            hasOutsideAvailability = true;
          }
        }
      }
    }
    const hasOverloadedDay = Array.from(countByDay.values()).some((n) => n > maxDailyCalls);

    let existingForPlan = initialFromToday;
    let replanned = false;

    if (replanPending || hasOverloadedDay || hasOutsideAvailability) {
      // Clear ONLY unconfirmed ('pending') auto-scheduled future calls so they are re-distributed
      // cleanly under the current maxDailyCalls limit.
      // Priest-locked consultations (scheduledByPriest = true), confirmed calls, and past calls stay untouched.
      const deleted = await db
        .delete(consultations)
        .where(
          and(
            eq(consultations.priestId, priestId),
            eq(consultations.outcome, 'scheduled'),
            eq(consultations.confirmationStatus, 'pending'),
            eq(consultations.scheduledByPriest, false),
            gte(consultations.scheduledStart, now),
          ),
        )
        .returning({ id: consultations.id });

      if (deleted.length > 0) {
        replanned = true;
        existingForPlan = await db
          .select({
            id: consultations.id,
            memberId: consultations.memberId,
            scheduledStart: consultations.scheduledStart,
            scheduledEnd: consultations.scheduledEnd,
            confirmationStatus: consultations.confirmationStatus,
            outcome: consultations.outcome,
            scheduledByPriest: consultations.scheduledByPriest,
          })
          .from(consultations)
          .where(
            and(
              eq(consultations.priestId, priestId),
              gte(consultations.scheduledStart, todayStart),
            ),
          );
      }
    }

    const plan = computeAutoSchedulePlan({
      members: activeMembers,
      rules,
      existingConsultations: existingForPlan,
      horizonDays,
      defaultMode,
      maxDailyCalls,
      now,
    });

    if (plan.length === 0) {
      return {
        scheduledCount: 0,
        replanned,
        maxDailyCalls,
        preservedPriestCount,
        sessions: [],
      };
    }

    const inserted = await db
      .insert(consultations)
      .values(
        plan.map((item) => ({
          priestId,
          memberId: item.memberId,
          scheduledStart: item.scheduledStart,
          scheduledEnd: item.scheduledEnd,
          mode: item.mode,
          confirmationStatus: 'pending',
          outcome: 'scheduled',
          scheduledByPriest: false,
        })),
      )
      .returning();

    return {
      scheduledCount: inserted.length,
      replanned,
      maxDailyCalls,
      preservedPriestCount,
      sessions: inserted,
    };
  } catch (error) {
    console.error('Auto-scheduling failed:', error);
    throw new Error('Could not generate consultation schedule.', { cause: error });
  }
}

export async function rebalanceOverloadedScheduleForPriest(
  priestId: number,
  maxDailyCalls: number,
) {
  const now = new Date();
  const { start: todayStart } = getEatDayRangeUtc(now);
  const existing = await db
    .select({
      scheduledStart: consultations.scheduledStart,
      outcome: consultations.outcome,
    })
    .from(consultations)
    .where(
      and(eq(consultations.priestId, priestId), gte(consultations.scheduledStart, todayStart)),
    );

  const countByDay = new Map<string, number>();
  for (const c of existing) {
    if (c.outcome !== 'rescheduled') {
      const key = getEatDayKey(c.scheduledStart);
      countByDay.set(key, (countByDay.get(key) ?? 0) + 1);
    }
  }
  const hasOverloadedDay = Array.from(countByDay.values()).some((n) => n > maxDailyCalls);
  if (!hasOverloadedDay) {
    return { replanned: false, scheduledCount: 0 };
  }

  return runAutoSchedulerForPriest(priestId, 30, 'phone', true);
}

export async function bookSingleConsultationForPriest(params: {
  priestId: number;
  memberId: number;
  mode: ConsultationMode;
  customStart?: Date;
  durationMinutes?: number;
  followUpNote?: string;
  scheduledByPriest?: boolean;
}) {
  try {
    // Verify member belongs to this priest
    const memberRows = await db
      .select({ id: members.id })
      .from(members)
      .where(and(eq(members.id, params.memberId), eq(members.priestId, params.priestId)))
      .limit(1);
    if (memberRows.length === 0) {
      return { error: 'Member not found in your parish directory.', status: 404 as const };
    }

    const now = new Date();
    const { start: todayStart } = getEatDayRangeUtc(now);
    const [rules, existingUpcomingRaw, parish] = await Promise.all([
      getAvailabilityForPriest(params.priestId),
      db
        .select({
          scheduledStart: consultations.scheduledStart,
          scheduledEnd: consultations.scheduledEnd,
          outcome: consultations.outcome,
        })
        .from(consultations)
        .where(
          and(
            eq(consultations.priestId, params.priestId),
            gte(consultations.scheduledStart, todayStart),
          ),
        ),
      getOrCreateParishSettings(),
    ]);
    const existingUpcoming = existingUpcomingRaw.filter((c) => c.outcome !== 'rescheduled');

    let chosenStart: Date;
    let chosenEnd: Date;

    if (params.customStart) {
      if (Number.isNaN(params.customStart.getTime())) {
        return { error: 'Please select a valid date and time.', status: 400 as const };
      }
      if (params.customStart.getTime() < now.getTime() - 5 * 60 * 1000) {
        return { error: 'Please choose an upcoming date and time.', status: 400 as const };
      }
      const duration = Math.max(10, Math.min(180, params.durationMinutes ?? 30));
      chosenStart = params.customStart;
      chosenEnd = new Date(chosenStart.getTime() + duration * 60 * 1000);
      const overlaps = existingUpcoming.some((ex) =>
        slotsOverlap(chosenStart, chosenEnd, ex.scheduledStart, ex.scheduledEnd),
      );
      if (overlaps) {
        return {
          error: 'That time overlaps with an existing consultation. Please pick another slot.',
          status: 409 as const,
        };
      }
    } else {
      const nextSlot = findNextAvailableSlot({
        rules,
        existingSlots: existingUpcoming,
        now,
        minDaysAhead: 0,
        maxDaysAhead: 30,
        preferEvenDistribution: false,
        maxDailyCalls: parish.maxDailyCalls,
      });
      if (!nextSlot) {
        return {
          error: 'No available slots found in the next 30 days. Check your weekly availability rules.',
          status: 400 as const,
        };
      }
      chosenStart = nextSlot.scheduledStart;
      chosenEnd = nextSlot.scheduledEnd;
    }

    const cleanedNote = params.followUpNote?.trim();
    const inserted = await db
      .insert(consultations)
      .values({
        priestId: params.priestId,
        memberId: params.memberId,
        scheduledStart: chosenStart,
        scheduledEnd: chosenEnd,
        mode: params.mode,
        confirmationStatus: 'pending',
        outcome: 'scheduled',
        scheduledByPriest: Boolean(params.scheduledByPriest),
        followUpNote: cleanedNote && cleanedNote.length > 0 ? cleanedNote : null,
      })
      .returning();

    return { consultation: inserted[0], status: 201 as const };
  } catch (error) {
    console.error('Booking single consultation failed:', error);
    throw new Error('Could not schedule consultation.', { cause: error });
  }
}

export async function rescheduleConsultationForPriest(params: {
  priestId: number;
  consultationId: number;
  customStart: Date;
  durationMinutes?: number;
  followUpNote?: string;
  scheduledByPriest?: boolean;
}) {
  try {
    const existingRows = await db
      .select({
        id: consultations.id,
        memberId: consultations.memberId,
        scheduledStart: consultations.scheduledStart,
        scheduledEnd: consultations.scheduledEnd,
      })
      .from(consultations)
      .where(
        and(
          eq(consultations.id, params.consultationId),
          eq(consultations.priestId, params.priestId),
        ),
      )
      .limit(1);

    if (existingRows.length === 0) {
      return { error: 'Consultation not found.', status: 404 as const };
    }

    const current = existingRows[0];
    const now = new Date();
    if (Number.isNaN(params.customStart.getTime())) {
      return { error: 'Please select a valid date and time.', status: 400 as const };
    }
    if (params.customStart.getTime() < now.getTime() - 5 * 60 * 1000) {
      return { error: 'Please choose an upcoming date and time.', status: 400 as const };
    }

    const existingDurationMin = Math.round(
      (current.scheduledEnd.getTime() - current.scheduledStart.getTime()) / (60 * 1000),
    );
    const duration = Math.max(
      10,
      Math.min(180, params.durationMinutes ?? (existingDurationMin >= 10 ? existingDurationMin : 30)),
    );
    const chosenStart = params.customStart;
    const chosenEnd = new Date(chosenStart.getTime() + duration * 60 * 1000);

    const { start: todayStart } = getEatDayRangeUtc(now);
    const otherUpcomingRaw = await db
      .select({
        id: consultations.id,
        scheduledStart: consultations.scheduledStart,
        scheduledEnd: consultations.scheduledEnd,
        outcome: consultations.outcome,
      })
      .from(consultations)
      .where(
        and(
          eq(consultations.priestId, params.priestId),
          ne(consultations.id, params.consultationId),
          gte(consultations.scheduledStart, todayStart),
        ),
      );

    const otherActive = otherUpcomingRaw.filter((c) => c.outcome !== 'rescheduled');
    const overlaps = otherActive.some((ex) =>
      slotsOverlap(chosenStart, chosenEnd, ex.scheduledStart, ex.scheduledEnd),
    );
    if (overlaps) {
      return {
        error: 'That time overlaps with another scheduled call. Please pick another time.',
        status: 409 as const,
      };
    }

    const patch: Partial<typeof consultations.$inferInsert> = {
      scheduledStart: chosenStart,
      scheduledEnd: chosenEnd,
      confirmationStatus: 'pending',
      outcome: 'scheduled',
      scheduledByPriest: params.scheduledByPriest ?? true,
      reminderSentAt: null,
      updatedAt: now,
    };
    if (params.followUpNote !== undefined) {
      const cleaned = params.followUpNote.trim();
      patch.followUpNote = cleaned.length > 0 ? cleaned : null;
    }

    const updated = await db
      .update(consultations)
      .set(patch)
      .where(
        and(
          eq(consultations.id, params.consultationId),
          eq(consultations.priestId, params.priestId),
        ),
      )
      .returning();

    return { consultation: updated[0], status: 200 as const };
  } catch (error) {
    console.error('Rescheduling consultation failed:', error);
    throw new Error('Could not reschedule consultation.', { cause: error });
  }
}

export async function getPriestDailyDashboard(priestId: number) {
  try {
    const now = new Date();
    const { start: todayStart, end: todayEnd } = getEatDayRangeUtc(now);
    const next60DaysEnd = new Date(todayEnd.getTime() + 60 * 24 * 60 * 60 * 1000);

    const [todayRows, upcomingRows, allActiveMembers, notedConsultations] = await Promise.all([
      db
        .select({
          id: consultations.id,
          memberId: consultations.memberId,
          memberName: members.fullName,
          memberNameAm: members.fullNameAm,
          memberChristianName: members.christianName,
          phone: members.phone,
          isUrgent: members.isUrgent,
          isCommunicant: members.isCommunicant,
          lastConsultationAt: members.lastConsultationAt,
          scheduledStart: consultations.scheduledStart,
          scheduledEnd: consultations.scheduledEnd,
          mode: consultations.mode,
          confirmationStatus: consultations.confirmationStatus,
          outcome: consultations.outcome,
          scheduledByPriest: consultations.scheduledByPriest,
          followUpNote: consultations.followUpNote,
        })
        .from(consultations)
        .innerJoin(members, eq(consultations.memberId, members.id))
        .where(
          and(
            eq(consultations.priestId, priestId),
            eq(members.isActive, true),
            gte(consultations.scheduledStart, todayStart),
            lte(consultations.scheduledStart, todayEnd),
          ),
        )
        .orderBy(asc(consultations.scheduledStart)),
      db
        .select({
          id: consultations.id,
          memberId: consultations.memberId,
          memberName: members.fullName,
          memberNameAm: members.fullNameAm,
          memberChristianName: members.christianName,
          phone: members.phone,
          isUrgent: members.isUrgent,
          isCommunicant: members.isCommunicant,
          lastConsultationAt: members.lastConsultationAt,
          scheduledStart: consultations.scheduledStart,
          scheduledEnd: consultations.scheduledEnd,
          mode: consultations.mode,
          confirmationStatus: consultations.confirmationStatus,
          outcome: consultations.outcome,
          scheduledByPriest: consultations.scheduledByPriest,
          followUpNote: consultations.followUpNote,
        })
        .from(consultations)
        .innerJoin(members, eq(consultations.memberId, members.id))
        .where(
          and(
            eq(consultations.priestId, priestId),
            eq(members.isActive, true),
            gte(consultations.scheduledStart, todayEnd),
            lte(consultations.scheduledStart, next60DaysEnd),
            eq(consultations.outcome, 'scheduled'),
          ),
        )
        .orderBy(asc(consultations.scheduledStart)),
      db
        .select({
          id: members.id,
          fullName: members.fullName,
          fullNameAm: members.fullNameAm,
          christianName: members.christianName,
          phone: members.phone,
          isUrgent: members.isUrgent,
          isCommunicant: members.isCommunicant,
          consultationFrequencyDays: members.consultationFrequencyDays,
          lastConsultationAt: members.lastConsultationAt,
          nextConsultationDueAt: members.nextConsultationDueAt,
        })
        .from(members)
        .where(and(eq(members.priestId, priestId), eq(members.isActive, true)))
        .orderBy(asc(members.nextConsultationDueAt)),
      db
        .select({
          id: consultations.id,
          memberId: consultations.memberId,
          followUpNote: consultations.followUpNote,
          scheduledStart: consultations.scheduledStart,
        })
        .from(consultations)
        .where(and(eq(consultations.priestId, priestId), isNotNull(consultations.followUpNote)))
        .orderBy(desc(consultations.scheduledStart), desc(consultations.updatedAt)),
    ]);

    const notesByMember = new Map<number, Array<{ id: number; note: string; at: Date }>>();
    for (const item of notedConsultations) {
      const cleaned = item.followUpNote?.trim();
      if (!cleaned) continue;
      const list = notesByMember.get(item.memberId) ?? [];
      list.push({ id: item.id, note: cleaned, at: item.scheduledStart });
      notesByMember.set(item.memberId, list);
    }

    const enrichConsultation = <T extends { id: number; memberId: number; followUpNote: string | null }>(
      row: T,
    ) => {
      const memberNotes = notesByMember.get(row.memberId) ?? [];
      const prev = memberNotes.find((n) => n.id !== row.id) ?? null;
      return {
        ...row,
        followUpNote: row.followUpNote?.trim() || null,
        previousNote: prev?.note ?? null,
        previousNoteAt: prev?.at ?? null,
      };
    };

    const enrichedToday = todayRows.map(enrichConsultation);
    const enrichedUpcoming = upcomingRows.map(enrichConsultation);

    return {
      summary: {
        todayCount: enrichedToday.length,
        confirmedTodayCount: enrichedToday.filter((c) => c.confirmationStatus === 'confirmed').length,
        completedTodayCount: enrichedToday.filter((c) => c.outcome === 'completed').length,
        urgentCount: 0,
        totalMembers: allActiveMembers.length,
      },
      todayConsultations: enrichedToday,
      upcomingConsultations: enrichedUpcoming,
      urgentMembers: [],
    };
  } catch (error) {
    console.error('Failed to load priest daily dashboard:', error);
    throw new Error('Could not load daily dashboard.', { cause: error });
  }
}

export async function recordConsultationOutcome(
  priestId: number,
  consultationId: number,
  outcome: ConsultationOutcome,
) {
  try {
    const existingRows = await db
      .select({
        id: consultations.id,
        memberId: consultations.memberId,
        mode: consultations.mode,
      })
      .from(consultations)
      .where(and(eq(consultations.id, consultationId), eq(consultations.priestId, priestId)))
      .limit(1);

    if (existingRows.length === 0) {
      return null;
    }

    const session = existingRows[0];
    const now = new Date();

    const updatedSessions = await db
      .update(consultations)
      .set({ outcome, updatedAt: now })
      .where(eq(consultations.id, session.id))
      .returning();

    const memberRows = await db
      .select()
      .from(members)
      .where(eq(members.id, session.memberId))
      .limit(1);
    const member = memberRows[0];

    let nextDueDate: Date | null = null;

    if (member && outcome === 'completed') {
      nextDueDate = new Date(
        now.getTime() + member.consultationFrequencyDays * 24 * 60 * 60 * 1000,
      );
      await db
        .update(members)
        .set({
          lastConsultationAt: now,
          nextConsultationDueAt: nextDueDate,
          isUrgent: false,
          updatedAt: now,
        })
        .where(eq(members.id, member.id));
    }

    // Missed or rescheduled calls are rescheduled manually by the Priest on their calendar.
    return {
      consultation: updatedSessions[0],
      rescheduledSession: null,
      nextDueDate,
    };
  } catch (error) {
    console.error('Failed to record consultation outcome:', error);
    throw new Error('Could not save consultation outcome.', { cause: error });
  }
}

export async function updateConsultationConfirmation(
  priestId: number,
  consultationId: number,
  confirmationStatus: ConsultationConfirmation,
) {
  try {
    const updated = await db
      .update(consultations)
      .set({ confirmationStatus, updatedAt: new Date() })
      .where(and(eq(consultations.id, consultationId), eq(consultations.priestId, priestId)))
      .returning();
    return updated[0] ?? null;
  } catch (error) {
    console.error('Failed to update confirmation status:', error);
    throw new Error('Could not update confirmation status.', { cause: error });
  }
}

export async function updateConsultationNote(
  priestId: number,
  consultationId: number,
  followUpNote: string,
) {
  try {
    const cleaned = followUpNote.trim();
    const updated = await db
      .update(consultations)
      .set({
        followUpNote: cleaned.length > 0 ? cleaned : null,
        updatedAt: new Date(),
      })
      .where(and(eq(consultations.id, consultationId), eq(consultations.priestId, priestId)))
      .returning();
    return updated[0] ?? null;
  } catch (error) {
    console.error('Failed to save consultation follow-up note:', error);
    throw new Error('Could not save follow-up note.', { cause: error });
  }
}

export async function deleteConsultationById(consultationId: number) {
  try {
    const deleted = await db
      .delete(consultations)
      .where(eq(consultations.id, consultationId))
      .returning();
    return deleted[0] ?? null;
  } catch (error) {
    console.error('Failed to delete consultation:', error);
    throw new Error('Could not delete consultation.', { cause: error });
  }
}

export async function listMemberConsultationNotes(priestId: number, memberId: number) {
  try {
    const rows = await db
      .select({
        id: consultations.id,
        scheduledStart: consultations.scheduledStart,
        outcome: consultations.outcome,
        followUpNote: consultations.followUpNote,
        updatedAt: consultations.updatedAt,
      })
      .from(consultations)
      .where(
        and(
          eq(consultations.priestId, priestId),
          eq(consultations.memberId, memberId),
          isNotNull(consultations.followUpNote),
        ),
      )
      .orderBy(desc(consultations.scheduledStart), desc(consultations.updatedAt))
      .limit(30);

    return rows
      .filter((r) => Boolean(r.followUpNote && r.followUpNote.trim().length > 0))
      .map((r) => ({
        id: r.id,
        scheduledStart: r.scheduledStart,
        outcome: r.outcome,
        followUpNote: r.followUpNote!.trim(),
        updatedAt: r.updatedAt,
      }));
  } catch (error) {
    console.error('Failed to load member follow-up notes:', error);
    throw new Error('Could not load member follow-up notes.', { cause: error });
  }
}
