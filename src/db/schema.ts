import { relations } from 'drizzle-orm';
import {
  boolean,
  integer,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

// Parish-wide defaults (Ethiopian calendar, Amharic/English, UTC+3, ETB)
export const parishSettings = pgTable('parish_settings', {
  id: serial('id').primaryKey(),
  parishNameEn: text('parish_name_en').notNull().default('Megabe Aelaf'),
  parishNameAm: text('parish_name_am').notNull().default('መጋቤ አእላፍ'),
  defaultLanguage: text('default_language').notNull().default('en'), // 'am' | 'en'
  defaultCalendar: text('default_calendar').notNull().default('ethiopian'), // 'ethiopian' | 'gregorian'
  timezone: text('timezone').notNull().default('Africa/Addis_Ababa'),
  currency: text('currency').notNull().default('ETB'),
  maxDailyCalls: integer('max_daily_calls').notNull().default(8),
  suggestedMonthlyEtb: integer('suggested_monthly_etb').notNull().default(200),
  autoScheduleEnabled: boolean('auto_schedule_enabled').notNull().default(true),
  autoScheduleHorizonDays: integer('auto_schedule_horizon_days').notNull().default(14),
  autoScheduleNotifyMembers: boolean('auto_schedule_notify_members').notNull().default(true),
  autoScheduleLastRunAt: timestamp('auto_schedule_last_run_at', { withTimezone: true }),
  autoScheduleLastScheduledCount: integer('auto_schedule_last_scheduled_count').notNull().default(0),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

// Authenticated web app staff users (Admin, Megabe Aelaf/Priest, Group Leaders; members use Telegram exclusively)
export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  uid: text('uid').notNull().unique(), // Firebase Auth UID or 'phone:<id>' for phone-only staff accounts
  email: text('email').unique(), // Nullable so staff can log in with mobile phone + Telegram OTP without Gmail
  phone: text('phone'), // Canonical phone (e.g. +2519XXXXXXXX) for mobile phone login (uniqueness enforced on write)
  telegramChatId: text('telegram_chat_id'), // Linked Telegram chat for OTP delivery
  displayName: text('display_name').notNull().default(''),
  christianName: text('christian_name').notNull().default(''),
  role: text('role').notNull().default('pending'), // 'admin' | 'priest' | 'group_leader' | 'pending'
  preferredLanguage: text('preferred_language').notNull().default('en'), // 'am' | 'en'
  preferredCalendar: text('preferred_calendar').notNull().default('ethiopian'), // 'ethiopian' | 'gregorian'
  isActive: boolean('is_active').notNull().default(true),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

// Short-lived salted SHA-256 hashed 6-digit Telegram OTP codes for staff phone login
export const phoneLoginCodes = pgTable('phone_login_codes', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  phone: text('phone').notNull(),
  codeSalt: text('code_salt').notNull(),
  codeHash: text('code_hash').notNull(),
  attempts: integer('attempts').notNull().default(0),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  consumedAt: timestamp('consumed_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

// Server-verified opaque session tokens (SHA-256 hashed) for phone-authenticated staff
export const staffSessions = pgTable('staff_sessions', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  tokenHash: text('token_hash').notNull().unique(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  revokedAt: timestamp('revoked_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

// Long-lived trusted-device tokens (SHA-256 hashed) so staff only enter the 6-digit Telegram OTP once per device
export const trustedDevices = pgTable('trusted_devices', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  tokenHash: text('token_hash').notNull().unique(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  lastUsedAt: timestamp('last_used_at', { withTimezone: true }).defaultNow().notNull(),
  revokedAt: timestamp('revoked_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

// Multi-priest ready profile table
export const priests = pgTable('priests', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull()
    .unique(),
  titleEn: text('title_en').notNull().default('Father'),
  titleAm: text('title_am').notNull().default('አባ'),
  phone: text('phone').notNull().default(''),
  telegramChatId: text('telegram_chat_id'),
  morningBriefingHourEat: integer('morning_briefing_hour_eat').notNull().default(6),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

// Community groups (managed by assigned Group Leaders)
export const groups = pgTable('groups', {
  id: serial('id').primaryKey(),
  nameEn: text('name_en').notNull(),
  nameAm: text('name_am').notNull().default(''),
  description: text('description').notNull().default(''),
  suggestedMonthlyEtb: integer('suggested_monthly_etb').notNull().default(200),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

// Strict group-to-leader mapping (enforces leader isolation at the DB layer)
export const groupLeaders = pgTable(
  'group_leaders',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    groupId: integer('group_id')
      .references(() => groups.id, { onDelete: 'cascade' })
      .notNull(),
    assignedAt: timestamp('assigned_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [uniqueIndex('group_leaders_user_group_idx').on(table.userId, table.groupId)],
);

// Parish members / worshippers (optionally linked to an authenticated web account with role='member')
export const members = pgTable('members', {
  id: serial('id').primaryKey(),
  userId: integer('user_id').references(() => users.id, { onDelete: 'set null' }),
  priestId: integer('priest_id')
    .references(() => priests.id, { onDelete: 'restrict' })
    .notNull(),
  groupId: integer('group_id').references(() => groups.id, { onDelete: 'set null' }),
  fullName: text('full_name').notNull(),
  fullNameAm: text('full_name_am').notNull().default(''),
  christianName: text('christian_name').notNull().default(''),
  phone: text('phone').notNull(),
  telegramChatId: text('telegram_chat_id').unique(),
  telegramUsername: text('telegram_username'),
  consultationFrequencyDays: integer('consultation_frequency_days').notNull().default(30),
  isUrgent: boolean('is_urgent').notNull().default(false),
  isCommunicant: boolean('is_communicant').notNull().default(false),
  lastConsultationAt: timestamp('last_consultation_at', { withTimezone: true }),
  nextConsultationDueAt: timestamp('next_consultation_due_at', { withTimezone: true }),
  contributionOptOut: boolean('contribution_opt_out').notNull().default(false),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

// Priest-only weekly availability configuration (UTC+3 / EAT)
export const availabilityRules = pgTable('availability_rules', {
  id: serial('id').primaryKey(),
  priestId: integer('priest_id')
    .references(() => priests.id, { onDelete: 'cascade' })
    .notNull(),
  dayOfWeek: integer('day_of_week').notNull(), // 0 (Sun) - 6 (Sat)
  startTimeEat: text('start_time_eat').notNull().default('09:00'),
  endTimeEat: text('end_time_eat').notNull().default('17:00'),
  sessionLengthMinutes: integer('session_length_minutes').notNull().default(30),
  dailyLimit: integer('daily_limit').notNull().default(8),
  isActive: boolean('is_active').notNull().default(true),
});

// Megabe Aelaf-only consultation schedule & confidential short follow-up notes
// PRIVACY: Strictly accessible only to Megabe Aelaf (never exposed to Group Leaders or Telegram).
export const consultations = pgTable('consultations', {
  id: serial('id').primaryKey(),
  priestId: integer('priest_id')
    .references(() => priests.id, { onDelete: 'cascade' })
    .notNull(),
  memberId: integer('member_id')
    .references(() => members.id, { onDelete: 'cascade' })
    .notNull(),
  scheduledStart: timestamp('scheduled_start', { withTimezone: true }).notNull(),
  scheduledEnd: timestamp('scheduled_end', { withTimezone: true }).notNull(),
  mode: text('mode').notNull().default('phone'), // 'phone'
  confirmationStatus: text('confirmation_status').notNull().default('pending'), // 'pending' | 'confirmed' | 'declined' | 'reschedule_requested'
  outcome: text('outcome').notNull().default('scheduled'), // 'scheduled' | 'completed' | 'no_answer' | 'rescheduled' | 'follow_up_required'
  scheduledByPriest: boolean('scheduled_by_priest').notNull().default(false),
  followUpNote: text('follow_up_note'),
  reminderSentAt: timestamp('reminder_sent_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

// Monthly voluntary contributions (strictly decoupled from consultations)
export const contributions = pgTable('contributions', {
  id: serial('id').primaryKey(),
  memberId: integer('member_id')
    .references(() => members.id, { onDelete: 'cascade' })
    .notNull(),
  groupId: integer('group_id').references(() => groups.id, { onDelete: 'set null' }),
  periodYear: integer('period_year').notNull(), // Ethiopian year (e.g., 2019)
  periodMonth: integer('period_month').notNull(), // 1-13
  amountEtb: integer('amount_etb').notNull(),
  paymentDate: timestamp('payment_date', { withTimezone: true }).defaultNow().notNull(),
  paymentMethod: text('payment_method').notNull().default('telebirr'), // 'telebirr' | 'bank' | 'cash'
  transactionReference: text('transaction_reference').notNull().default(''),
  receiptImageUrl: text('receipt_image_url'),
  status: text('status').notNull().default('pending'), // 'pending' | 'verified' | 'rejected'
  verifiedByUserId: integer('verified_by_user_id').references(() => users.id, { onDelete: 'set null' }),
  verifiedAt: timestamp('verified_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

// Immutable financial audit trail
export const contributionAuditLogs = pgTable('contribution_audit_logs', {
  id: serial('id').primaryKey(),
  contributionId: integer('contribution_id')
    .references(() => contributions.id, { onDelete: 'cascade' })
    .notNull(),
  actorUserId: integer('actor_user_id')
    .references(() => users.id, { onDelete: 'set null' }),
  action: text('action').notNull(), // 'created' | 'verified' | 'rejected' | 'updated'
  previousStatus: text('previous_status'),
  newStatus: text('new_status').notNull(),
  amountEtb: integer('amount_etb').notNull(),
  details: text('details').notNull().default(''),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

// Fundraising campaigns
export const fundraisingCampaigns = pgTable('fundraising_campaigns', {
  id: serial('id').primaryKey(),
  groupId: integer('group_id').references(() => groups.id, { onDelete: 'set null' }),
  eventId: integer('event_id').references(() => events.id, { onDelete: 'set null' }),
  responsibleLeaderId: integer('responsible_leader_id')
    .references(() => users.id, { onDelete: 'restrict' })
    .notNull(),
  titleEn: text('title_en').notNull(),
  titleAm: text('title_am').notNull().default(''),
  description: text('description').notNull().default(''),
  beneficiary: text('beneficiary').notNull(),
  targetAmountEtb: integer('target_amount_etb').notNull(),
  collectedAmountEtb: integer('collected_amount_etb').notNull().default(0),
  startDate: timestamp('start_date', { withTimezone: true }).notNull(),
  endDate: timestamp('end_date', { withTimezone: true }).notNull(),
  paymentInstructions: text('payment_instructions').notNull().default(''),
  approvalStatus: text('approval_status').notNull().default('pending'), // 'pending' | 'approved' | 'closed'
  approvedByUserId: integer('approved_by_user_id').references(() => users.id, { onDelete: 'set null' }),
  mediaUrlsJson: text('media_urls_json').notNull().default('[]'),
  expenditureReport: text('expenditure_report').notNull().default(''),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

// Community events
export const events = pgTable('events', {
  id: serial('id').primaryKey(),
  groupId: integer('group_id').references(() => groups.id, { onDelete: 'set null' }), // null = all parish
  createdByUserId: integer('created_by_user_id')
    .references(() => users.id, { onDelete: 'restrict' })
    .notNull(),
  titleEn: text('title_en').notNull(),
  titleAm: text('title_am').notNull().default(''),
  description: text('description').notNull().default(''),
  location: text('location').notNull().default(''),
  startsAt: timestamp('starts_at', { withTimezone: true }).notNull(),
  endsAt: timestamp('ends_at', { withTimezone: true }),
  documentUrlsJson: text('document_urls_json').notNull().default('[]'),
  approvalStatus: text('approval_status').notNull().default('approved'), // 'pending' | 'approved' | 'rejected'
  approvedByUserId: integer('approved_by_user_id').references(() => users.id, { onDelete: 'set null' }),
  reminderSentAt: timestamp('reminder_sent_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

// Event RSVPs and volunteer assignments
export const eventRsvps = pgTable(
  'event_rsvps',
  {
    id: serial('id').primaryKey(),
    eventId: integer('event_id')
      .references(() => events.id, { onDelete: 'cascade' })
      .notNull(),
    memberId: integer('member_id')
      .references(() => members.id, { onDelete: 'cascade' })
      .notNull(),
    status: text('status').notNull().default('going'), // 'going' | 'maybe' | 'declined'
    volunteerRole: text('volunteer_role').notNull().default(''),
    respondedAt: timestamp('responded_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [uniqueIndex('event_rsvps_event_member_idx').on(table.eventId, table.memberId)],
);

// Social-media style Event Likes from congregation members via Telegram
export const eventLikes = pgTable(
  'event_likes',
  {
    id: serial('id').primaryKey(),
    eventId: integer('event_id')
      .references(() => events.id, { onDelete: 'cascade' })
      .notNull(),
    memberId: integer('member_id')
      .references(() => members.id, { onDelete: 'cascade' })
      .notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [uniqueIndex('event_likes_event_member_idx').on(table.eventId, table.memberId)],
);

// Social-media style Event Comments from congregation members via Telegram
export const eventComments = pgTable('event_comments', {
  id: serial('id').primaryKey(),
  eventId: integer('event_id')
    .references(() => events.id, { onDelete: 'cascade' })
    .notNull(),
  memberId: integer('member_id')
    .references(() => members.id, { onDelete: 'cascade' })
    .notNull(),
  body: text('body').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

// Private 1-to-1 Member Messages (via Telegram) with either Megabe Aelaf ('priest') or their Group Leader ('group_leader')
export const directMessages = pgTable('direct_messages', {
  id: serial('id').primaryKey(),
  memberId: integer('member_id')
    .references(() => members.id, { onDelete: 'cascade' })
    .notNull(),
  channel: text('channel').notNull(), // 'priest' | 'group_leader'
  groupId: integer('group_id').references(() => groups.id, { onDelete: 'set null' }),
  senderType: text('sender_type').notNull(), // 'member' | 'staff'
  senderUserId: integer('sender_user_id').references(() => users.id, { onDelete: 'set null' }),
  body: text('body').notNull(),
  isReadByStaff: boolean('is_read_by_staff').notNull().default(false),
  deliveredViaTelegram: boolean('delivered_via_telegram').notNull().default(false),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

// Unified Community Public & Private Messages (Everyone <-> Selected Member, Organizer, Priest, or Public)
export const communityMessages = pgTable('community_messages', {
  id: serial('id').primaryKey(),
  visibility: text('visibility').notNull().default('private'), // 'public' | 'private'
  senderKind: text('sender_kind').notNull(), // 'member' | 'user'
  senderMemberId: integer('sender_member_id').references(() => members.id, { onDelete: 'set null' }),
  senderUserId: integer('sender_user_id').references(() => users.id, { onDelete: 'set null' }),
  senderName: text('sender_name').notNull(),
  senderRole: text('sender_role').notNull().default('member'), // 'member' | 'group_leader' | 'priest' | 'admin'
  recipientKind: text('recipient_kind'), // null for public | 'member' | 'user'
  recipientMemberId: integer('recipient_member_id').references(() => members.id, { onDelete: 'set null' }),
  recipientUserId: integer('recipient_user_id').references(() => users.id, { onDelete: 'set null' }),
  recipientName: text('recipient_name'),
  recipientRole: text('recipient_role'), // 'member' | 'group_leader' | 'priest' | 'admin'
  body: text('body').notNull(),
  deliveredCount: integer('delivered_count').notNull().default(0),
  isReadByRecipient: boolean('is_read_by_recipient').notNull().default(false),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

// Telegram scheduled messages, announcements, and campaign/event broadcasts (SMS excluded)
export const scheduledMessages = pgTable('scheduled_messages', {
  id: serial('id').primaryKey(),
  createdByUserId: integer('created_by_user_id')
    .references(() => users.id, { onDelete: 'restrict' })
    .notNull(),
  groupId: integer('group_id').references(() => groups.id, { onDelete: 'set null' }),
  targetMemberId: integer('target_member_id').references(() => members.id, { onDelete: 'set null' }),
  targetUserId: integer('target_user_id').references(() => users.id, { onDelete: 'set null' }),
  campaignId: integer('campaign_id').references(() => fundraisingCampaigns.id, { onDelete: 'set null' }),
  eventId: integer('event_id').references(() => events.id, { onDelete: 'set null' }),
  messageType: text('message_type').notNull().default('announcement'), // 'announcement' | 'private' | 'campaign' | 'event' | 'contribution_reminder'
  bodyText: text('body_text').notNull(),
  scheduledFor: timestamp('scheduled_for', { withTimezone: true }).notNull(),
  status: text('status').notNull().default('queued'), // 'queued' | 'sent' | 'failed' | 'cancelled'
  sentCount: integer('sent_count').notNull().default(0),
  sentAt: timestamp('sent_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

// Automatic daily Ethiopian Orthodox 7-hour prayer reminders (Addis Ababa UTC+3)
export const prayerReminders = pgTable('prayer_reminders', {
  id: serial('id').primaryKey(),
  prayerKey: text('prayer_key').notNull().unique(),
  sortOrder: integer('sort_order').notNull(),
  nameEn: text('name_en').notNull(),
  nameAm: text('name_am').notNull(),
  ethiopianTimeLabel: text('ethiopian_time_label').notNull(),
  eatHour: integer('eat_hour').notNull(), // 0-23 (Africa/Addis_Ababa UTC+3)
  eatMinute: integer('eat_minute').notNull().default(0), // 0-59
  messageEn: text('message_en').notNull(),
  messageAm: text('message_am').notNull(),
  isEnabled: boolean('is_enabled').notNull().default(true),
  lastSentEatDate: text('last_sent_eat_date'), // YYYY-MM-DD in EAT
  lastSentCount: integer('last_sent_count').notNull().default(0),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

// Persistent in-app alerts for Priest, Organizers, and Admin (e.g. new member Telegram registration)
export const staffAlerts = pgTable('staff_alerts', {
  id: serial('id').primaryKey(),
  alertType: text('alert_type').notNull().default('new_member_telegram'),
  memberId: integer('member_id').references(() => members.id, { onDelete: 'cascade' }),
  titleEn: text('title_en').notNull(),
  titleAm: text('title_am').notNull(),
  bodyEn: text('body_en').notNull(),
  bodyAm: text('body_am').notNull(),
  telegramSentCount: integer('telegram_sent_count').notNull().default(0),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

// Per-user read/dismiss state so Priest, each Organizer, and Admin independently see and clear alerts
export const staffAlertReads = pgTable(
  'staff_alert_reads',
  {
    id: serial('id').primaryKey(),
    alertId: integer('alert_id')
      .references(() => staffAlerts.id, { onDelete: 'cascade' })
      .notNull(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    readAt: timestamp('read_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [uniqueIndex('staff_alert_reads_alert_user_idx').on(table.alertId, table.userId)],
);

// Drizzle Relations
export const usersRelations = relations(users, ({ one, many }) => ({
  priestProfile: one(priests, {
    fields: [users.id],
    references: [priests.userId],
  }),
  groupAssignments: many(groupLeaders),
}));

export const priestsRelations = relations(priests, ({ one, many }) => ({
  user: one(users, {
    fields: [priests.userId],
    references: [users.id],
  }),
  members: many(members),
  availabilityRules: many(availabilityRules),
  consultations: many(consultations),
}));

export const groupsRelations = relations(groups, ({ many }) => ({
  leaders: many(groupLeaders),
  members: many(members),
  contributions: many(contributions),
}));

export const groupLeadersRelations = relations(groupLeaders, ({ one }) => ({
  user: one(users, {
    fields: [groupLeaders.userId],
    references: [users.id],
  }),
  group: one(groups, {
    fields: [groupLeaders.groupId],
    references: [groups.id],
  }),
}));

export const membersRelations = relations(members, ({ one, many }) => ({
  priest: one(priests, {
    fields: [members.priestId],
    references: [priests.id],
  }),
  group: one(groups, {
    fields: [members.groupId],
    references: [groups.id],
  }),
  consultations: many(consultations),
  contributions: many(contributions),
}));
