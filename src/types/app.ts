import type { AppLanguage, CalendarType } from '../lib/ethiopian-calendar.ts';
import type {
  ConsultationConfirmation,
  ConsultationMode,
  ConsultationOutcome,
} from '../lib/scheduler.ts';

export type UserRole = 'admin' | 'priest' | 'group_leader' | 'pending';

export interface AppUser {
  id: number;
  uid: string;
  email: string;
  phone: string | null;
  hasTelegram: boolean;
  displayName: string;
  christianName: string;
  role: UserRole;
  preferredLanguage: AppLanguage;
  preferredCalendar: CalendarType;
  isActive: boolean;
}

export interface ParishSettings {
  id: number;
  parishNameEn: string;
  parishNameAm: string;
  defaultLanguage: AppLanguage;
  defaultCalendar: CalendarType;
  timezone: string;
  currency: string;
  maxDailyCalls: number;
  suggestedMonthlyEtb?: number;
  autoScheduleEnabled?: boolean;
  autoScheduleHorizonDays?: number;
  autoScheduleNotifyMembers?: boolean;
  autoScheduleLastRunAt?: string | null;
  autoScheduleLastScheduledCount?: number;
}

export interface CommunityGroup {
  id: number;
  nameEn: string;
  nameAm: string;
  description: string;
  suggestedMonthlyEtb: number;
  isActive: boolean;
}

export interface AdminUserRow extends AppUser {
  assignedGroupIds: number[];
}

export interface MeResponse {
  user: AppUser;
  parish: ParishSettings;
  groups: CommunityGroup[];
}

export interface MemberRow {
  id: number;
  priestId: number;
  groupId: number | null;
  groupNameEn: string | null;
  groupNameAm: string | null;
  fullName: string;
  fullNameAm: string;
  christianName: string;
  phone: string;
  telegramChatId: string | null;
  telegramUsername: string | null;
  consultationFrequencyDays: number;
  isUrgent: boolean;
  isCommunicant: boolean;
  lastConsultationAt: string | null;
  nextConsultationDueAt: string | null;
  lastFollowUpNote?: string | null;
  lastFollowUpNoteAt?: string | null;
  contributionOptOut: boolean;
  isActive: boolean;
}

export interface MemberCallNoteItem {
  id: number;
  scheduledStart: string;
  outcome: ConsultationOutcome;
  followUpNote: string;
  updatedAt: string;
}

export interface AvailabilityRuleRow {
  id: number;
  priestId: number;
  dayOfWeek: number;
  startTimeEat: string;
  endTimeEat: string;
  sessionLengthMinutes: number;
  dailyLimit: number;
  isActive: boolean;
}

export interface ConsultationItem {
  id: number;
  memberId: number;
  memberName: string;
  memberNameAm: string;
  memberChristianName?: string;
  phone: string;
  isUrgent: boolean;
  isCommunicant: boolean;
  lastConsultationAt: string | null;
  scheduledStart: string;
  scheduledEnd: string;
  mode: ConsultationMode;
  confirmationStatus: ConsultationConfirmation;
  outcome: ConsultationOutcome;
  scheduledByPriest?: boolean;
  followUpNote?: string | null;
  previousNote?: string | null;
  previousNoteAt?: string | null;
}

export interface DashboardPriorityMember {
  id: number;
  fullName: string;
  fullNameAm: string;
  christianName?: string;
  phone: string;
  isUrgent: boolean;
  isCommunicant: boolean;
  consultationFrequencyDays: number;
  lastConsultationAt: string | null;
  nextConsultationDueAt: string | null;
  lastFollowUpNote?: string | null;
  lastFollowUpNoteAt?: string | null;
}

export interface PriestDashboardData {
  summary: {
    todayCount: number;
    confirmedTodayCount: number;
    completedTodayCount: number;
    urgentCount: number;
    totalMembers: number;
  };
  todayConsultations: ConsultationItem[];
  upcomingConsultations: ConsultationItem[];
  urgentMembers: DashboardPriorityMember[];
}

// Phase 3: Contributions, Fundraising & Events
export interface ContributionRow {
  id: number;
  memberId: number;
  groupId: number | null;
  periodYear: number;
  periodMonth: number;
  amountEtb: number;
  paymentDate: string;
  paymentMethod: 'telebirr' | 'bank' | 'cash';
  transactionReference: string;
  receiptImageUrl: string | null;
  status: 'pending' | 'verified' | 'rejected';
  verifiedAt: string | null;
  createdAt: string;
  memberName: string;
  memberNameAm: string;
  memberPhone: string;
}

export interface ContributionMemberStatus {
  id: number;
  fullName: string;
  fullNameAm: string;
  phone: string;
  contributionOptOut: boolean;
  hasTelegram: boolean;
  paymentState: 'opted_out' | 'verified' | 'pending_verification' | 'unpaid';
  contribution: ContributionRow | null;
}

export interface ContributionAuditRow {
  id: number;
  contributionId: number;
  action: string;
  previousStatus: string | null;
  newStatus: string;
  amountEtb: number;
  details: string;
  createdAt: string;
  actorName: string | null;
  actorEmail: string | null;
  memberName: string;
}

export interface ContributionsWorkspaceData {
  group: CommunityGroup | null;
  suggestedMonthlyEtb: number;
  summary: {
    totalMembers: number;
    paidCount: number;
    pendingVerificationCount: number;
    unpaidCount: number;
    optedOutCount: number;
    totalVerifiedMonthEtb: number;
    totalPendingMonthEtb: number;
    totalVerifiedYearEtb: number;
  };
  memberStatuses: ContributionMemberStatus[];
  contributions: ContributionRow[];
  annualByMonth: Array<{
    month: number;
    verifiedEtb: number;
    pendingEtb: number;
    verifiedCount: number;
    pendingCount: number;
  }>;
  auditLogs: ContributionAuditRow[];
}

export interface FundraisingCampaignRow {
  id: number;
  groupId: number | null;
  groupNameEn: string | null;
  groupNameAm: string | null;
  eventId: number | null;
  eventTitleEn: string | null;
  eventTitleAm: string | null;
  responsibleLeaderId: number;
  leaderName: string;
  leaderEmail: string;
  titleEn: string;
  titleAm: string;
  description: string;
  beneficiary: string;
  targetAmountEtb: number;
  collectedAmountEtb: number;
  startDate: string;
  endDate: string;
  paymentInstructions: string;
  approvalStatus: 'pending' | 'approved' | 'closed';
  mediaUrlsJson: string;
  expenditureReport: string;
  createdAt: string;
}

export interface EventRow {
  id: number;
  groupId: number | null;
  groupNameEn: string | null;
  groupNameAm: string | null;
  createdByUserId: number;
  creatorName?: string | null;
  creatorRole?: string | null;
  approvalStatus: 'pending' | 'approved' | 'rejected';
  approvedByUserId?: number | null;
  linkedCampaignCount?: number;
  titleEn: string;
  titleAm: string;
  description: string;
  location: string;
  startsAt: string;
  endsAt: string | null;
  documentUrlsJson: string;
  reminderSentAt: string | null;
  rsvpCounts: {
    going: number;
    maybe: number;
    declined: number;
    volunteers: number;
  };
  likeCount: number;
  commentCount: number;
}

export interface EventRosterRow {
  memberId: number;
  fullName: string;
  fullNameAm: string;
  phone: string;
  rsvpStatus: 'going' | 'maybe' | 'declined' | 'none';
  volunteerRole: string;
}

// Phase 4: Messaging Hub, Telegram Bot & Priest Morning Briefing
export interface TelegramBotStatusInfo {
  configured: boolean;
  tokenPresent: boolean;
  botUsername: string | null;
  pollingActive: boolean;
}

export interface MessagingRecipientRow {
  id: number;
  fullName: string;
  fullNameAm: string;
  phone: string;
  groupId: number | null;
  groupNameEn: string | null;
  groupNameAm: string | null;
  hasTelegram: boolean;
  contributionOptOut: boolean;
}

export interface ScheduledMessageRow {
  id: number;
  createdByUserId: number;
  creatorName: string | null;
  groupId: number | null;
  groupNameEn: string | null;
  groupNameAm: string | null;
  targetMemberId: number | null;
  targetMemberName: string | null;
  targetUserId?: number | null;
  targetUserName?: string | null;
  targetUserRole?: string | null;
  campaignId: number | null;
  campaignTitleEn: string | null;
  eventId: number | null;
  eventTitleEn: string | null;
  messageType: 'announcement' | 'private' | 'campaign' | 'event' | 'contribution_reminder';
  bodyText: string;
  scheduledFor: string;
  status: 'queued' | 'sent' | 'failed' | 'cancelled';
  sentCount: number;
  sentAt: string | null;
  createdAt: string;
}

export interface MessageDirectoryPersonRow {
  key: string; // 'member:12' | 'user:3'
  kind: 'member' | 'user';
  id: number;
  role: 'member' | 'group_leader' | 'priest' | 'admin';
  category: 'member' | 'organizer' | 'priest';
  name: string;
  nameAm: string;
  phone: string;
  hasTelegram: boolean;
  telegramUsername: string | null;
}

export interface CommunityPublicMessageRow {
  id: number;
  visibility: 'public';
  senderKind: 'member' | 'user';
  senderMemberId: number | null;
  senderUserId: number | null;
  senderName: string;
  senderRole: 'member' | 'group_leader' | 'priest' | 'admin';
  body: string;
  deliveredCount: number;
  createdAt: string;
}

export interface PrivateCommunityThreadRow {
  threadKey: string; // 'pm:member:12' | 'pm:user:3'
  peerKind: 'member' | 'user';
  peerId: number;
  peerName: string;
  peerNameAm: string;
  peerRole: 'member' | 'group_leader' | 'priest' | 'admin';
  peerPhone: string;
  hasTelegram: boolean;
  lastMessageBody: string;
  lastMessageFromSelf: boolean;
  lastMessageAt: string;
  unreadCount: number;
  messageCount: number;
}

export interface PrivateCommunityMessageItem {
  id: number;
  senderKind: 'member' | 'user';
  senderName: string;
  senderRole: string;
  isFromSelf: boolean;
  body: string;
  deliveredViaTelegram: boolean;
  createdAt: string;
}

export interface PriestBriefingData {
  telegramChatId: string | null;
  morningBriefingHourEat: number;
  previewText: string;
}

export interface PrayerReminderRow {
  id: number;
  prayerKey: string;
  sortOrder: number;
  nameEn: string;
  nameAm: string;
  ethiopianTimeLabel: string;
  eatHour: number;
  eatMinute: number;
  messageEn: string;
  messageAm: string;
  isEnabled: boolean;
  lastSentEatDate: string | null;
  lastSentCount: number;
}

// Event Social Engagement (Telegram Likes & Comments)
export interface EventEngagementData {
  likeCount: number;
  likes: Array<{
    memberId: number;
    memberName: string;
    memberNameAm: string;
    createdAt: string;
  }>;
  comments: Array<{
    id: number;
    memberId: number;
    memberName: string;
    memberNameAm: string;
    body: string;
    createdAt: string;
  }>;
}

// Private 1-to-1 Member Direct Messages (Telegram <-> Priest or Group Leader)
export type DirectMessageChannel = 'priest' | 'group_leader';

export interface DirectMessageThreadRow {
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
  lastMessageAt: string;
  unreadCount: number;
  messageCount: number;
}

export interface DirectMessageItem {
  id: number;
  memberId: number;
  channel: DirectMessageChannel;
  senderType: 'member' | 'staff';
  senderUserId: number | null;
  senderName: string | null;
  senderRole: string | null;
  body: string;
  deliveredViaTelegram: boolean;
  createdAt: string;
}

// Admin System Health & Telegram Delivery Monitor
export interface AdminSystemHealthData {
  databaseOk: boolean;
  serverUptimeSeconds: number;
  checkedAt: string;
  botStatus: TelegramBotStatusInfo;
  usersByRole: {
    admin: number;
    priest: number;
    group_leader: number;
    pending: number;
  };
  members: {
    totalActive: number;
    telegramLinked: number;
  };
  totals: {
    groups: number;
    events: number;
    unreadPrivateMessages: number;
  };
  messaging: {
    queued: number;
    dueNow: number;
    sent: number;
    failed: number;
    cancelled: number;
    totalDeliveries: number;
  };
  recentMessages: Array<{
    id: number;
    messageType: string;
    status: string;
    sentCount: number;
    scheduledFor: string;
    sentAt: string | null;
    bodyText: string;
    creatorName: string | null;
    groupNameEn: string | null;
  }>;
  prayers: Array<{
    id: number;
    nameEn: string;
    nameAm: string;
    messageAm: string;
    eatHour: number;
    eatMinute: number;
    isEnabled: boolean;
    lastSentEatDate: string | null;
    lastSentCount: number;
  }>;
}

export interface StaffAlertItem {
  id: number;
  alertType: string;
  memberId: number | null;
  titleEn: string;
  titleAm: string;
  bodyEn: string;
  bodyAm: string;
  telegramSentCount: number;
  createdAt: string;
  isRead: boolean;
}

export interface StaffAlertsResponse {
  alerts: StaffAlertItem[];
  unreadCount: number;
}

