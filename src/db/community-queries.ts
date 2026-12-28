import { and, asc, desc, eq, inArray, isNotNull, sql } from 'drizzle-orm';
import { db } from './index.ts';
import {
  contributionAuditLogs,
  contributions,
  eventRsvps,
  events,
  fundraisingCampaigns,
  members,
  priests,
  scheduledMessages,
  users,
} from './schema.ts';
import { getOrCreateParishSettings, type UserRole } from './queries.ts';
import { getEventSocialCountsMap } from './engagement-queries.ts';
import { formatEatTime, formatParishDate } from '../lib/ethiopian-calendar.ts';

export function buildEventTelegramPostText(ev: {
  titleEn: string;
  titleAm: string;
  location: string;
  description: string;
  startsAt?: Date | string | null;
}): string {
  const primaryTitle = ev.titleAm || ev.titleEn;
  const secondaryTitle =
    ev.titleAm && ev.titleEn && ev.titleAm !== ev.titleEn ? `\n${ev.titleEn}` : '';
  let whenLine = '';
  if (ev.startsAt) {
    const startDate = ev.startsAt instanceof Date ? ev.startsAt : new Date(ev.startsAt);
    if (!Number.isNaN(startDate.getTime())) {
      const ethDate = formatParishDate(startDate, 'ethiopian', 'am', true);
      const eatTime = formatEatTime(startDate, 'am');
      whenLine = `📅 ${ethDate} · ${eatTime}`;
    }
  }
  return [
    `🎉 *${primaryTitle}*${secondaryTitle}`,
    whenLine,
    ev.location ? `📍 ${ev.location}` : '',
    ev.description ? `\n${ev.description}` : '',
    ``,
    `Tap below to Like ❤️, Comment 💬, or RSVP!`,
  ]
    .filter(Boolean)
    .join('\n');
}

export function buildCampaignTelegramPostText(camp: {
  titleEn: string;
  titleAm: string;
  beneficiary: string;
  targetAmountEtb: number;
  description: string;
  paymentInstructions: string;
}): string {
  const title = camp.titleAm || camp.titleEn;
  return [
    `🤝 *${title}*`,
    camp.beneficiary ? `🎯 ${camp.beneficiary}` : '',
    `💰 Target / የታቀደው፦ ${camp.targetAmountEtb.toLocaleString()} ETB`,
    camp.description ? `\n${camp.description}` : '',
    camp.paymentInstructions ? `\n💳 *Payment / የክፍያ መመሪያ፦*\n${camp.paymentInstructions}` : '',
  ]
    .filter(Boolean)
    .join('\n');
}

// Single community under the Priest:
// Admin, Priest, and assigned Organizers (role='group_leader') assist across the entire community.
// Pastoral consultation privacy is enforced separately via requirePriestOrAdmin middleware & projections.
export async function getAllowedGroupIdsForUser(
  _userId: number,
  role: UserRole,
): Promise<number[] | 'all'> {
  if (role === 'admin' || role === 'priest' || role === 'group_leader') return 'all';
  return [];
}

export async function assertUserCanAccessGroup(
  _userId: number,
  role: UserRole,
  _groupId: number,
): Promise<boolean> {
  return role === 'admin' || role === 'priest' || role === 'group_leader';
}

// PRIVACY RULE #1: Community member projection deliberately EXCLUDES all consultation fields
// (no consultationFrequencyDays, no isUrgent, no lastConsultationAt, no nextConsultationDueAt).
export async function getGroupContributionsWorkspace(params: {
  groupId?: number | null;
  periodYear: number;
  periodMonth: number;
}) {
  try {
    const [parish, communityMembers, monthContributions, annualContributions, auditRows] =
      await Promise.all([
        getOrCreateParishSettings(),
        db
          .select({
            id: members.id,
            fullName: members.fullName,
            fullNameAm: members.fullNameAm,
            phone: members.phone,
            contributionOptOut: members.contributionOptOut,
            hasTelegram: sql<boolean>`${members.telegramChatId} is not null`,
          })
          .from(members)
          .where(eq(members.isActive, true))
          .orderBy(asc(members.fullName)),
        db
          .select({
            id: contributions.id,
            memberId: contributions.memberId,
            groupId: contributions.groupId,
            periodYear: contributions.periodYear,
            periodMonth: contributions.periodMonth,
            amountEtb: contributions.amountEtb,
            paymentDate: contributions.paymentDate,
            paymentMethod: contributions.paymentMethod,
            transactionReference: contributions.transactionReference,
            receiptImageUrl: contributions.receiptImageUrl,
            status: contributions.status,
            verifiedByUserId: contributions.verifiedByUserId,
            verifiedAt: contributions.verifiedAt,
            createdAt: contributions.createdAt,
            memberName: members.fullName,
            memberNameAm: members.fullNameAm,
            memberPhone: members.phone,
          })
          .from(contributions)
          .innerJoin(members, eq(contributions.memberId, members.id))
          .where(
            and(
              eq(contributions.periodYear, params.periodYear),
              eq(contributions.periodMonth, params.periodMonth),
            ),
          )
          .orderBy(desc(contributions.createdAt)),
        db
          .select({
            periodMonth: contributions.periodMonth,
            amountEtb: contributions.amountEtb,
            status: contributions.status,
          })
          .from(contributions)
          .where(eq(contributions.periodYear, params.periodYear)),
        db
          .select({
            id: contributionAuditLogs.id,
            contributionId: contributionAuditLogs.contributionId,
            action: contributionAuditLogs.action,
            previousStatus: contributionAuditLogs.previousStatus,
            newStatus: contributionAuditLogs.newStatus,
            amountEtb: contributionAuditLogs.amountEtb,
            details: contributionAuditLogs.details,
            createdAt: contributionAuditLogs.createdAt,
            actorName: users.displayName,
            actorEmail: users.email,
            memberName: members.fullName,
          })
          .from(contributionAuditLogs)
          .innerJoin(contributions, eq(contributionAuditLogs.contributionId, contributions.id))
          .innerJoin(members, eq(contributions.memberId, members.id))
          .leftJoin(users, eq(contributionAuditLogs.actorUserId, users.id))
          .orderBy(desc(contributionAuditLogs.createdAt))
          .limit(60),
      ]);

    // Build member payment status for the selected Ethiopian month
    const latestByMember = new Map<number, (typeof monthContributions)[number]>();
    for (const c of monthContributions) {
      const existing = latestByMember.get(c.memberId);
      // Prefer verified > pending > rejected
      if (!existing || (existing.status !== 'verified' && c.status === 'verified')) {
        latestByMember.set(c.memberId, c);
      }
    }

    const memberStatuses = communityMembers.map((m) => {
      const c = latestByMember.get(m.id) ?? null;
      const state: 'opted_out' | 'verified' | 'pending_verification' | 'unpaid' =
        m.contributionOptOut
          ? 'opted_out'
          : c?.status === 'verified'
            ? 'verified'
            : c?.status === 'pending'
              ? 'pending_verification'
              : 'unpaid';
      return {
        ...m,
        paymentState: state,
        contribution: c,
      };
    });

    // Aggregate 13-month Ethiopian annual report
    const annualByMonth = Array.from({ length: 13 }, (_, idx) => ({
      month: idx + 1,
      verifiedEtb: 0,
      pendingEtb: 0,
      verifiedCount: 0,
      pendingCount: 0,
    }));

    for (const row of annualContributions) {
      const bucket = annualByMonth[row.periodMonth - 1];
      if (!bucket) continue;
      if (row.status === 'verified') {
        bucket.verifiedEtb += row.amountEtb;
        bucket.verifiedCount += 1;
      } else if (row.status === 'pending') {
        bucket.pendingEtb += row.amountEtb;
        bucket.pendingCount += 1;
      }
    }

    const totalVerifiedMonthEtb = monthContributions
      .filter((c) => c.status === 'verified')
      .reduce((acc, c) => acc + c.amountEtb, 0);
    const totalPendingMonthEtb = monthContributions
      .filter((c) => c.status === 'pending')
      .reduce((acc, c) => acc + c.amountEtb, 0);
    const totalVerifiedYearEtb = annualByMonth.reduce((acc, m) => acc + m.verifiedEtb, 0);

    return {
      group: null,
      suggestedMonthlyEtb: parish.suggestedMonthlyEtb ?? 200,
      summary: {
        totalMembers: communityMembers.length,
        paidCount: memberStatuses.filter((m) => m.paymentState === 'verified').length,
        pendingVerificationCount: memberStatuses.filter(
          (m) => m.paymentState === 'pending_verification',
        ).length,
        unpaidCount: memberStatuses.filter((m) => m.paymentState === 'unpaid').length,
        optedOutCount: memberStatuses.filter((m) => m.paymentState === 'opted_out').length,
        totalVerifiedMonthEtb,
        totalPendingMonthEtb,
        totalVerifiedYearEtb,
      },
      memberStatuses,
      contributions: monthContributions,
      annualByMonth,
      auditLogs: auditRows,
    };
  } catch (error) {
    console.error('Failed to load contributions workspace:', error);
    throw new Error('Could not load contribution records.', { cause: error });
  }
}

export async function recordContributionWithAudit(params: {
  actorUserId: number;
  groupId?: number | null;
  memberId: number;
  periodYear: number;
  periodMonth: number;
  amountEtb: number;
  paymentDate: Date;
  paymentMethod: 'telebirr' | 'bank' | 'cash';
  transactionReference: string;
  receiptImageUrl: string | null;
  markVerifiedImmediately: boolean;
}) {
  try {
    const memberRows = await db
      .select({ id: members.id, groupId: members.groupId })
      .from(members)
      .where(and(eq(members.id, params.memberId), eq(members.isActive, true)))
      .limit(1);

    if (memberRows.length === 0) {
      return { error: 'Member not found in the community.', status: 404 as const };
    }

    const status = params.markVerifiedImmediately ? 'verified' : 'pending';
    const now = new Date();

    const [created] = await db
      .insert(contributions)
      .values({
        memberId: params.memberId,
        groupId: params.groupId ?? memberRows[0].groupId ?? null,
        periodYear: params.periodYear,
        periodMonth: params.periodMonth,
        amountEtb: params.amountEtb,
        paymentDate: params.paymentDate,
        paymentMethod: params.paymentMethod,
        transactionReference: params.transactionReference.trim(),
        receiptImageUrl: params.receiptImageUrl,
        status,
        verifiedByUserId: params.markVerifiedImmediately ? params.actorUserId : null,
        verifiedAt: params.markVerifiedImmediately ? now : null,
      })
      .returning();

    await db.insert(contributionAuditLogs).values({
      contributionId: created.id,
      actorUserId: params.actorUserId,
      action: params.markVerifiedImmediately ? 'created_and_verified' : 'created',
      previousStatus: null,
      newStatus: status,
      amountEtb: created.amountEtb,
      details: `${params.paymentMethod.toUpperCase()}${
        params.transactionReference ? ` · Ref: ${params.transactionReference.trim()}` : ''
      }`,
    });

    return { contribution: created, status: 201 as const };
  } catch (error) {
    console.error('Failed to record contribution:', error);
    throw new Error('Could not record contribution.', { cause: error });
  }
}

export async function verifyOrRejectContribution(params: {
  actorUserId: number;
  role: UserRole;
  contributionId: number;
  newStatus: 'verified' | 'rejected';
  details: string;
}) {
  if (params.role !== 'admin' && params.role !== 'group_leader') {
    return {
      error: 'Forbidden: Only Administrators and Organizers can verify contributions.',
      status: 403 as const,
    };
  }
  try {
    const existingRows = await db
      .select()
      .from(contributions)
      .where(eq(contributions.id, params.contributionId))
      .limit(1);

    if (existingRows.length === 0) {
      return { error: 'Contribution record not found.', status: 404 as const };
    }

    const current = existingRows[0];

    const [updated] = await db
      .update(contributions)
      .set({
        status: params.newStatus,
        verifiedByUserId: params.actorUserId,
        verifiedAt: new Date(),
      })
      .where(eq(contributions.id, current.id))
      .returning();

    await db.insert(contributionAuditLogs).values({
      contributionId: current.id,
      actorUserId: params.actorUserId,
      action: params.newStatus,
      previousStatus: current.status,
      newStatus: params.newStatus,
      amountEtb: current.amountEtb,
      details: params.details.trim() || `Marked as ${params.newStatus}`,
    });

    return { contribution: updated, status: 200 as const };
  } catch (error) {
    console.error('Failed to verify contribution:', error);
    throw new Error('Could not update contribution status.', { cause: error });
  }
}

export async function toggleMemberContributionOptOut(params: {
  actorUserId: number;
  role: UserRole;
  groupId?: number | null;
  memberId: number;
  optOut: boolean;
}) {
  if (params.role !== 'admin' && params.role !== 'group_leader') {
    return { error: 'Forbidden: Access denied.', status: 403 as const };
  }
  try {
    const updated = await db
      .update(members)
      .set({ contributionOptOut: params.optOut, updatedAt: new Date() })
      .where(eq(members.id, params.memberId))
      .returning({
        id: members.id,
        contributionOptOut: members.contributionOptOut,
      });
    if (updated.length === 0) {
      return { error: 'Member not found.', status: 404 as const };
    }
    return { member: updated[0], status: 200 as const };
  } catch (error) {
    console.error('Failed to toggle opt-out:', error);
    throw new Error('Could not update opt-out preference.', { cause: error });
  }
}

// Bulk contribution reminder: strictly SKIPS paid/pending-verification members and opted-out members!
export async function queueUnpaidContributionReminders(params: {
  actorUserId: number;
  groupId?: number | null;
  periodYear: number;
  periodMonth: number;
  customMessage: string;
}) {
  try {
    const workspace = await getGroupContributionsWorkspace({
      periodYear: params.periodYear,
      periodMonth: params.periodMonth,
    });

    const unpaidTargets = workspace.memberStatuses.filter((m) => m.paymentState === 'unpaid');
    const skippedPaidOrPending =
      workspace.summary.paidCount + workspace.summary.pendingVerificationCount;
    const skippedOptOut = workspace.summary.optedOutCount;

    if (unpaidTargets.length === 0) {
      return {
        queuedCount: 0,
        skippedPaidOrPending,
        skippedOptOut,
        messageId: null,
      };
    }

    const [queued] = await db
      .insert(scheduledMessages)
      .values({
        createdByUserId: params.actorUserId,
        groupId: null,
        messageType: 'contribution_reminder',
        bodyText: params.customMessage.trim(),
        scheduledFor: new Date(),
        status: 'queued',
        sentCount: 0,
      })
      .returning();

    return {
      queuedCount: unpaidTargets.length,
      skippedPaidOrPending,
      skippedOptOut,
      messageId: queued.id,
    };
  } catch (error) {
    console.error('Failed to queue bulk reminders:', error);
    throw new Error('Could not queue contribution reminders.', { cause: error });
  }
}

// --- Fundraising Campaigns (Single Community + Optional Event Link + Admin/Priest Approval) ---

export async function listCampaignsForUser(_userId: number, role: UserRole) {
  if (role !== 'admin' && role !== 'priest' && role !== 'group_leader') {
    return [];
  }
  try {
    return await db
      .select({
        id: fundraisingCampaigns.id,
        groupId: fundraisingCampaigns.groupId,
        groupNameEn: sql<string | null>`null`,
        groupNameAm: sql<string | null>`null`,
        eventId: fundraisingCampaigns.eventId,
        eventTitleEn: events.titleEn,
        eventTitleAm: events.titleAm,
        responsibleLeaderId: fundraisingCampaigns.responsibleLeaderId,
        leaderName: users.displayName,
        leaderEmail: users.email,
        titleEn: fundraisingCampaigns.titleEn,
        titleAm: fundraisingCampaigns.titleAm,
        description: fundraisingCampaigns.description,
        beneficiary: fundraisingCampaigns.beneficiary,
        targetAmountEtb: fundraisingCampaigns.targetAmountEtb,
        collectedAmountEtb: fundraisingCampaigns.collectedAmountEtb,
        startDate: fundraisingCampaigns.startDate,
        endDate: fundraisingCampaigns.endDate,
        paymentInstructions: fundraisingCampaigns.paymentInstructions,
        approvalStatus: fundraisingCampaigns.approvalStatus,
        mediaUrlsJson: fundraisingCampaigns.mediaUrlsJson,
        expenditureReport: fundraisingCampaigns.expenditureReport,
        createdAt: fundraisingCampaigns.createdAt,
      })
      .from(fundraisingCampaigns)
      .leftJoin(events, eq(fundraisingCampaigns.eventId, events.id))
      .innerJoin(users, eq(fundraisingCampaigns.responsibleLeaderId, users.id))
      .orderBy(desc(fundraisingCampaigns.createdAt));
  } catch (error) {
    console.error('Failed to list campaigns:', error);
    throw new Error('Could not load fundraising campaigns.', { cause: error });
  }
}

export async function createCampaign(params: {
  actorUserId: number;
  role: UserRole;
  groupId?: number | null;
  eventId?: number | null;
  titleEn: string;
  titleAm: string;
  description: string;
  beneficiary: string;
  targetAmountEtb: number;
  startDate: Date;
  endDate: Date;
  paymentInstructions: string;
  mediaUrls: string[];
}) {
  if (params.role !== 'admin' && params.role !== 'priest' && params.role !== 'group_leader') {
    return {
      error: 'Forbidden: Only Administrators, Priests, and Organizers can create fundraising campaigns.',
      status: 403 as const,
    };
  }

  try {
    let resolvedEventId: number | null = null;
    if (params.eventId) {
      const evRows = await db
        .select({ id: events.id })
        .from(events)
        .where(eq(events.id, params.eventId))
        .limit(1);
      if (evRows.length === 0) {
        return { error: 'Selected event was not found.', status: 404 as const };
      }
      resolvedEventId = evRows[0].id;
    }

    // All newly created fundraising campaigns start as 'pending' and require confirmation
    // in the Priest approval workflow before being published to Telegram members.
    const [created] = await db
      .insert(fundraisingCampaigns)
      .values({
        groupId: null,
        eventId: resolvedEventId,
        responsibleLeaderId: params.actorUserId,
        titleEn: params.titleEn.trim(),
        titleAm: params.titleAm.trim(),
        description: params.description.trim(),
        beneficiary: params.beneficiary.trim(),
        targetAmountEtb: params.targetAmountEtb,
        collectedAmountEtb: 0,
        startDate: params.startDate,
        endDate: params.endDate,
        paymentInstructions: params.paymentInstructions.trim(),
        approvalStatus: 'pending',
        approvedByUserId: null,
        mediaUrlsJson: JSON.stringify(params.mediaUrls),
        expenditureReport: '',
      })
      .returning();

    return { campaign: created, status: 201 as const };
  } catch (error) {
    console.error('Failed to create campaign:', error);
    throw new Error('Could not create fundraising campaign.', { cause: error });
  }
}

export async function updateCampaign(params: {
  actorUserId: number;
  role: UserRole;
  campaignId: number;
  addCollectedEtb?: number;
  approvalStatus?: 'pending' | 'approved' | 'closed';
  expenditureReport?: string;
  mediaUrls?: string[];
}) {
  const canApprove = params.role === 'admin' || params.role === 'priest';
  if (!canApprove && params.role !== 'group_leader') {
    return {
      error: 'Forbidden: Only Administrators, Priests, and Organizers can update campaigns.',
      status: 403 as const,
    };
  }

  try {
    const existingRows = await db
      .select()
      .from(fundraisingCampaigns)
      .where(eq(fundraisingCampaigns.id, params.campaignId))
      .limit(1);

    if (existingRows.length === 0) {
      return { error: 'Campaign not found.', status: 404 as const };
    }
    const current = existingRows[0];

    if (!canApprove) {
      if (params.approvalStatus !== undefined) {
        return {
          error: 'Forbidden: Only Administrators or the Priest can approve or close campaigns.',
          status: 403 as const,
        };
      }
      if (current.approvalStatus !== 'approved') {
        return {
          error: 'This campaign must be approved by the Priest or Admin before recording donations.',
          status: 400 as const,
        };
      }
    }

    const patch: Record<string, unknown> = {};
    if (params.addCollectedEtb !== undefined && params.addCollectedEtb > 0) {
      patch['collectedAmountEtb'] = sql`${fundraisingCampaigns.collectedAmountEtb} + ${params.addCollectedEtb}`;
    }
    if (params.approvalStatus !== undefined && canApprove) {
      patch['approvalStatus'] = params.approvalStatus;
      if (params.approvalStatus === 'approved') {
        patch['approvedByUserId'] = params.actorUserId;
      }
    }
    if (params.expenditureReport !== undefined) {
      patch['expenditureReport'] = params.expenditureReport.trim();
    }
    if (params.mediaUrls !== undefined) {
      patch['mediaUrlsJson'] = JSON.stringify(params.mediaUrls);
    }

    if (Object.keys(patch).length === 0) {
      return { campaign: current, previousStatus: current.approvalStatus, status: 200 as const };
    }

    const [updated] = await db
      .update(fundraisingCampaigns)
      .set(patch)
      .where(eq(fundraisingCampaigns.id, current.id))
      .returning();

    return { campaign: updated, previousStatus: current.approvalStatus, status: 200 as const };
  } catch (error) {
    console.error('Failed to update campaign:', error);
    throw new Error('Could not update fundraising campaign.', { cause: error });
  }
}

export async function queueCampaignAnnouncement(params: {
  actorUserId: number;
  role: UserRole;
  campaignId: number;
  bodyText: string;
}) {
  if (params.role !== 'admin' && params.role !== 'priest' && params.role !== 'group_leader') {
    return { error: 'Forbidden.', status: 403 as const };
  }
  try {
    const rows = await db
      .select()
      .from(fundraisingCampaigns)
      .where(eq(fundraisingCampaigns.id, params.campaignId))
      .limit(1);
    if (rows.length === 0) {
      return { error: 'Campaign not found.', status: 404 as const };
    }
    const camp = rows[0];
    if (camp.approvalStatus !== 'approved') {
      return {
        error: 'Campaign must be approved by the Priest or Admin before notifying members.',
        status: 400 as const,
      };
    }

    const [queued] = await db
      .insert(scheduledMessages)
      .values({
        createdByUserId: params.actorUserId,
        groupId: null,
        campaignId: camp.id,
        messageType: 'campaign',
        bodyText: params.bodyText.trim(),
        scheduledFor: new Date(),
        status: 'queued',
        sentCount: 0,
      })
      .returning();

    return { message: queued, status: 201 as const };
  } catch (error) {
    console.error('Failed to queue campaign announcement:', error);
    throw new Error('Could not notify members about this campaign.', { cause: error });
  }
}

// --- Events, Approval Workflow, RSVPs & Volunteers ---

export async function listEventsForUser(_userId: number, role: UserRole) {
  if (role !== 'admin' && role !== 'priest' && role !== 'group_leader') {
    return [];
  }
  try {
    const eventRows = await db
      .select({
        id: events.id,
        groupId: events.groupId,
        groupNameEn: sql<string | null>`null`,
        groupNameAm: sql<string | null>`null`,
        createdByUserId: events.createdByUserId,
        creatorName: users.displayName,
        creatorRole: users.role,
        titleEn: events.titleEn,
        titleAm: events.titleAm,
        description: events.description,
        location: events.location,
        startsAt: events.startsAt,
        endsAt: events.endsAt,
        documentUrlsJson: events.documentUrlsJson,
        approvalStatus: events.approvalStatus,
        approvedByUserId: events.approvedByUserId,
        reminderSentAt: events.reminderSentAt,
        createdAt: events.createdAt,
      })
      .from(events)
      .leftJoin(users, eq(events.createdByUserId, users.id))
      .orderBy(desc(events.startsAt));

    if (eventRows.length === 0) return [];

    const eventIds = eventRows.map((e) => e.id);
    const [rsvpRows, socialCountsMap, linkedCampaignRows] = await Promise.all([
      db
        .select({
          eventId: eventRsvps.eventId,
          status: eventRsvps.status,
          volunteerRole: eventRsvps.volunteerRole,
        })
        .from(eventRsvps)
        .where(inArray(eventRsvps.eventId, eventIds)),
      getEventSocialCountsMap(eventIds),
      db
        .select({
          eventId: fundraisingCampaigns.eventId,
          cnt: sql<number>`count(*)::int`,
        })
        .from(fundraisingCampaigns)
        .where(inArray(fundraisingCampaigns.eventId, eventIds))
        .groupBy(fundraisingCampaigns.eventId),
    ]);

    const statsByEvent = new Map<
      number,
      { going: number; maybe: number; declined: number; volunteers: number }
    >();
    for (const r of rsvpRows) {
      const s = statsByEvent.get(r.eventId) ?? { going: 0, maybe: 0, declined: 0, volunteers: 0 };
      if (r.status === 'going') s.going++;
      else if (r.status === 'maybe') s.maybe++;
      else if (r.status === 'declined') s.declined++;
      if (r.volunteerRole.trim()) s.volunteers++;
      statsByEvent.set(r.eventId, s);
    }

    const campaignCountByEvent = new Map<number, number>();
    for (const row of linkedCampaignRows) {
      if (row.eventId !== null) {
        campaignCountByEvent.set(row.eventId, Number(row.cnt));
      }
    }

    return eventRows.map((ev) => {
      const social = socialCountsMap.get(ev.id) ?? { likeCount: 0, commentCount: 0 };
      return {
        ...ev,
        approvalStatus: (ev.approvalStatus === 'pending' || ev.approvalStatus === 'rejected'
          ? ev.approvalStatus
          : 'approved') as 'pending' | 'approved' | 'rejected',
        linkedCampaignCount: campaignCountByEvent.get(ev.id) ?? 0,
        rsvpCounts: statsByEvent.get(ev.id) ?? { going: 0, maybe: 0, declined: 0, volunteers: 0 },
        likeCount: social.likeCount,
        commentCount: social.commentCount,
      };
    });
  } catch (error) {
    console.error('Failed to list events:', error);
    throw new Error('Could not load events.', { cause: error });
  }
}

export async function createEvent(params: {
  actorUserId: number;
  role: UserRole;
  groupId?: number | null;
  titleEn: string;
  titleAm: string;
  description: string;
  location: string;
  startsAt: Date;
  endsAt: Date | null;
  documentUrls: string[];
}) {
  if (params.role !== 'admin' && params.role !== 'priest' && params.role !== 'group_leader') {
    return {
      error: 'Forbidden: Only Administrators, Priests, and Organizers can create events.',
      status: 403 as const,
    };
  }

  try {
    // All newly created events start as 'pending' and require confirmation
    // in the Priest approval workflow before being published to Telegram members.
    const [created] = await db
      .insert(events)
      .values({
        groupId: null,
        createdByUserId: params.actorUserId,
        titleEn: params.titleEn.trim(),
        titleAm: params.titleAm.trim(),
        description: params.description.trim(),
        location: params.location.trim(),
        startsAt: params.startsAt,
        endsAt: params.endsAt,
        documentUrlsJson: JSON.stringify(params.documentUrls),
        approvalStatus: 'pending',
        approvedByUserId: null,
      })
      .returning();

    return { event: created, status: 201 as const };
  } catch (error) {
    console.error('Failed to create event:', error);
    throw new Error('Could not create event.', { cause: error });
  }
}

export async function updateEventApproval(params: {
  actorUserId: number;
  role: UserRole;
  eventId: number;
  approvalStatus: 'approved' | 'rejected';
}) {
  if (params.role !== 'admin' && params.role !== 'priest') {
    return {
      error: 'Forbidden: Only Administrators or the Priest can approve or reject events.',
      status: 403 as const,
    };
  }
  try {
    const existing = await db
      .select()
      .from(events)
      .where(eq(events.id, params.eventId))
      .limit(1);
    if (existing.length === 0) {
      return { error: 'Event not found.', status: 404 as const };
    }
    const previousStatus = existing[0].approvalStatus;

    const [updated] = await db
      .update(events)
      .set({
        approvalStatus: params.approvalStatus,
        approvedByUserId: params.actorUserId,
      })
      .where(eq(events.id, params.eventId))
      .returning();

    return { event: updated, previousStatus, status: 200 as const };
  } catch (error) {
    console.error('Failed to update event approval:', error);
    throw new Error('Could not update event approval status.', { cause: error });
  }
}

export async function listPendingApprovalsForReviewer(role: UserRole) {
  if (role !== 'admin' && role !== 'priest') {
    return { events: [], campaigns: [], totalCount: 0 };
  }

  const [pendingEvents, pendingCampaigns] = await Promise.all([
    db
      .select({
        id: events.id,
        titleEn: events.titleEn,
        titleAm: events.titleAm,
        description: events.description,
        location: events.location,
        startsAt: events.startsAt,
        endsAt: events.endsAt,
        createdAt: events.createdAt,
        creatorName: users.displayName,
        creatorRole: users.role,
      })
      .from(events)
      .leftJoin(users, eq(events.createdByUserId, users.id))
      .where(eq(events.approvalStatus, 'pending'))
      .orderBy(desc(events.createdAt)),
    db
      .select({
        id: fundraisingCampaigns.id,
        titleEn: fundraisingCampaigns.titleEn,
        titleAm: fundraisingCampaigns.titleAm,
        description: fundraisingCampaigns.description,
        beneficiary: fundraisingCampaigns.beneficiary,
        targetAmountEtb: fundraisingCampaigns.targetAmountEtb,
        startDate: fundraisingCampaigns.startDate,
        endDate: fundraisingCampaigns.endDate,
        paymentInstructions: fundraisingCampaigns.paymentInstructions,
        createdAt: fundraisingCampaigns.createdAt,
        creatorName: users.displayName,
        creatorRole: users.role,
      })
      .from(fundraisingCampaigns)
      .leftJoin(users, eq(fundraisingCampaigns.responsibleLeaderId, users.id))
      .where(eq(fundraisingCampaigns.approvalStatus, 'pending'))
      .orderBy(desc(fundraisingCampaigns.createdAt)),
  ]);

  return {
    events: pendingEvents.map((e) => ({
      ...e,
      creatorName: e.creatorName ?? 'Organizer',
      creatorRole: e.creatorRole ?? 'group_leader',
    })),
    campaigns: pendingCampaigns.map((c) => ({
      ...c,
      creatorName: c.creatorName ?? 'Organizer',
      creatorRole: c.creatorRole ?? 'group_leader',
    })),
    totalCount: pendingEvents.length + pendingCampaigns.length,
  };
}

export async function listPriestApprovalTelegramChatIds(): Promise<string[]> {
  const [priestProfiles, priestUsers] = await Promise.all([
    db
      .select({ telegramChatId: priests.telegramChatId })
      .from(priests)
      .innerJoin(users, eq(priests.userId, users.id))
      .where(
        and(
          eq(priests.isActive, true),
          eq(users.isActive, true),
          eq(users.role, 'priest'),
          isNotNull(priests.telegramChatId),
        ),
      ),
    db
      .select({ telegramChatId: users.telegramChatId })
      .from(users)
      .where(
        and(
          eq(users.isActive, true),
          eq(users.role, 'priest'),
          isNotNull(users.telegramChatId),
        ),
      ),
  ]);

  const chatIds = new Set<string>();
  for (const r of priestProfiles) {
    if (r.telegramChatId) chatIds.add(r.telegramChatId);
  }
  for (const r of priestUsers) {
    if (r.telegramChatId) chatIds.add(r.telegramChatId);
  }

  // Fallback to linked active Admin accounts if no Priest has linked Telegram yet
  if (chatIds.size === 0) {
    const adminUsers = await db
      .select({ telegramChatId: users.telegramChatId })
      .from(users)
      .where(
        and(
          eq(users.isActive, true),
          eq(users.role, 'admin'),
          isNotNull(users.telegramChatId),
        ),
      );
    for (const a of adminUsers) {
      if (a.telegramChatId) chatIds.add(a.telegramChatId);
    }
  }

  return Array.from(chatIds);
}

export async function findApproverUserByTelegramChatId(chatId: string): Promise<{
  id: number;
  role: 'admin' | 'priest';
  displayName: string;
} | null> {
  const userRows = await db
    .select({
      id: users.id,
      role: users.role,
      displayName: users.displayName,
    })
    .from(users)
    .where(
      and(
        eq(users.telegramChatId, chatId),
        eq(users.isActive, true),
        inArray(users.role, ['priest', 'admin']),
      ),
    )
    .limit(1);

  if (userRows.length > 0) {
    return {
      id: userRows[0].id,
      role: userRows[0].role as 'admin' | 'priest',
      displayName: userRows[0].displayName,
    };
  }

  const priestRows = await db
    .select({
      id: users.id,
      role: users.role,
      displayName: users.displayName,
    })
    .from(priests)
    .innerJoin(users, eq(priests.userId, users.id))
    .where(
      and(
        eq(priests.telegramChatId, chatId),
        eq(priests.isActive, true),
        eq(users.isActive, true),
        inArray(users.role, ['priest', 'admin']),
      ),
    )
    .limit(1);

  if (priestRows.length > 0) {
    return {
      id: priestRows[0].id,
      role: priestRows[0].role as 'admin' | 'priest',
      displayName: priestRows[0].displayName,
    };
  }

  return null;
}

export async function getEventRosterForUser(params: {
  actorUserId: number;
  role: UserRole;
  eventId: number;
}) {
  if (params.role !== 'admin' && params.role !== 'priest' && params.role !== 'group_leader') {
    return { error: 'Forbidden.', status: 403 as const };
  }
  try {
    const evRows = await db.select().from(events).where(eq(events.id, params.eventId)).limit(1);
    if (evRows.length === 0) {
      return { error: 'Event not found.', status: 404 as const };
    }
    const ev = evRows[0];

    // Community member list (NEVER includes consultation fields!)
    const invitedMembers = await db
      .select({
        id: members.id,
        fullName: members.fullName,
        fullNameAm: members.fullNameAm,
        phone: members.phone,
        groupId: members.groupId,
      })
      .from(members)
      .where(eq(members.isActive, true))
      .orderBy(asc(members.fullName));

    const rsvps = await db
      .select()
      .from(eventRsvps)
      .where(eq(eventRsvps.eventId, ev.id));

    const rsvpMap = new Map(rsvps.map((r) => [r.memberId, r]));

    const roster = invitedMembers.map((m) => {
      const r = rsvpMap.get(m.id);
      return {
        memberId: m.id,
        fullName: m.fullName,
        fullNameAm: m.fullNameAm,
        phone: m.phone,
        rsvpStatus: (r?.status ?? 'none') as 'going' | 'maybe' | 'declined' | 'none',
        volunteerRole: r?.volunteerRole ?? '',
      };
    });

    return { event: ev, roster, status: 200 as const };
  } catch (error) {
    console.error('Failed to load event roster:', error);
    throw new Error('Could not load event roster.', { cause: error });
  }
}

export async function upsertEventRsvp(params: {
  actorUserId: number;
  role: UserRole;
  eventId: number;
  memberId: number;
  rsvpStatus: 'going' | 'maybe' | 'declined';
  volunteerRole: string;
}) {
  if (params.role !== 'admin' && params.role !== 'priest' && params.role !== 'group_leader') {
    return {
      error: 'Forbidden: Only Administrators, Priests, and Organizers can edit RSVPs.',
      status: 403 as const,
    };
  }
  try {
    const evRows = await db.select().from(events).where(eq(events.id, params.eventId)).limit(1);
    if (evRows.length === 0) {
      return { error: 'Event not found.', status: 404 as const };
    }
    const ev = evRows[0];

    const memberRows = await db
      .select({ id: members.id })
      .from(members)
      .where(eq(members.id, params.memberId))
      .limit(1);
    if (memberRows.length === 0) {
      return { error: 'Member not found.', status: 404 as const };
    }

    const [row] = await db
      .insert(eventRsvps)
      .values({
        eventId: ev.id,
        memberId: params.memberId,
        status: params.rsvpStatus,
        volunteerRole: params.volunteerRole.trim(),
        respondedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: [eventRsvps.eventId, eventRsvps.memberId],
        set: {
          status: params.rsvpStatus,
          volunteerRole: params.volunteerRole.trim(),
          respondedAt: new Date(),
        },
      })
      .returning();

    return { rsvp: row, status: 200 as const };
  } catch (error) {
    console.error('Failed to upsert event RSVP:', error);
    throw new Error('Could not save RSVP.', { cause: error });
  }
}

export async function queueEventReminder(params: {
  actorUserId: number;
  role: UserRole;
  eventId: number;
  bodyText: string;
}) {
  if (params.role !== 'admin' && params.role !== 'priest' && params.role !== 'group_leader') {
    return {
      error: 'Forbidden: Only Administrators, Priests, and Organizers can publish event updates.',
      status: 403 as const,
    };
  }
  try {
    const evRows = await db.select().from(events).where(eq(events.id, params.eventId)).limit(1);
    if (evRows.length === 0) {
      return { error: 'Event not found.', status: 404 as const };
    }
    const ev = evRows[0];

    if (ev.approvalStatus !== 'approved') {
      return {
        error: 'This event must be approved by the Priest or Admin before sending Telegram updates to members.',
        status: 400 as const,
      };
    }

    const [queued] = await db
      .insert(scheduledMessages)
      .values({
        createdByUserId: params.actorUserId,
        groupId: null,
        eventId: ev.id,
        messageType: 'event',
        bodyText: params.bodyText.trim(),
        scheduledFor: new Date(),
        status: 'queued',
        sentCount: 0,
      })
      .returning();

    await db
      .update(events)
      .set({ reminderSentAt: new Date() })
      .where(eq(events.id, ev.id));

    return { message: queued, status: 201 as const };
  } catch (error) {
    console.error('Failed to queue event reminder:', error);
    throw new Error('Could not queue event reminder.', { cause: error });
  }
}

export async function deleteEventByAdmin(
  eventId: number,
): Promise<{ deleted: true; eventId: number } | { deleted: false; status: number; error: string }> {
  try {
    return await db.transaction(async (tx) => {
      // Remove any queued unsent Telegram notifications linked to this event
      await tx
        .delete(scheduledMessages)
        .where(and(eq(scheduledMessages.eventId, eventId), eq(scheduledMessages.status, 'queued')));

      const deleted = await tx
        .delete(events)
        .where(eq(events.id, eventId))
        .returning({ id: events.id });

      if (deleted.length === 0) {
        return { deleted: false as const, status: 404, error: 'Event not found.' };
      }

      return { deleted: true as const, eventId: deleted[0].id };
    });
  } catch (error) {
    console.error('Failed to delete event:', error);
    throw new Error('Could not delete event.', { cause: error });
  }
}

export async function deleteCampaignByAdmin(
  campaignId: number,
): Promise<{ deleted: true; campaignId: number } | { deleted: false; status: number; error: string }> {
  try {
    return await db.transaction(async (tx) => {
      // Remove any queued unsent Telegram announcements linked to this campaign
      await tx
        .delete(scheduledMessages)
        .where(
          and(
            eq(scheduledMessages.campaignId, campaignId),
            eq(scheduledMessages.status, 'queued'),
          ),
        );

      const deleted = await tx
        .delete(fundraisingCampaigns)
        .where(eq(fundraisingCampaigns.id, campaignId))
        .returning({ id: fundraisingCampaigns.id });

      if (deleted.length === 0) {
        return { deleted: false as const, status: 404, error: 'Fundraising campaign not found.' };
      }

      return { deleted: true as const, campaignId: deleted[0].id };
    });
  } catch (error) {
    console.error('Failed to delete fundraising campaign:', error);
    throw new Error('Could not delete fundraising campaign.', { cause: error });
  }
}
