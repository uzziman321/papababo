import { getEatDateParts } from './ethiopian-calendar.ts';

export type ConsultationMode = 'phone';
export type ConsultationConfirmation = 'pending' | 'confirmed' | 'declined' | 'reschedule_requested';
export type ConsultationOutcome =
  | 'scheduled'
  | 'completed'
  | 'no_answer'
  | 'rescheduled'
  | 'follow_up_required'
  | 'urgent_follow_up';

export interface AvailabilityRuleInput {
  dayOfWeek: number; // 0 (Sun) .. 6 (Sat)
  startTimeEat: string; // 'HH:MM'
  endTimeEat: string; // 'HH:MM'
  sessionLengthMinutes: number;
  dailyLimit: number;
  isActive: boolean;
}

export interface ScheduledSlot {
  scheduledStart: Date;
  scheduledEnd: Date;
}

export interface SchedulableMember {
  id: number;
  fullName: string;
  consultationFrequencyDays: number;
  isUrgent: boolean;
  lastConsultationAt: Date | null;
  nextConsultationDueAt: Date | null;
}

export function normalizeEthiopianPhone(raw: string): string {
  const hasLeadingPlus = raw.trim().startsWith('+');
  const digits = raw.replace(/\D/g, '');
  if (!digits) return '';
  if (hasLeadingPlus) return `+${digits}`;
  if (digits.startsWith('251') && digits.length >= 12) return `+${digits}`;
  if (digits.startsWith('0') && digits.length >= 10) return `+251${digits.slice(1)}`;
  if ((digits.startsWith('9') || digits.startsWith('7')) && digits.length === 9) {
    return `+251${digits}`;
  }
  return digits;
}

// Converts an Addis Ababa (EAT = UTC+3) wall-clock date/time into exact UTC Date
export function buildEatUtcDate(
  eatYear: number,
  eatMonth: number,
  eatDay: number,
  hour: number,
  minute: number,
): Date {
  const utcMs = Date.UTC(eatYear, eatMonth - 1, eatDay, hour - 3, minute, 0, 0);
  return new Date(utcMs);
}

export function getEatDayKey(date: Date): string {
  const eat = getEatDateParts(date);
  return `${eat.year}-${String(eat.month).padStart(2, '0')}-${String(eat.day).padStart(2, '0')}`;
}

export function getEatDayRangeUtc(date: Date = new Date()): { start: Date; end: Date } {
  const eat = getEatDateParts(date);
  const start = buildEatUtcDate(eat.year, eat.month, eat.day, 0, 0);
  const end = new Date(start.getTime() + 24 * 60 * 60 * 1000);
  return { start, end };
}

function parseHhMm(value: string): { hour: number; minute: number } {
  const [hStr, mStr] = value.split(':');
  const hour = Math.max(0, Math.min(23, Number(hStr) || 9));
  const minute = Math.max(0, Math.min(59, Number(mStr) || 0));
  return { hour, minute };
}

export function slotsOverlap(aStart: Date, aEnd: Date, bStart: Date, bEnd: Date): boolean {
  return aStart.getTime() < bEnd.getTime() && aEnd.getTime() > bStart.getTime();
}

function generateDayCandidateSlots(
  eatYear: number,
  eatMonth: number,
  eatDay: number,
  rule: AvailabilityRuleInput,
  earliestAllowed: Date,
  existingSlots: ScheduledSlot[],
): ScheduledSlot[] {
  const { hour: startH, minute: startM } = parseHhMm(rule.startTimeEat);
  const { hour: endH, minute: endM } = parseHhMm(rule.endTimeEat);
  const startTotalMin = startH * 60 + startM;
  const endTotalMin = endH * 60 + endM;
  const duration = Math.max(10, Math.min(180, rule.sessionLengthMinutes || 30));

  const candidates: ScheduledSlot[] = [];
  for (let m = startTotalMin; m + duration <= endTotalMin; m += duration) {
    const slotStart = buildEatUtcDate(
      eatYear,
      eatMonth,
      eatDay,
      Math.floor(m / 60),
      m % 60,
    );
    const slotEnd = new Date(slotStart.getTime() + duration * 60 * 1000);
    if (slotStart.getTime() < earliestAllowed.getTime()) continue;
    const hasCollision = existingSlots.some((ex) =>
      slotsOverlap(slotStart, slotEnd, ex.scheduledStart, ex.scheduledEnd),
    );
    if (!hasCollision) {
      candidates.push({ scheduledStart: slotStart, scheduledEnd: slotEnd });
    }
  }
  return candidates;
}

export function findNextAvailableSlot(params: {
  rules: AvailabilityRuleInput[];
  existingSlots: ScheduledSlot[];
  now?: Date;
  minDaysAhead?: number;
  maxDaysAhead?: number;
  preferEvenDistribution?: boolean;
  maxDailyCalls?: number;
}): ScheduledSlot | null {
  const now = params.now ?? new Date();
  const minDaysAhead = params.minDaysAhead ?? 0;
  const maxDaysAhead = params.maxDaysAhead ?? 30;
  const preferEven = params.preferEvenDistribution ?? false;

  const activeRuleByDay = new Map<number, AvailabilityRuleInput>();
  for (const r of params.rules) {
    const dayCap = params.maxDailyCalls !== undefined ? params.maxDailyCalls : r.dailyLimit;
    if (r.isActive && dayCap > 0) {
      activeRuleByDay.set(r.dayOfWeek, r);
    }
  }
  if (activeRuleByDay.size === 0) return null;

  // Count how many sessions are already booked per EAT calendar day
  const countByDay = new Map<string, number>();
  for (const slot of params.existingSlots) {
    const key = getEatDayKey(slot.scheduledStart);
    countByDay.set(key, (countByDay.get(key) ?? 0) + 1);
  }

  // Buffer of 15 minutes from "now" so we never book a slot in the past
  const earliestAllowed = new Date(now.getTime() + 15 * 60 * 1000);
  const baseEat = getEatDateParts(now);

  interface DayOption {
    dayKey: string;
    loadCount: number;
    firstSlot: ScheduledSlot;
  }

  const viableDays: DayOption[] = [];

  for (let offset = minDaysAhead; offset <= maxDaysAhead; offset++) {
    const probeUtc = buildEatUtcDate(baseEat.year, baseEat.month, baseEat.day + offset, 12, 0);
    const probeEat = getEatDateParts(probeUtc);
    const rule = activeRuleByDay.get(probeEat.weekdayIndex);
    if (!rule) continue;

    const dayKey = `${probeEat.year}-${String(probeEat.month).padStart(2, '0')}-${String(
      probeEat.day,
    ).padStart(2, '0')}`;
    const currentCount = countByDay.get(dayKey) ?? 0;
    const effectiveDailyLimit =
      params.maxDailyCalls !== undefined ? params.maxDailyCalls : rule.dailyLimit;
    if (currentCount >= effectiveDailyLimit) continue;

    const candidates = generateDayCandidateSlots(
      probeEat.year,
      probeEat.month,
      probeEat.day,
      rule,
      earliestAllowed,
      params.existingSlots,
    );
    if (candidates.length === 0) continue;

    if (!preferEven) {
      // Earliest open slot immediately
      return candidates[0];
    }

    viableDays.push({
      dayKey,
      loadCount: currentCount,
      firstSlot: candidates[0],
    });
  }

  if (viableDays.length === 0) return null;

  // Pick the least-loaded working day to distribute routine consultations evenly
  viableDays.sort((a, b) => {
    if (a.loadCount !== b.loadCount) return a.loadCount - b.loadCount;
    return a.firstSlot.scheduledStart.getTime() - b.firstSlot.scheduledStart.getTime();
  });

  return viableDays[0].firstSlot;
}

// PRIVACY RULE #4: Auto-scheduler ONLY inspects member call cadence and weekly availability.
// Financial/contribution data is completely absent from this algorithm.
export function computeAutoSchedulePlan(params: {
  members: SchedulableMember[];
  rules: AvailabilityRuleInput[];
  existingConsultations: Array<{
    memberId: number;
    scheduledStart: Date;
    scheduledEnd: Date;
    outcome: string;
  }>;
  horizonDays: number;
  defaultMode: ConsultationMode;
  maxDailyCalls?: number;
  now?: Date;
}): Array<{
  memberId: number;
  scheduledStart: Date;
  scheduledEnd: Date;
  mode: ConsultationMode;
  reason: 'due' | 'upcoming';
}> {
  const now = params.now ?? new Date();
  const horizonMs = params.horizonDays * 24 * 60 * 60 * 1000;
  const horizonCutoff = new Date(now.getTime() + horizonMs);

  // Skip members who already have an upcoming active ('scheduled') consultation,
  // and count all non-rescheduled sessions (including completed calls earlier today) toward daily caps.
  const alreadyScheduledMemberIds = new Set<number>();
  const workingSlots: ScheduledSlot[] = [];

  for (const c of params.existingConsultations) {
    if (c.outcome === 'scheduled' && c.scheduledEnd.getTime() > now.getTime()) {
      alreadyScheduledMemberIds.add(c.memberId);
    }
    if (c.outcome !== 'rescheduled') {
      workingSlots.push({
        scheduledStart: c.scheduledStart,
        scheduledEnd: c.scheduledEnd,
      });
    }
  }

  interface RankedMember {
    member: SchedulableMember;
    tier: 1 | 2; // 1 = ready to schedule now, 2 = scheduled within horizon
    dueAtMs: number;
    reason: 'due' | 'upcoming';
  }

  const queue: RankedMember[] = [];
  for (const m of params.members) {
    if (alreadyScheduledMemberIds.has(m.id)) continue;

    const dueAtMs = m.nextConsultationDueAt
      ? m.nextConsultationDueAt.getTime()
      : m.lastConsultationAt
        ? m.lastConsultationAt.getTime() + m.consultationFrequencyDays * 24 * 60 * 60 * 1000
        : 0; // Ready to be scheduled immediately

    if (dueAtMs <= now.getTime()) {
      queue.push({ member: m, tier: 1, dueAtMs, reason: 'due' });
    } else if (dueAtMs <= horizonCutoff.getTime()) {
      queue.push({ member: m, tier: 2, dueAtMs, reason: 'upcoming' });
    }
  }

  // Sort by earliest next call date
  queue.sort((a, b) => {
    if (a.tier !== b.tier) return a.tier - b.tier;
    return a.dueAtMs - b.dueAtMs;
  });

  const planned: Array<{
    memberId: number;
    scheduledStart: Date;
    scheduledEnd: Date;
    mode: ConsultationMode;
    reason: 'due' | 'upcoming';
  }> = [];

  const baseEat = getEatDateParts(now);
  const baseEatDayUtcMs = Date.UTC(baseEat.year, baseEat.month - 1, baseEat.day);

  for (const item of queue) {
    let minDaysAhead = 0;
    if (item.tier === 2) {
      const dueEat = getEatDateParts(new Date(item.dueAtMs));
      const dueEatDayUtcMs = Date.UTC(dueEat.year, dueEat.month - 1, dueEat.day);
      minDaysAhead = Math.max(
        0,
        Math.round((dueEatDayUtcMs - baseEatDayUtcMs) / (24 * 60 * 60 * 1000)),
      );
    }

    const slot = findNextAvailableSlot({
      rules: params.rules,
      existingSlots: workingSlots,
      now,
      minDaysAhead,
      maxDaysAhead: Math.max(minDaysAhead + 7, params.horizonDays),
      // Distribute consultations evenly across working days on or after the due date
      preferEvenDistribution: true,
      maxDailyCalls: params.maxDailyCalls,
    });

    if (!slot) break; // All slots in horizon are full

    workingSlots.push(slot);
    planned.push({
      memberId: item.member.id,
      scheduledStart: slot.scheduledStart,
      scheduledEnd: slot.scheduledEnd,
      mode: params.defaultMode,
      reason: item.reason,
    });
  }

  return planned;
}
