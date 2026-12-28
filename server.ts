import 'dotenv/config';
import crypto from 'crypto';
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { createServer as createViteServer } from 'vite';
import { z } from 'zod';
import { closePool, formatDatabaseError } from './src/db/index.ts';
import {
  buildCampaignTelegramPostText,
  buildEventTelegramPostText,
  createCampaign,
  createEvent,
  deleteCampaignByAdmin,
  deleteEventByAdmin,
  getEventRosterForUser,
  getGroupContributionsWorkspace,
  listCampaignsForUser,
  listEventsForUser,
  listPendingApprovalsForReviewer,
  listPriestApprovalTelegramChatIds,
  queueCampaignAnnouncement,
  queueEventReminder,
  queueUnpaidContributionReminders,
  recordContributionWithAudit,
  toggleMemberContributionOptOut,
  updateCampaign,
  updateEventApproval,
  upsertEventRsvp,
  verifyOrRejectContribution,
} from './src/db/community-queries.ts';
import {
  bookSingleConsultationForPriest,
  bulkImportMembersForPriest,
  createMemberForPriest,
  deleteConsultationById,
  deleteMemberForPriest,
  getAvailabilityForPriest,
  getPriestDailyDashboard,
  getPriestIdForUser,
  listMemberConsultationNotes,
  listMembersForPriest,
  rebalanceOverloadedScheduleForPriest,
  recordConsultationOutcome,
  replaceAvailabilityForPriest,
  rescheduleConsultationForPriest,
  runAutoSchedulerForPriest,
  updateConsultationConfirmation,
  updateConsultationNote,
  updateMemberForPriest,
} from './src/db/pastoral-queries.ts';
import {
  createCommunityGroup,
  deleteUserAccount,
  getOrCreateParishSettings,
  getPriestConsultationCountToday,
  listAllUsersWithGroups,
  listGroupsForUser,
  normalizePhoneCanonical,
  recordAutoScheduleRun,
  updateAutoScheduleSettings,
  updateParishSettings,
  updateUserPreferences,
  updateUserRoleAndGroups,
} from './src/db/queries.ts';
import {
  createPhoneOtpCode,
  createStaffSessionForUser,
  createStaffUserByPhone,
  createTrustedDeviceForUser,
  deletePhoneOtpCodeById,
  findStaffUserByPhone,
  isPhoneAlreadyUsedByMemberOnly,
  resolveTelegramChatIdForStaffUser,
  revokeAllSessionsAndTrustedDevicesForUser,
  revokeStaffSessionToken,
  STAFF_SESSION_MAX_AGE_SECONDS,
  TRUSTED_DEVICE_MAX_AGE_SECONDS,
  verifyPhoneOtpAndCreateSession,
  verifyTrustedDeviceForUser,
} from './src/db/phone-auth-queries.ts';
import {
  buildPriestMorningBriefingText,
  cancelScheduledMessageForUser,
  createScheduledMessageForUser,
  getConsultationWithMemberForNotify,
  getPriestTelegramConfig,
  listMessagesForUser,
  listRecipientMembersForUser,
  updatePriestTelegramConfig,
} from './src/db/messaging-queries.ts';
import {
  createStaffDirectMessageReply,
  getAdminSystemHealthOverview,
  getDirectMessageThreadMessages,
  getEventEngagementForStaff,
  listDirectMessageThreadsForStaff,
  markDirectMessageDelivered,
  type DirectMessageChannel,
} from './src/db/engagement-queries.ts';
import {
  createPrivateCommunityMessage,
  createPublicCommunityMessage,
  getPrivateCommunityMessagesForStaff,
  listPrivateCommunityThreadsForStaff,
  listPublicCommunityMessages,
  listPublicMessageDirectory,
  markCommunityMessageDeliveredCount,
  type MessageParticipantKind,
} from './src/db/community-messaging-queries.ts';
import {
  ensureDefaultPrayerReminders,
  updatePrayerReminderById,
} from './src/db/prayer-queries.ts';
import {
  listStaffAlertsForUser,
  markAllStaffAlertsRead,
  markStaffAlertRead,
} from './src/db/alerts-queries.ts';
import {
  dispatchDueMessagesAndReminders,
  dispatchDuePrayerRemindersIfNeeded,
  runBackgroundAutoScheduleCycle,
  sendPrayerReminderNow,
  startBackgroundJobScheduler,
  triggerBackgroundAutoScheduleIfEnabled,
} from './src/lib/job-scheduler.ts';
import {
  broadcastPublicCommunityMessageToTelegram,
  ensureTelegramWebhookRegistered,
  getEffectiveWebhookSecret,
  getTelegramBotInstance,
  getTelegramBotStatus,
  initializeTelegramBot,
  normalizePublicHttpsBaseUrl,
  sanitizeTelegramError,
  sendConsultationNotification,
  sendDirectMessageReplyToTelegram,
  sendPriestPendingCampaignApproval,
  sendPriestPendingEventApproval,
  sendPrivateCommunityMessageToTelegram,
  sendStaffLoginOtpToTelegram,
  sendTelegramText,
  stopTelegramBot,
  syncPendingTelegramUpdatesFallback,
} from './src/lib/telegram-bot.ts';
import {
  extractCookieValue,
  isCsrfSafeForCookieMutation,
  requireAdmin,
  requireAuth,
  requireLeaderOrAdmin,
  requirePriestOrAdmin,
  requireStaff,
  STAFF_SESSION_COOKIE_NAME,
  TRUSTED_DEVICE_COOKIE_NAME,
  type AuthRequest,
} from './src/middleware/auth.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Validate receipt image URLs / compressed base64 images strictly to block javascript:/svg XSS
const safeReceiptOrMediaUrl = z
  .string()
  .max(600_000)
  .refine(
    (val) =>
      val === '' ||
      val.startsWith('https://') ||
      val.startsWith('http://') ||
      val.startsWith('data:image/jpeg;base64,') ||
      val.startsWith('data:image/png;base64,') ||
      val.startsWith('data:image/webp;base64,'),
    { message: 'Only https URLs or JPEG/PNG/WebP images are allowed.' },
  );

const preferencesSchema = z.object({
  preferredLanguage: z.enum(['am', 'en']),
  preferredCalendar: z.enum(['ethiopian', 'gregorian']),
});

const parishSettingsSchema = z.object({
  parishNameEn: z.string().trim().min(2).max(120),
  parishNameAm: z.string().trim().max(120).default(''),
  defaultLanguage: z.enum(['am', 'en']),
  defaultCalendar: z.enum(['ethiopian', 'gregorian']),
  maxDailyCalls: z.coerce.number().int().min(1).max(100).optional(),
  suggestedMonthlyEtb: z.coerce.number().int().min(0).max(1_000_000).optional(),
});

const createGroupSchema = z.object({
  nameEn: z.string().trim().min(2).max(100),
  nameAm: z.string().trim().max(100).default(''),
  description: z.string().trim().max(400).default(''),
  suggestedMonthlyEtb: z.coerce.number().int().min(0).max(1_000_000).default(200),
});

const updateUserRoleSchema = z.object({
  role: z.enum(['admin', 'priest', 'group_leader', 'pending']),
  groupIds: z.array(z.number().int().positive()).default([]),
  phone: z.string().trim().max(30).nullable().optional(),
  displayName: z.string().trim().min(2).max(120).optional(),
  christianName: z.string().trim().min(2).max(120).optional(),
  isActive: z.boolean().optional(),
});

const createStaffByPhoneSchema = z.object({
  displayName: z.string().trim().min(2).max(120),
  christianName: z.string().trim().min(2).max(120),
  phone: z.string().trim().min(7).max(30),
  role: z.enum(['admin', 'priest', 'group_leader']),
  groupIds: z.array(z.number().int().positive()).default([]),
});

const phoneRequestOtpSchema = z.object({
  phone: z.string().trim().min(7).max(30),
});

const phoneVerifyOtpSchema = z.object({
  phone: z.string().trim().min(7).max(30),
  code: z.string().trim().min(4).max(12),
});

// Lightweight in-memory IP rate limiter for unauthenticated OTP endpoints
const otpIpBuckets = new Map<string, { count: number; resetAt: number }>();
function checkOtpIpRateLimit(key: string, maxRequests: number, windowMs: number): boolean {
  const now = Date.now();
  if (otpIpBuckets.size > 500) {
    for (const [k, bucket] of otpIpBuckets) {
      if (now > bucket.resetAt) {
        otpIpBuckets.delete(k);
      }
    }
  }
  const current = otpIpBuckets.get(key);
  if (!current || now > current.resetAt) {
    otpIpBuckets.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }
  if (current.count >= maxRequests) {
    return false;
  }
  current.count += 1;
  return true;
}

function buildAuthCookie(name: string, token: string, maxAgeSeconds: number): string {
  const expires =
    maxAgeSeconds <= 0
      ? 'Thu, 01 Jan 1970 00:00:00 GMT'
      : new Date(Date.now() + maxAgeSeconds * 1000).toUTCString();
  return `${name}=${encodeURIComponent(token)}; Path=/; HttpOnly; Secure; SameSite=None; Partitioned; Max-Age=${maxAgeSeconds}; Expires=${expires}`;
}

function buildStaffSessionCookie(token: string, maxAgeSeconds: number): string {
  return buildAuthCookie(STAFF_SESSION_COOKIE_NAME, token, maxAgeSeconds);
}

function buildTrustedDeviceCookie(token: string, maxAgeSeconds: number): string {
  return buildAuthCookie(TRUSTED_DEVICE_COOKIE_NAME, token, maxAgeSeconds);
}

const directMessageReplySchema = z.object({
  body: z.string().trim().min(1).max(2000),
});

const memberInputSchema = z.object({
  fullName: z.string().trim().min(2).max(120),
  fullNameAm: z.string().trim().max(120).default(''),
  christianName: z.string().trim().min(2).max(120),
  phone: z.string().trim().min(9).max(30),
  groupId: z.number().int().positive().nullable().default(null),
  telegramChatId: z.string().trim().max(64).nullable().default(null),
  telegramUsername: z.string().trim().max(64).nullable().default(null),
  consultationFrequencyDays: z.coerce.number().int().min(7).max(365).default(30),
  isUrgent: z.boolean().default(false),
  isCommunicant: z.boolean().default(false),
  contributionOptOut: z.boolean().default(false),
});

const memberPatchSchema = memberInputSchema.partial().extend({
  isActive: z.boolean().optional(),
});

const memberImportSchema = z.object({
  rows: z
    .array(
      z.object({
        fullName: z.string().trim().min(1).max(120),
        fullNameAm: z.string().trim().max(120).optional(),
        christianName: z.string().trim().max(120).optional(),
        phone: z.string().trim().min(5).max(30),
        groupName: z.string().trim().max(100).optional(),
        consultationFrequencyDays: z.coerce.number().int().min(7).max(365).optional(),
        isUrgent: z.boolean().optional(),
        isCommunicant: z.boolean().optional(),
        telegramChatId: z.string().trim().max(64).optional(),
      }),
    )
    .min(1)
    .max(2000),
});

const availabilitySchema = z.object({
  rules: z
    .array(
      z.object({
        dayOfWeek: z.number().int().min(0).max(6),
        startTimeEat: z.string().regex(/^\d{2}:\d{2}$/),
        endTimeEat: z.string().regex(/^\d{2}:\d{2}$/),
        sessionLengthMinutes: z.coerce.number().int().min(10).max(180),
        dailyLimit: z.coerce.number().int().min(1).max(100),
        isActive: z.boolean(),
      }),
    )
    .length(7),
});

const autoScheduleSchema = z.object({
  horizonDays: z.coerce.number().int().min(3).max(60).default(14),
  defaultMode: z.enum(['phone']).default('phone'),
  replanPending: z.boolean().default(false),
  notifyMembers: z.boolean().default(true),
});

const autoScheduleSettingsSchema = z.object({
  autoScheduleEnabled: z.boolean().optional(),
  autoScheduleHorizonDays: z.coerce.number().int().min(3).max(60).optional(),
  autoScheduleNotifyMembers: z.boolean().optional(),
});

const bookConsultationSchema = z.object({
  memberId: z.number().int().positive(),
  mode: z.enum(['phone']).default('phone'),
  customStartIso: z.string().datetime().optional(),
  durationMinutes: z.coerce.number().int().min(10).max(180).optional(),
  followUpNote: z.string().trim().max(500).optional(),
  lockByPriest: z.boolean().optional(),
});

const rescheduleConsultationSchema = z.object({
  customStartIso: z.string().datetime(),
  durationMinutes: z.coerce.number().int().min(10).max(180).optional(),
  followUpNote: z.string().trim().max(500).optional(),
});

const outcomeSchema = z.object({
  outcome: z.enum([
    'scheduled',
    'completed',
    'no_answer',
    'rescheduled',
    'follow_up_required',
  ]),
});

const confirmationSchema = z.object({
  confirmationStatus: z.enum(['pending', 'confirmed', 'declined', 'reschedule_requested']),
});

const consultationNoteSchema = z.object({
  followUpNote: z.string().trim().max(500),
});

// Phase 3 Schemas (Single Community + Approval Workflow)
const recordContributionSchema = z.object({
  groupId: z.coerce.number().int().positive().nullable().optional(),
  memberId: z.coerce.number().int().positive(),
  periodYear: z.coerce.number().int().min(2000).max(2100),
  periodMonth: z.coerce.number().int().min(1).max(13),
  amountEtb: z.coerce.number().int().min(1).max(10_000_000),
  paymentDateIso: z.string().optional(),
  paymentMethod: z.enum(['telebirr', 'bank', 'cash']).default('telebirr'),
  transactionReference: z.string().trim().max(120).default(''),
  receiptImageUrl: safeReceiptOrMediaUrl.nullable().default(null),
  markVerifiedImmediately: z.boolean().default(false),
});

const verifyContributionSchema = z.object({
  status: z.enum(['verified', 'rejected']),
  details: z.string().trim().max(240).default(''),
});

const optOutSchema = z.object({
  optOut: z.boolean(),
});

const bulkRemindSchema = z.object({
  groupId: z.coerce.number().int().positive().nullable().optional(),
  periodYear: z.coerce.number().int().min(2000).max(2100),
  periodMonth: z.coerce.number().int().min(1).max(13),
  customMessage: z.string().trim().min(5).max(1000),
});

const createCampaignSchema = z.object({
  groupId: z.number().int().positive().nullable().optional().default(null),
  eventId: z.coerce.number().int().positive().nullable().optional().default(null),
  titleEn: z.string().trim().min(3).max(140),
  titleAm: z.string().trim().max(140).default(''),
  description: z.string().trim().max(2000).default(''),
  beneficiary: z.string().trim().min(2).max(160),
  targetAmountEtb: z.coerce.number().int().min(100).max(100_000_000),
  startDateIso: z.string(),
  endDateIso: z.string(),
  paymentInstructions: z.string().trim().max(800).default(''),
  mediaUrls: z.array(safeReceiptOrMediaUrl).max(5).default([]),
});

const updateCampaignSchema = z.object({
  addCollectedEtb: z.coerce.number().int().min(1).max(50_000_000).optional(),
  approvalStatus: z.enum(['pending', 'approved', 'closed']).optional(),
  expenditureReport: z.string().trim().max(4000).optional(),
  mediaUrls: z.array(safeReceiptOrMediaUrl).max(5).optional(),
  publishToTelegram: z.boolean().optional(),
});

const campaignAnnounceSchema = z.object({
  bodyText: z.string().trim().min(5).max(1500),
});

const createEventSchema = z.object({
  groupId: z.number().int().positive().nullable().optional().default(null),
  titleEn: z.string().trim().min(3).max(140),
  titleAm: z.string().trim().max(140).default(''),
  description: z.string().trim().max(2000).default(''),
  location: z.string().trim().max(200).default(''),
  startsAtIso: z.string(),
  endsAtIso: z.string().nullable().default(null),
  documentUrls: z.array(safeReceiptOrMediaUrl).max(5).default([]),
  publishToTelegram: z.boolean().default(true),
});

const eventApprovalSchema = z.object({
  approvalStatus: z.enum(['approved', 'rejected']),
  publishToTelegram: z.boolean().default(true),
});

const eventRsvpSchema = z.object({
  memberId: z.coerce.number().int().positive(),
  rsvpStatus: z.enum(['going', 'maybe', 'declined']),
  volunteerRole: z.string().trim().max(100).default(''),
});

const eventRemindSchema = z.object({
  bodyText: z.string().trim().min(5).max(1000),
});

// Phase 4 Schemas
const createMessageSchema = z.object({
  messageType: z.enum(['announcement', 'private', 'campaign', 'event']).default('announcement'),
  groupId: z.number().int().positive().nullable().default(null),
  targetMemberId: z.number().int().positive().nullable().default(null),
  targetUserId: z.number().int().positive().nullable().default(null),
  campaignId: z.number().int().positive().nullable().default(null),
  eventId: z.number().int().positive().nullable().default(null),
  bodyText: z.string().trim().min(2).max(2000),
  sendNow: z.boolean().default(true),
  scheduledForIso: z.string().optional(),
});

const createCommunityPublicMessageSchema = z.object({
  body: z.string().trim().min(2).max(1500),
});

const createCommunityPrivateMessageSchema = z.object({
  recipientKind: z.enum(['member', 'user']),
  recipientId: z.coerce.number().int().positive(),
  body: z.string().trim().min(1).max(2000),
});

const priestTelegramSchema = z.object({
  telegramChatId: z
    .string()
    .trim()
    .max(40)
    .regex(/^(-?\d+)?$/, 'Telegram Chat ID must be numeric.')
    .nullable()
    .default(null),
  morningBriefingHourEat: z.coerce.number().int().min(4).max(11).default(6),
});

const updatePrayerSchema = z.object({
  isEnabled: z.boolean().optional(),
  eatHour: z.coerce.number().int().min(0).max(23).optional(),
  eatMinute: z.coerce.number().int().min(0).max(59).optional(),
  messageEn: z.string().trim().min(3).max(500).optional(),
  messageAm: z.string().trim().min(3).max(500).optional(),
});

async function startServer() {
  const app = express();
  const PORT = Number(process.env['PORT']) || 3000;

  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    next();
  });
  app.use(express.json({ limit: '5mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, timezone: 'Africa/Addis_Ababa' });
  });

  // --- Mobile Phone + Telegram OTP Auth (for Admin, Megabe Aelaf, Group Leaders) ---

  const resolveRequestPublicBaseUrl = (req: express.Request): string | null => {
    const configuredAppUrl = normalizePublicHttpsBaseUrl(process.env['APP_URL']);
    if (configuredAppUrl) return configuredAppUrl;

    const forwardedHost = (req.header('x-forwarded-host') ?? '').split(',')[0]?.trim();
    const rawHost = (forwardedHost || (req.headers.host ?? '').trim()).split(':')[0]?.toLowerCase() ?? '';
    // Only auto-register from request host when APP_URL is unset on verified Cloud Run *.run.app domains
    if (rawHost && rawHost.endsWith('.run.app')) {
      return normalizePublicHttpsBaseUrl(`https://${rawHost}`);
    }
    return null;
  };

  app.get('/api/auth/config', async (req, res) => {
    const requestBaseUrl = resolveRequestPublicBaseUrl(req);
    if (process.env['TELEGRAM_BOT_TOKEN']?.trim()) {
      await initializeTelegramBot().catch(() => {});
      void ensureTelegramWebhookRegistered(requestBaseUrl).catch(() => {});
    }
    const bot = getTelegramBotStatus();
    res.json({
      telegramBotConfigured: bot.configured,
      telegramBotUsername: bot.botUsername,
    });
  });

  app.post('/api/auth/phone/request-code', async (req, res) => {
    const ip = req.ip || 'unknown';
    if (!checkOtpIpRateLimit(`req:${ip}`, 10, 10 * 60 * 1000)) {
      res.status(429).json({
        error: 'Too many code requests from this device. Please wait a few minutes.',
      });
      return;
    }

    const parsed = phoneRequestOtpSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Please enter a valid mobile phone number (e.g. 0911223344).' });
      return;
    }

    try {
      const canonicalPhone = normalizePhoneCanonical(parsed.data.phone);
      const found = await findStaffUserByPhone(parsed.data.phone);

      if (!found) {
        const isMemberOnly = await isPhoneAlreadyUsedByMemberOnly(parsed.data.phone);
        if (isMemberOnly) {
          const bot = getTelegramBotStatus();
          res.status(403).json({
            error:
              'Members registered in the Members section are restricted to Telegram only. Only staff registered on the Admin page can log in here.',
            memberTelegramOnly: true,
            botUsername: bot.botUsername,
          });
          return;
        }
        res.status(403).json({
          error:
            'Only staff registered on the Admin page are allowed to log in. Contact the Admin to add your phone number.',
        });
        return;
      }

      if (
        !found.user.isActive ||
        (found.user.role !== 'admin' &&
          found.user.role !== 'priest' &&
          found.user.role !== 'group_leader')
      ) {
        res.status(403).json({
          error: 'Only active staff accounts registered on the Admin page can log in.',
        });
        return;
      }

      // First-time-only OTP: if this browser/device already verified this staff account via Telegram OTP,
      // sign straight in using the server-verified HttpOnly trusted-device cookie without sending a new 6-digit code.
      const trustedCookie = extractCookieValue(req, TRUSTED_DEVICE_COOKIE_NAME);
      if (trustedCookie && trustedCookie.startsWith('td_') && isCsrfSafeForCookieMutation(req)) {
        const isTrusted = await verifyTrustedDeviceForUser(trustedCookie, found.user.id);
        if (isTrusted) {
          const sessionToken = await createStaffSessionForUser(found.user.id);
          res.setHeader('Set-Cookie', [
            buildStaffSessionCookie(sessionToken, STAFF_SESSION_MAX_AGE_SECONDS),
            buildTrustedDeviceCookie(trustedCookie, TRUSTED_DEVICE_MAX_AGE_SECONDS),
          ]);
          res.json({
            ok: true,
            trustedDeviceLogin: true,
            canonicalPhone,
            sessionToken,
            user: found.user,
          });
          return;
        }
      }

      if (!process.env['TELEGRAM_BOT_TOKEN']?.trim()) {
        res.status(503).json({
          error:
            'TELEGRAM_BOT_TOKEN is missing in server environment variables. Add TELEGRAM_BOT_TOKEN in your deployment Secrets/Environment Variables and redeploy.',
        });
        return;
      }

      const requestBaseUrl = resolveRequestPublicBaseUrl(req);
      const webhookSetup = await ensureTelegramWebhookRegistered(requestBaseUrl);
      const bot = getTelegramBotStatus();

      if (!bot.configured) {
        res.status(503).json({
          error:
            webhookSetup.error ||
            bot.lastError ||
            'Telegram Bot could not be initialized. Check TELEGRAM_BOT_TOKEN in server environment variables.',
        });
        return;
      }

      let telegramChatId = await resolveTelegramChatIdForStaffUser(
        found.user.id,
        canonicalPhone,
      );

      // Fallback: if the webhook has not received the user's /start or shared phone contact yet, pull pending updates via getUpdates
      let fallbackError: string | undefined;
      if (!telegramChatId) {
        const fallback = await syncPendingTelegramUpdatesFallback(requestBaseUrl);
        if (!fallback.ok && fallback.error) {
          fallbackError = fallback.error;
        }
        telegramChatId = await resolveTelegramChatIdForStaffUser(
          found.user.id,
          canonicalPhone,
        );
      }

      if (!telegramChatId) {
        if (fallbackError) {
          console.warn('Telegram getUpdates fallback notice during OTP request:', fallbackError);
        }
        res.status(400).json({
          error:
            'Your phone number is registered as staff, but not linked to our Telegram bot yet. Open the bot on Telegram, tap /start, and tap "Share My Phone Number" once — then request your login code again.',
          needsTelegramLink: true,
          botUsername: bot.botUsername,
        });
        return;
      }

      const otpResult = await createPhoneOtpCode(found.user.id, canonicalPhone);
      if ('error' in otpResult) {
        res.status(otpResult.status).json({ error: otpResult.error });
        return;
      }

      const delivered = await sendStaffLoginOtpToTelegram(
        telegramChatId,
        otpResult.code,
        found.user.displayName,
      );
      if (!delivered.ok) {
        // Do not penalize the user's OTP rate limit when Telegram delivery fails
        await deletePhoneOtpCodeById(otpResult.id);
        console.warn('Telegram OTP delivery rejected:', delivered.error || 'Unknown Telegram error');
        res.status(502).json({
          error:
            'Could not deliver your verification code on Telegram. Make sure you have started the bot and have not blocked it, then try again.',
          botUsername: bot.botUsername,
        });
        return;
      }

      res.json({
        ok: true,
        canonicalPhone,
        expiresInSeconds: 300,
        botUsername: bot.botUsername,
      });
    } catch (error) {
      const dbErr = formatDatabaseError(error);
      if (dbErr.isDatabaseError) {
        console.error('POST /api/auth/phone/request-code DB failure:', dbErr.logDetail);
        res.status(dbErr.status).json({ error: dbErr.clientMessage });
        return;
      }
      const exactMessage = sanitizeTelegramError(error);
      console.error('POST /api/auth/phone/request-code failed:', exactMessage);
      res.status(500).json({ error: 'Could not send login code right now. Please try again.' });
    }
  });

  app.post('/api/auth/phone/verify-code', async (req, res) => {
    const ip = req.ip || 'unknown';
    if (!checkOtpIpRateLimit(`ver:${ip}`, 15, 10 * 60 * 1000)) {
      res.status(429).json({
        error: 'Too many verification attempts. Please wait a few minutes and try again.',
      });
      return;
    }

    const parsed = phoneVerifyOtpSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Please enter your phone number and 6-digit code.' });
      return;
    }

    try {
      const result = await verifyPhoneOtpAndCreateSession(parsed.data.phone, parsed.data.code);
      if ('error' in result) {
        res.status(result.status).json({ error: result.error });
        return;
      }

      res.setHeader('Set-Cookie', [
        buildStaffSessionCookie(result.sessionToken, STAFF_SESSION_MAX_AGE_SECONDS),
        buildTrustedDeviceCookie(result.trustedDeviceToken, TRUSTED_DEVICE_MAX_AGE_SECONDS),
      ]);
      res.json({
        sessionToken: result.sessionToken,
        user: result.user,
      });
    } catch (error) {
      const dbErr = formatDatabaseError(error);
      console.error('POST /api/auth/phone/verify-code failed:', dbErr.logDetail);
      res
        .status(dbErr.isDatabaseError ? dbErr.status : 500)
        .json({ error: dbErr.isDatabaseError ? dbErr.clientMessage : 'Could not verify login code.' });
    }
  });

  app.post('/api/auth/logout', async (req, res) => {
    if (!isCsrfSafeForCookieMutation(req)) {
      res.status(403).json({ error: 'Forbidden: Missing required request verification header.' });
      return;
    }

    try {
      const authHeader = req.headers.authorization;
      const bearerToken =
        authHeader && authHeader.startsWith('Bearer ')
          ? authHeader.slice('Bearer '.length).trim()
          : '';
      const cookieToken = extractCookieValue(req, STAFF_SESSION_COOKIE_NAME);

      if (bearerToken.startsWith('ph_')) {
        await revokeStaffSessionToken(bearerToken);
      }
      if (cookieToken && cookieToken.startsWith('ph_') && cookieToken !== bearerToken) {
        await revokeStaffSessionToken(cookieToken);
      }
    } catch (error) {
      console.error('POST /api/auth/logout revoke warning:', error);
    }
    // Clear active session cookie while keeping the HttpOnly trusted-device cookie so re-signing in on this device skips OTP
    res.setHeader('Set-Cookie', buildStaffSessionCookie('', 0));
    res.json({ ok: true });
  });

  // --- Phase 1: Auth, Preferences, Parish, Groups & Access ---

  app.get('/api/me', requireAuth, async (req: AuthRequest, res) => {
    try {
      const dbUser = req.dbUser!;

      // Refresh long-lived session cookie & upgrade existing phone sessions to a trusted-device cookie seamlessly
      if (req.authMethod === 'phone' && req.phoneSessionToken) {
        const cookiesToSet: string[] = [
          buildStaffSessionCookie(req.phoneSessionToken, STAFF_SESSION_MAX_AGE_SECONDS),
        ];
        const existingTrusted = extractCookieValue(req, TRUSTED_DEVICE_COOKIE_NAME);
        const alreadyTrusted =
          existingTrusted && existingTrusted.startsWith('td_')
            ? await verifyTrustedDeviceForUser(existingTrusted, dbUser.id)
            : false;
        if (!alreadyTrusted) {
          const newTrustedToken = await createTrustedDeviceForUser(dbUser.id);
          cookiesToSet.push(
            buildTrustedDeviceCookie(newTrustedToken, TRUSTED_DEVICE_MAX_AGE_SECONDS),
          );
        } else if (existingTrusted) {
          cookiesToSet.push(
            buildTrustedDeviceCookie(existingTrusted, TRUSTED_DEVICE_MAX_AGE_SECONDS),
          );
        }
        res.setHeader('Set-Cookie', cookiesToSet);
      }

      const [parish, accessibleGroups] = await Promise.all([
        getOrCreateParishSettings(),
        listGroupsForUser(dbUser.id, dbUser.role),
      ]);
      res.json({
        user: dbUser,
        parish,
        groups: accessibleGroups,
      });
    } catch (error) {
      console.error('GET /api/me failed:', error);
      res.status(500).json({ error: 'Failed to load profile.' });
    }
  });

  app.patch('/api/me/preferences', requireAuth, async (req: AuthRequest, res) => {
    const parsed = preferencesSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid preference values.' });
      return;
    }
    try {
      const updated = await updateUserPreferences(
        req.dbUser!.id,
        parsed.data.preferredLanguage,
        parsed.data.preferredCalendar,
      );
      res.json({ user: updated });
    } catch (error) {
      console.error('PATCH /api/me/preferences failed:', error);
      res.status(500).json({ error: 'Failed to save preferences.' });
    }
  });

  app.patch('/api/parish', requireAuth, requireAdmin, async (req: AuthRequest, res) => {
    const parsed = parishSettingsSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid parish settings.' });
      return;
    }
    try {
      const parish = await updateParishSettings(parsed.data);
      let replannedCount = 0;
      if (parsed.data.maxDailyCalls !== undefined) {
        const priestId = await getPriestIdForUser(req.dbUser!.id, req.dbUser!.role);
        const rebalanced = await rebalanceOverloadedScheduleForPriest(
          priestId,
          parish.maxDailyCalls,
        );
        if (rebalanced.replanned) {
          replannedCount = rebalanced.scheduledCount;
        }
        triggerBackgroundAutoScheduleIfEnabled(priestId);
      }
      res.json({ parish, replannedCount });
    } catch (error) {
      console.error('PATCH /api/parish failed:', error);
      res.status(500).json({ error: 'Failed to update parish settings.' });
    }
  });

  app.get('/api/groups', requireAuth, requireStaff, async (req: AuthRequest, res) => {
    try {
      const list = await listGroupsForUser(req.dbUser!.id, req.dbUser!.role);
      res.json({ groups: list });
    } catch (error) {
      console.error('GET /api/groups failed:', error);
      res.status(500).json({ error: 'Failed to load groups.' });
    }
  });

  app.post('/api/groups', requireAuth, requireAdmin, async (req: AuthRequest, res) => {
    const parsed = createGroupSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Please enter a valid group name and ETB amount.' });
      return;
    }
    try {
      const group = await createCommunityGroup(parsed.data);
      res.status(201).json({ group });
    } catch (error) {
      console.error('POST /api/groups failed:', error);
      res.status(500).json({ error: 'Failed to create group.' });
    }
  });

  app.get('/api/admin/users', requireAuth, requireAdmin, async (_req: AuthRequest, res) => {
    try {
      const list = await listAllUsersWithGroups();
      res.json({ users: list });
    } catch (error) {
      console.error('GET /api/admin/users failed:', error);
      res.status(500).json({ error: 'Failed to load team accounts.' });
    }
  });

  app.post('/api/admin/users', requireAuth, requireAdmin, async (req: AuthRequest, res) => {
    const parsed = createStaffByPhoneSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error:
          'Please enter a Christian name (የክርስትና ስም), full name, role, and valid mobile phone number.',
      });
      return;
    }
    try {
      const result = await createStaffUserByPhone(parsed.data);
      if ('error' in result) {
        res.status(result.status).json({ error: result.error });
        return;
      }
      res.status(201).json({ user: result.user });
    } catch (error) {
      console.error('POST /api/admin/users failed:', error);
      res.status(500).json({ error: 'Failed to create staff account.' });
    }
  });

  app.patch(
    '/api/admin/users/:id/role',
    requireAuth,
    requireAdmin,
    async (req: AuthRequest, res) => {
      const targetUserId = Number(req.params['id']);
      if (!Number.isInteger(targetUserId) || targetUserId <= 0) {
        res.status(400).json({ error: 'Invalid user ID.' });
        return;
      }
      const parsed = updateUserRoleSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid role, phone number, or group list.' });
        return;
      }
      if (
        targetUserId === req.dbUser!.id &&
        (parsed.data.role !== 'admin' || parsed.data.isActive === false)
      ) {
        res.status(400).json({
          error: 'You cannot demote or deactivate your own active Admin account.',
        });
        return;
      }
      try {
        const updated = await updateUserRoleAndGroups(
          targetUserId,
          parsed.data.role,
          parsed.data.groupIds,
          parsed.data.phone,
          {
            isActive: parsed.data.isActive,
            displayName: parsed.data.displayName,
            christianName: parsed.data.christianName,
          },
        );
        if (!updated) {
          res.status(404).json({ error: 'User not found.' });
          return;
        }
        if (
          parsed.data.isActive === false ||
          parsed.data.role === 'pending' ||
          parsed.data.phone === null ||
          parsed.data.phone === ''
        ) {
          await revokeAllSessionsAndTrustedDevicesForUser(targetUserId);
        }
        res.json({ user: updated });
      } catch (error) {
        console.error('PATCH /api/admin/users/:id/role failed:', error);
        const msg = error instanceof Error ? error.message : '';
        if (msg.includes('already uses')) {
          res.status(409).json({ error: msg });
          return;
        }
        if (msg.includes('valid mobile phone')) {
          res.status(400).json({ error: msg });
          return;
        }
        res.status(500).json({ error: 'Failed to update role assignment.' });
      }
    },
  );

  app.delete(
    '/api/admin/users/:id',
    requireAuth,
    requireAdmin,
    async (req: AuthRequest, res) => {
      const targetUserId = Number(req.params['id']);
      if (!Number.isInteger(targetUserId) || targetUserId <= 0) {
        res.status(400).json({ error: 'Invalid user ID.' });
        return;
      }
      if (targetUserId === req.dbUser!.id) {
        res.status(400).json({
          error: 'You cannot delete your own active Admin account.',
        });
        return;
      }
      try {
        const result = await deleteUserAccount(targetUserId, req.dbUser!.id);
        if (!result.deleted) {
          res.status(result.status).json({ error: result.error });
          return;
        }
        res.json({ ok: true, deletedUserId: result.userId });
      } catch (error) {
        console.error('DELETE /api/admin/users/:id failed:', error);
        res.status(500).json({ error: 'Failed to delete user account.' });
      }
    },
  );

  app.get('/api/admin/system-health', requireAuth, requireAdmin, async (_req: AuthRequest, res) => {
    try {
      const overview = await getAdminSystemHealthOverview();
      res.json({
        ...overview,
        botStatus: getTelegramBotStatus(),
      });
    } catch (error) {
      console.error('GET /api/admin/system-health failed:', error);
      res.status(500).json({ error: 'Failed to load system health overview.' });
    }
  });

  // --- Phase 2: Megabe Aelaf & Admin Members, Excel Import, Auto-Scheduler & Daily Dashboard ---

  app.get('/api/members', requireAuth, requirePriestOrAdmin, async (req: AuthRequest, res) => {
    try {
      const priestId = await getPriestIdForUser(req.dbUser!.id, req.dbUser!.role);
      const list = await listMembersForPriest(priestId);
      res.json({ members: list });
    } catch (error) {
      console.error('GET /api/members failed:', error);
      res.status(500).json({ error: 'Failed to load member directory.' });
    }
  });

  app.post('/api/members', requireAuth, requirePriestOrAdmin, async (req: AuthRequest, res) => {
    const parsed = memberInputSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: 'Please provide a valid Christian name (የክርስትና ስም), member name, and phone number.',
      });
      return;
    }
    try {
      const priestId = await getPriestIdForUser(req.dbUser!.id, req.dbUser!.role);
      const member = await createMemberForPriest(priestId, parsed.data);
      triggerBackgroundAutoScheduleIfEnabled(priestId);
      res.status(201).json({ member });
    } catch (error) {
      console.error('POST /api/members failed:', error);
      const raw = error instanceof Error ? error.message : '';
      const isDuplicate = raw.toLowerCase().includes('already exists') || raw.toLowerCase().includes('unique');
      res.status(isDuplicate ? 409 : 500).json({
        error: isDuplicate
          ? 'A member with this phone number already exists.'
          : 'Failed to create member.',
      });
    }
  });

  app.patch('/api/members/:id', requireAuth, requirePriestOrAdmin, async (req: AuthRequest, res) => {
    const memberId = Number(req.params['id']);
    if (!Number.isInteger(memberId) || memberId <= 0) {
      res.status(400).json({ error: 'Invalid member ID.' });
      return;
    }
    const parsed = memberPatchSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid member update fields.' });
      return;
    }
    try {
      const priestId = await getPriestIdForUser(req.dbUser!.id, req.dbUser!.role);
      const updated = await updateMemberForPriest(priestId, memberId, parsed.data);
      if (!updated) {
        res.status(404).json({ error: 'Member not found.' });
        return;
      }
      res.json({ member: updated });
    } catch (error) {
      console.error('PATCH /api/members/:id failed:', error);
      const raw = error instanceof Error ? error.message : '';
      const isDuplicate =
        raw.toLowerCase().includes('already exists') || raw.toLowerCase().includes('unique');
      res.status(isDuplicate ? 409 : 500).json({
        error: isDuplicate
          ? 'A member with this phone number or Telegram ID already exists.'
          : 'Failed to update member.',
      });
    }
  });

  app.delete('/api/members/:id', requireAuth, requirePriestOrAdmin, async (req: AuthRequest, res) => {
    const memberId = Number(req.params['id']);
    if (!Number.isInteger(memberId) || memberId <= 0) {
      res.status(400).json({ error: 'Invalid member ID.' });
      return;
    }
    try {
      const priestId = await getPriestIdForUser(req.dbUser!.id, req.dbUser!.role);
      const deleted = await deleteMemberForPriest(priestId, memberId);
      if (!deleted) {
        res.status(404).json({ error: 'Member not found.' });
        return;
      }
      res.json({ deleted: true, member: deleted });
    } catch (error) {
      console.error('DELETE /api/members/:id failed:', error);
      res.status(500).json({ error: 'Failed to delete member.' });
    }
  });

  app.post('/api/members/import', requireAuth, requirePriestOrAdmin, async (req: AuthRequest, res) => {
    const parsed = memberImportSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid Excel import rows.' });
      return;
    }
    try {
      const priestId = await getPriestIdForUser(req.dbUser!.id, req.dbUser!.role);
      const summary = await bulkImportMembersForPriest(priestId, parsed.data.rows);
      if (summary.importedCount > 0) {
        triggerBackgroundAutoScheduleIfEnabled(priestId);
      }
      res.status(201).json(summary);
    } catch (error) {
      console.error('POST /api/members/import failed:', error);
      res.status(500).json({ error: 'Failed to import members.' });
    }
  });

  app.get('/api/availability', requireAuth, requirePriestOrAdmin, async (req: AuthRequest, res) => {
    try {
      const priestId = await getPriestIdForUser(req.dbUser!.id, req.dbUser!.role);
      const rules = await getAvailabilityForPriest(priestId);
      res.json({ rules });
    } catch (error) {
      console.error('GET /api/availability failed:', error);
      res.status(500).json({ error: 'Failed to load availability rules.' });
    }
  });

  app.put('/api/availability', requireAuth, requirePriestOrAdmin, async (req: AuthRequest, res) => {
    const parsed = availabilitySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Please provide valid availability hours for all 7 days.' });
      return;
    }
    const seenDays = new Set(parsed.data.rules.map((r) => r.dayOfWeek));
    if (seenDays.size !== 7) {
      res.status(400).json({ error: 'Availability must include each day of the week exactly once.' });
      return;
    }
    for (const r of parsed.data.rules) {
      if (r.isActive && r.startTimeEat >= r.endTimeEat) {
        res.status(400).json({
          error: 'Each active day must have an end time later than its start time.',
        });
        return;
      }
    }
    try {
      const priestId = await getPriestIdForUser(req.dbUser!.id, req.dbUser!.role);
      const rules = await replaceAvailabilityForPriest(priestId, parsed.data.rules);
      triggerBackgroundAutoScheduleIfEnabled(priestId);
      res.json({ rules });
    } catch (error) {
      console.error('PUT /api/availability failed:', error);
      res.status(500).json({ error: 'Failed to save availability rules.' });
    }
  });

  app.get('/api/consultations/today', requireAuth, requirePriestOrAdmin, async (req: AuthRequest, res) => {
    try {
      const scheduledCount = await getPriestConsultationCountToday(req.dbUser!.id);
      res.json({ scheduledCount });
    } catch (error) {
      console.error('GET /api/consultations/today failed:', error);
      res.status(500).json({ error: 'Failed to load consultations.' });
    }
  });

  app.get(
    '/api/consultations/dashboard',
    requireAuth,
    requirePriestOrAdmin,
    async (req: AuthRequest, res) => {
      try {
        const priestId = await getPriestIdForUser(req.dbUser!.id, req.dbUser!.role);
        const dashboard = await getPriestDailyDashboard(priestId);
        res.json(dashboard);
      } catch (error) {
        console.error('GET /api/consultations/dashboard failed:', error);
        res.status(500).json({ error: 'Failed to load daily dashboard.' });
      }
    },
  );

  app.get(
    '/api/consultations/auto-schedule/settings',
    requireAuth,
    requirePriestOrAdmin,
    async (_req: AuthRequest, res) => {
      try {
        const parish = await getOrCreateParishSettings();
        res.json({
          autoScheduleEnabled: parish.autoScheduleEnabled,
          autoScheduleHorizonDays: parish.autoScheduleHorizonDays,
          autoScheduleNotifyMembers: parish.autoScheduleNotifyMembers,
          autoScheduleLastRunAt: parish.autoScheduleLastRunAt,
          autoScheduleLastScheduledCount: parish.autoScheduleLastScheduledCount,
        });
      } catch (error) {
        console.error('GET /api/consultations/auto-schedule/settings failed:', error);
        res.status(500).json({ error: 'Failed to load automatic scheduler settings.' });
      }
    },
  );

  app.patch(
    '/api/consultations/auto-schedule/settings',
    requireAuth,
    requirePriestOrAdmin,
    async (req: AuthRequest, res) => {
      const parsed = autoScheduleSettingsSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid automatic scheduler settings.' });
        return;
      }
      try {
        const updated = await updateAutoScheduleSettings(parsed.data);
        let immediateScheduledCount = 0;
        if (updated.autoScheduleEnabled) {
          const priestId = await getPriestIdForUser(req.dbUser!.id, req.dbUser!.role);
          const runRes = await runBackgroundAutoScheduleCycle({ force: false, priestId });
          immediateScheduledCount = runRes.scheduledCount;
        }
        const refreshed = await getOrCreateParishSettings();
        res.json({
          autoScheduleEnabled: refreshed.autoScheduleEnabled,
          autoScheduleHorizonDays: refreshed.autoScheduleHorizonDays,
          autoScheduleNotifyMembers: refreshed.autoScheduleNotifyMembers,
          autoScheduleLastRunAt: refreshed.autoScheduleLastRunAt,
          autoScheduleLastScheduledCount: refreshed.autoScheduleLastScheduledCount,
          immediateScheduledCount,
        });
      } catch (error) {
        console.error('PATCH /api/consultations/auto-schedule/settings failed:', error);
        res.status(500).json({ error: 'Failed to save automatic scheduler settings.' });
      }
    },
  );

  app.post(
    '/api/consultations/auto-schedule',
    requireAuth,
    requirePriestOrAdmin,
    async (req: AuthRequest, res) => {
      const parsed = autoScheduleSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid scheduling parameters.' });
        return;
      }
      try {
        const priestId = await getPriestIdForUser(req.dbUser!.id, req.dbUser!.role);
        const result = await runAutoSchedulerForPriest(
          priestId,
          parsed.data.horizonDays,
          parsed.data.defaultMode,
          parsed.data.replanPending,
        );
        await recordAutoScheduleRun(result.scheduledCount);

        // Send Telegram schedule notifications asynchronously for newly planned calls
        if (parsed.data.notifyMembers && result.sessions.length > 0) {
          void (async () => {
            for (const s of result.sessions) {
              try {
                const notifyInfo = await getConsultationWithMemberForNotify(s.id);
                if (notifyInfo?.telegramChatId) {
                  await sendConsultationNotification({
                    consultationId: notifyInfo.consultationId,
                    telegramChatId: notifyInfo.telegramChatId,
                    memberName: notifyInfo.memberName,
                    scheduledStart: new Date(notifyInfo.scheduledStart),
                    mode: notifyInfo.mode,
                    isReminder: false,
                  });
                }
              } catch (notifyErr) {
                console.error(`Auto-schedule Telegram notify failed for consultation ${s.id}:`, notifyErr);
              }
            }
          })();
        }

        res.status(201).json(result);
      } catch (error) {
        console.error('POST /api/consultations/auto-schedule failed:', error);
        res.status(500).json({ error: 'Failed to run auto-scheduler.' });
      }
    },
  );

  app.post('/api/consultations', requireAuth, requirePriestOrAdmin, async (req: AuthRequest, res) => {
    const parsed = bookConsultationSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid consultation booking payload.' });
      return;
    }
    try {
      const priestId = await getPriestIdForUser(req.dbUser!.id, req.dbUser!.role);
      const isPriestLocked =
        req.dbUser!.role === 'priest' || Boolean(parsed.data.lockByPriest);
      const result = await bookSingleConsultationForPriest({
        priestId,
        memberId: parsed.data.memberId,
        mode: parsed.data.mode,
        customStart: parsed.data.customStartIso ? new Date(parsed.data.customStartIso) : undefined,
        durationMinutes: parsed.data.durationMinutes,
        followUpNote: parsed.data.followUpNote,
        scheduledByPriest: isPriestLocked,
      });
      if ('error' in result) {
        res.status(result.status).json({ error: result.error });
        return;
      }
      void getConsultationWithMemberForNotify(result.consultation.id)
        .then((notifyInfo) => {
          if (notifyInfo?.telegramChatId) {
            return sendConsultationNotification({
              consultationId: notifyInfo.consultationId,
              telegramChatId: notifyInfo.telegramChatId,
              memberName: notifyInfo.memberName,
              scheduledStart: new Date(notifyInfo.scheduledStart),
              mode: notifyInfo.mode,
              isReminder: false,
            });
          }
          return undefined;
        })
        .catch((notifyErr) => {
          console.error('Consultation booking Telegram notify error:', notifyErr);
        });
      res.status(201).json({ consultation: result.consultation });
    } catch (error) {
      console.error('POST /api/consultations failed:', error);
      res.status(500).json({ error: 'Failed to book consultation.' });
    }
  });

  app.patch(
    '/api/consultations/:id/reschedule',
    requireAuth,
    requirePriestOrAdmin,
    async (req: AuthRequest, res) => {
      const consultationId = Number(req.params['id']);
      if (!Number.isInteger(consultationId) || consultationId <= 0) {
        res.status(400).json({ error: 'Invalid consultation ID.' });
        return;
      }
      const parsed = rescheduleConsultationSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Please select a valid date and time.' });
        return;
      }
      try {
        const priestId = await getPriestIdForUser(req.dbUser!.id, req.dbUser!.role);
        const result = await rescheduleConsultationForPriest({
          priestId,
          consultationId,
          customStart: new Date(parsed.data.customStartIso),
          durationMinutes: parsed.data.durationMinutes,
          followUpNote: parsed.data.followUpNote,
          scheduledByPriest: true,
        });
        if ('error' in result) {
          res.status(result.status).json({ error: result.error });
          return;
        }
        void getConsultationWithMemberForNotify(result.consultation.id)
          .then((notifyInfo) => {
            if (notifyInfo?.telegramChatId) {
              return sendConsultationNotification({
                consultationId: notifyInfo.consultationId,
                telegramChatId: notifyInfo.telegramChatId,
                memberName: notifyInfo.memberName,
                scheduledStart: new Date(notifyInfo.scheduledStart),
                mode: notifyInfo.mode,
                isReminder: false,
              });
            }
            return undefined;
          })
          .catch((notifyErr) => {
            console.error('Consultation reschedule Telegram notify error:', notifyErr);
          });
        res.json({ consultation: result.consultation });
      } catch (error) {
        console.error('PATCH /api/consultations/:id/reschedule failed:', error);
        res.status(500).json({ error: 'Failed to reschedule consultation.' });
      }
    },
  );

  app.patch(
    '/api/consultations/:id/outcome',
    requireAuth,
    requirePriestOrAdmin,
    async (req: AuthRequest, res) => {
      const consultationId = Number(req.params['id']);
      if (!Number.isInteger(consultationId) || consultationId <= 0) {
        res.status(400).json({ error: 'Invalid consultation ID.' });
        return;
      }
      const parsed = outcomeSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid consultation outcome.' });
        return;
      }
      try {
        const priestId = await getPriestIdForUser(req.dbUser!.id, req.dbUser!.role);
        const result = await recordConsultationOutcome(
          priestId,
          consultationId,
          parsed.data.outcome,
        );
        if (!result) {
          res.status(404).json({ error: 'Consultation not found.' });
          return;
        }
        if (parsed.data.outcome === 'completed') {
          triggerBackgroundAutoScheduleIfEnabled(priestId);
        }
        res.json(result);
      } catch (error) {
        console.error('PATCH /api/consultations/:id/outcome failed:', error);
        res.status(500).json({ error: 'Failed to record outcome.' });
      }
    },
  );

  app.patch(
    '/api/consultations/:id/confirmation',
    requireAuth,
    requirePriestOrAdmin,
    async (req: AuthRequest, res) => {
      const consultationId = Number(req.params['id']);
      if (!Number.isInteger(consultationId) || consultationId <= 0) {
        res.status(400).json({ error: 'Invalid consultation ID.' });
        return;
      }
      const parsed = confirmationSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid confirmation status.' });
        return;
      }
      try {
        const priestId = await getPriestIdForUser(req.dbUser!.id, req.dbUser!.role);
        const updated = await updateConsultationConfirmation(
          priestId,
          consultationId,
          parsed.data.confirmationStatus,
        );
        if (!updated) {
          res.status(404).json({ error: 'Consultation not found.' });
          return;
        }
        res.json({ consultation: updated });
      } catch (error) {
        console.error('PATCH /api/consultations/:id/confirmation failed:', error);
        res.status(500).json({ error: 'Failed to update confirmation status.' });
      }
    },
  );

  app.patch(
    '/api/consultations/:id/note',
    requireAuth,
    requirePriestOrAdmin,
    async (req: AuthRequest, res) => {
      const consultationId = Number(req.params['id']);
      if (!Number.isInteger(consultationId) || consultationId <= 0) {
        res.status(400).json({ error: 'Invalid consultation ID.' });
        return;
      }
      const parsed = consultationNoteSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Follow-up note must be 500 characters or less.' });
        return;
      }
      try {
        const priestId = await getPriestIdForUser(req.dbUser!.id, req.dbUser!.role);
        const updated = await updateConsultationNote(
          priestId,
          consultationId,
          parsed.data.followUpNote,
        );
        if (!updated) {
          res.status(404).json({ error: 'Consultation not found.' });
          return;
        }
        res.json({ consultation: updated });
      } catch (error) {
        console.error('PATCH /api/consultations/:id/note failed:', error);
        res.status(500).json({ error: 'Failed to save follow-up note.' });
      }
    },
  );

  app.delete(
    '/api/consultations/:id',
    requireAuth,
    requireAdmin,
    async (req: AuthRequest, res) => {
      const consultationId = Number(req.params['id']);
      if (!Number.isInteger(consultationId) || consultationId <= 0) {
        res.status(400).json({ error: 'Invalid appointment ID.' });
        return;
      }
      try {
        const deleted = await deleteConsultationById(consultationId);
        if (!deleted) {
          res.status(404).json({ error: 'Appointment not found.' });
          return;
        }
        res.json({ ok: true, deletedId: deleted.id });
      } catch (error) {
        console.error('DELETE /api/consultations/:id failed:', error);
        res.status(500).json({ error: 'Failed to delete appointment.' });
      }
    },
  );

  app.get(
    '/api/members/:id/notes',
    requireAuth,
    requirePriestOrAdmin,
    async (req: AuthRequest, res) => {
      const memberId = Number(req.params['id']);
      if (!Number.isInteger(memberId) || memberId <= 0) {
        res.status(400).json({ error: 'Invalid member ID.' });
        return;
      }
      try {
        const priestId = await getPriestIdForUser(req.dbUser!.id, req.dbUser!.role);
        const notes = await listMemberConsultationNotes(priestId, memberId);
        res.json({ notes });
      } catch (error) {
        console.error('GET /api/members/:id/notes failed:', error);
        res.status(500).json({ error: 'Failed to load follow-up notes.' });
      }
    },
  );

  // --- Phase 3: Community Contributions, Receipts, Audit Trail, Fundraising & Events ---

  app.get(
    '/api/contributions',
    requireAuth,
    requireLeaderOrAdmin,
    async (req: AuthRequest, res) => {
      const periodYear = Number(req.query['year']);
      const periodMonth = Number(req.query['month']);

      if (
        !Number.isInteger(periodYear) ||
        !Number.isInteger(periodMonth) ||
        periodMonth < 1 ||
        periodMonth > 13
      ) {
        res.status(400).json({ error: 'Provide valid Ethiopian year and month (1-13).' });
        return;
      }

      try {
        const data = await getGroupContributionsWorkspace({
          periodYear,
          periodMonth,
        });
        res.json(data);
      } catch (error) {
        console.error('GET /api/contributions failed:', error);
        res.status(500).json({ error: 'Failed to load contributions.' });
      }
    },
  );

  app.post(
    '/api/contributions',
    requireAuth,
    requireLeaderOrAdmin,
    async (req: AuthRequest, res) => {
      const parsed = recordContributionSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid contribution entry or receipt image.' });
        return;
      }

      try {
        const paymentDate = parsed.data.paymentDateIso
          ? new Date(parsed.data.paymentDateIso)
          : new Date();
        const result = await recordContributionWithAudit({
          actorUserId: req.dbUser!.id,
          groupId: parsed.data.groupId ?? null,
          memberId: parsed.data.memberId,
          periodYear: parsed.data.periodYear,
          periodMonth: parsed.data.periodMonth,
          amountEtb: parsed.data.amountEtb,
          paymentDate: Number.isNaN(paymentDate.getTime()) ? new Date() : paymentDate,
          paymentMethod: parsed.data.paymentMethod,
          transactionReference: parsed.data.transactionReference,
          receiptImageUrl: parsed.data.receiptImageUrl || null,
          markVerifiedImmediately: parsed.data.markVerifiedImmediately,
        });
        if ('error' in result) {
          res.status(result.status).json({ error: result.error });
          return;
        }
        res.status(201).json({ contribution: result.contribution });
      } catch (error) {
        console.error('POST /api/contributions failed:', error);
        res.status(500).json({ error: 'Failed to save contribution.' });
      }
    },
  );

  app.patch(
    '/api/contributions/:id/verify',
    requireAuth,
    requireLeaderOrAdmin,
    async (req: AuthRequest, res) => {
      const contributionId = Number(req.params['id']);
      if (!Number.isInteger(contributionId) || contributionId <= 0) {
        res.status(400).json({ error: 'Invalid contribution ID.' });
        return;
      }
      const parsed = verifyContributionSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid verification action.' });
        return;
      }
      try {
        const result = await verifyOrRejectContribution({
          actorUserId: req.dbUser!.id,
          role: req.dbUser!.role,
          contributionId,
          newStatus: parsed.data.status,
          details: parsed.data.details,
        });
        if ('error' in result) {
          res.status(result.status).json({ error: result.error });
          return;
        }
        res.json({ contribution: result.contribution });
      } catch (error) {
        console.error('PATCH /api/contributions/:id/verify failed:', error);
        res.status(500).json({ error: 'Failed to update contribution status.' });
      }
    },
  );

  const handleMemberOptOutPatch = async (req: AuthRequest, res: express.Response) => {
    const memberId = Number(req.params['memberId']);
    if (!Number.isInteger(memberId) || memberId <= 0) {
      res.status(400).json({ error: 'Invalid member ID.' });
      return;
    }
    const parsed = optOutSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid opt-out flag.' });
      return;
    }
    try {
      const result = await toggleMemberContributionOptOut({
        actorUserId: req.dbUser!.id,
        role: req.dbUser!.role,
        memberId,
        optOut: parsed.data.optOut,
      });
      if ('error' in result) {
        res.status(result.status).json({ error: result.error });
        return;
      }
      res.json({ member: result.member });
    } catch (error) {
      console.error('PATCH opt-out failed:', error);
      res.status(500).json({ error: 'Failed to update opt-out preference.' });
    }
  };

  app.patch(
    '/api/members/:memberId/opt-out',
    requireAuth,
    requireLeaderOrAdmin,
    handleMemberOptOutPatch,
  );

  app.patch(
    '/api/groups/:groupId/members/:memberId/opt-out',
    requireAuth,
    requireLeaderOrAdmin,
    handleMemberOptOutPatch,
  );

  app.post(
    '/api/contributions/remind-pending',
    requireAuth,
    requireLeaderOrAdmin,
    async (req: AuthRequest, res) => {
      const parsed = bulkRemindSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Provide valid month and reminder text.' });
        return;
      }
      try {
        const result = await queueUnpaidContributionReminders({
          actorUserId: req.dbUser!.id,
          periodYear: parsed.data.periodYear,
          periodMonth: parsed.data.periodMonth,
          customMessage: parsed.data.customMessage,
        });
        const dispatchResult = await dispatchDueMessagesAndReminders();
        res.status(201).json({ ...result, dispatchResult });
      } catch (error) {
        console.error('POST /api/contributions/remind-pending failed:', error);
        res.status(500).json({ error: 'Failed to queue reminders.' });
      }
    },
  );

  app.get(
    '/api/approvals/pending',
    requireAuth,
    requirePriestOrAdmin,
    async (req: AuthRequest, res) => {
      try {
        const data = await listPendingApprovalsForReviewer(req.dbUser!.role);
        res.json(data);
      } catch (error) {
        console.error('GET /api/approvals/pending failed:', error);
        res.status(500).json({ error: 'Failed to load pending approvals.' });
      }
    },
  );

  // --- In-App Staff Alerts (Priest, Organizers & Admin) ---

  app.get('/api/alerts', requireAuth, requireStaff, async (req: AuthRequest, res) => {
    try {
      const data = await listStaffAlertsForUser(req.dbUser!.id, 30);
      res.json(data);
    } catch (error) {
      console.error('GET /api/alerts failed:', error);
      res.status(500).json({ error: 'Failed to load alerts.' });
    }
  });

  app.post('/api/alerts/read-all', requireAuth, requireStaff, async (req: AuthRequest, res) => {
    try {
      const result = await markAllStaffAlertsRead(req.dbUser!.id);
      res.json(result);
    } catch (error) {
      console.error('POST /api/alerts/read-all failed:', error);
      res.status(500).json({ error: 'Failed to mark alerts as read.' });
    }
  });

  app.post('/api/alerts/:id/read', requireAuth, requireStaff, async (req: AuthRequest, res) => {
    const alertId = Number(req.params['id']);
    if (!Number.isInteger(alertId) || alertId <= 0) {
      res.status(400).json({ error: 'Invalid alert ID.' });
      return;
    }
    try {
      const result = await markStaffAlertRead(req.dbUser!.id, alertId);
      if (!result.ok) {
        res.status(result.status).json({ error: result.error });
        return;
      }
      res.json({ ok: true });
    } catch (error) {
      console.error('POST /api/alerts/:id/read failed:', error);
      res.status(500).json({ error: 'Failed to update alert status.' });
    }
  });

  app.get('/api/campaigns', requireAuth, requireStaff, async (req: AuthRequest, res) => {
    try {
      const list = await listCampaignsForUser(req.dbUser!.id, req.dbUser!.role);
      res.json({ campaigns: list });
    } catch (error) {
      console.error('GET /api/campaigns failed:', error);
      res.status(500).json({ error: 'Failed to load fundraising campaigns.' });
    }
  });

  app.post('/api/campaigns', requireAuth, requireStaff, async (req: AuthRequest, res) => {
    const parsed = createCampaignSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Please complete all required campaign fields.' });
      return;
    }
    const start = new Date(parsed.data.startDateIso);
    const end = new Date(parsed.data.endDateIso);
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
      res.status(400).json({ error: 'Invalid campaign start or end date.' });
      return;
    }
    if (end.getTime() < start.getTime()) {
      res.status(400).json({ error: 'Campaign end date must be on or after the start date.' });
      return;
    }
    try {
      const result = await createCampaign({
        actorUserId: req.dbUser!.id,
        role: req.dbUser!.role,
        eventId: parsed.data.eventId ?? null,
        titleEn: parsed.data.titleEn,
        titleAm: parsed.data.titleAm,
        description: parsed.data.description,
        beneficiary: parsed.data.beneficiary,
        targetAmountEtb: parsed.data.targetAmountEtb,
        startDate: start,
        endDate: end,
        paymentInstructions: parsed.data.paymentInstructions,
        mediaUrls: parsed.data.mediaUrls.filter(Boolean),
      });
      if ('error' in result) {
        res.status(result.status).json({ error: result.error });
        return;
      }

      // Notify Priest privately on Telegram to confirm before anything is sent to members
      void (async () => {
        try {
          if (!getTelegramBotInstance() && process.env['TELEGRAM_BOT_TOKEN']?.trim()) {
            await initializeTelegramBot();
          }
          const priestChats = await listPriestApprovalTelegramChatIds();
          await sendPriestPendingCampaignApproval(
            priestChats,
            result.campaign,
            req.dbUser!.displayName || req.dbUser!.phone || 'Staff',
          );
        } catch (notifyErr) {
          console.warn('Pending campaign priest notification error:', notifyErr);
        }
      })();

      res.status(201).json({ campaign: result.campaign });
    } catch (error) {
      console.error('POST /api/campaigns failed:', error);
      res.status(500).json({ error: 'Failed to create campaign.' });
    }
  });

  app.patch(
    '/api/campaigns/:id',
    requireAuth,
    requireStaff,
    async (req: AuthRequest, res) => {
      const campaignId = Number(req.params['id']);
      if (!Number.isInteger(campaignId) || campaignId <= 0) {
        res.status(400).json({ error: 'Invalid campaign ID.' });
        return;
      }
      const parsed = updateCampaignSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid campaign update fields.' });
        return;
      }
      try {
        const result = await updateCampaign({
          actorUserId: req.dbUser!.id,
          role: req.dbUser!.role,
          campaignId,
          addCollectedEtb: parsed.data.addCollectedEtb,
          approvalStatus: parsed.data.approvalStatus,
          expenditureReport: parsed.data.expenditureReport,
          mediaUrls: parsed.data.mediaUrls,
        });
        if ('error' in result) {
          res.status(result.status).json({ error: result.error });
          return;
        }

        let dispatchResult = null;
        if (
          parsed.data.approvalStatus === 'approved' &&
          result.previousStatus !== 'approved' &&
          parsed.data.publishToTelegram !== false
        ) {
          await queueCampaignAnnouncement({
            actorUserId: req.dbUser!.id,
            role: req.dbUser!.role,
            campaignId: result.campaign.id,
            bodyText: buildCampaignTelegramPostText(result.campaign),
          });
          dispatchResult = await dispatchDueMessagesAndReminders();
        }

        res.json({ campaign: result.campaign, dispatchResult });
      } catch (error) {
        console.error('PATCH /api/campaigns/:id failed:', error);
        res.status(500).json({ error: 'Failed to update campaign.' });
      }
    },
  );

  app.delete(
    '/api/campaigns/:id',
    requireAuth,
    requireAdmin,
    async (req: AuthRequest, res) => {
      const campaignId = Number(req.params['id']);
      if (!Number.isInteger(campaignId) || campaignId <= 0) {
        res.status(400).json({ error: 'Invalid campaign ID.' });
        return;
      }
      try {
        const result = await deleteCampaignByAdmin(campaignId);
        if (!result.deleted) {
          res.status(result.status).json({ error: result.error });
          return;
        }
        res.json({ ok: true, deletedCampaignId: result.campaignId });
      } catch (error) {
        console.error('DELETE /api/campaigns/:id failed:', error);
        res.status(500).json({ error: 'Failed to delete fundraising campaign.' });
      }
    },
  );

  app.post(
    '/api/campaigns/:id/announce',
    requireAuth,
    requireStaff,
    async (req: AuthRequest, res) => {
      const campaignId = Number(req.params['id']);
      if (!Number.isInteger(campaignId) || campaignId <= 0) {
        res.status(400).json({ error: 'Invalid campaign ID.' });
        return;
      }
      const parsed = campaignAnnounceSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Please enter a valid announcement message.' });
        return;
      }
      try {
        const result = await queueCampaignAnnouncement({
          actorUserId: req.dbUser!.id,
          role: req.dbUser!.role,
          campaignId,
          bodyText: parsed.data.bodyText,
        });
        if ('error' in result) {
          res.status(result.status).json({ error: result.error });
          return;
        }
        const dispatchResult = await dispatchDueMessagesAndReminders();
        res.status(201).json({ message: result.message, dispatchResult });
      } catch (error) {
        console.error('POST /api/campaigns/:id/announce failed:', error);
        res.status(500).json({ error: 'Failed to notify members.' });
      }
    },
  );

  app.get('/api/events', requireAuth, requireStaff, async (req: AuthRequest, res) => {
    try {
      const list = await listEventsForUser(req.dbUser!.id, req.dbUser!.role);
      res.json({ events: list });
    } catch (error) {
      console.error('GET /api/events failed:', error);
      res.status(500).json({ error: 'Failed to load events.' });
    }
  });

  app.post('/api/events', requireAuth, requireStaff, async (req: AuthRequest, res) => {
    const parsed = createEventSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Please complete required event details.' });
      return;
    }
    const startsAt = new Date(parsed.data.startsAtIso);
    const endsAt = parsed.data.endsAtIso ? new Date(parsed.data.endsAtIso) : null;
    if (Number.isNaN(startsAt.getTime())) {
      res.status(400).json({ error: 'Invalid event date/time.' });
      return;
    }
    if (endsAt && !Number.isNaN(endsAt.getTime()) && endsAt.getTime() < startsAt.getTime()) {
      res.status(400).json({ error: 'Event end time must be on or after the start time.' });
      return;
    }
    try {
      const result = await createEvent({
        actorUserId: req.dbUser!.id,
        role: req.dbUser!.role,
        titleEn: parsed.data.titleEn,
        titleAm: parsed.data.titleAm,
        description: parsed.data.description,
        location: parsed.data.location,
        startsAt,
        endsAt: endsAt && !Number.isNaN(endsAt.getTime()) ? endsAt : null,
        documentUrls: parsed.data.documentUrls.filter(Boolean),
      });
      if ('error' in result) {
        res.status(result.status).json({ error: result.error });
        return;
      }

      // Every newly created event waits in 'pending' until confirmed by the Priest (pop-up or Telegram).
      // Notify the Priest privately on Telegram right away; do NOT broadcast to members until approved.
      void (async () => {
        try {
          if (!getTelegramBotInstance() && process.env['TELEGRAM_BOT_TOKEN']?.trim()) {
            await initializeTelegramBot();
          }
          const priestChats = await listPriestApprovalTelegramChatIds();
          await sendPriestPendingEventApproval(
            priestChats,
            result.event,
            req.dbUser!.displayName || req.dbUser!.phone || 'Staff',
          );
        } catch (notifyErr) {
          console.warn('Pending event priest notification error:', notifyErr);
        }
      })();

      res.status(201).json({ event: result.event, dispatchResult: null });
    } catch (error) {
      console.error('POST /api/events failed:', error);
      res.status(500).json({ error: 'Failed to create event.' });
    }
  });

  app.patch(
    '/api/events/:id/approval',
    requireAuth,
    requirePriestOrAdmin,
    async (req: AuthRequest, res) => {
      const eventId = Number(req.params['id']);
      if (!Number.isInteger(eventId) || eventId <= 0) {
        res.status(400).json({ error: 'Invalid event ID.' });
        return;
      }
      const parsed = eventApprovalSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid event approval status.' });
        return;
      }
      try {
        const result = await updateEventApproval({
          actorUserId: req.dbUser!.id,
          role: req.dbUser!.role,
          eventId,
          approvalStatus: parsed.data.approvalStatus,
        });
        if ('error' in result) {
          res.status(result.status).json({ error: result.error });
          return;
        }

        let dispatchResult = null;
        if (
          parsed.data.approvalStatus === 'approved' &&
          result.previousStatus !== 'approved' &&
          parsed.data.publishToTelegram !== false
        ) {
          await queueEventReminder({
            actorUserId: req.dbUser!.id,
            role: req.dbUser!.role,
            eventId: result.event.id,
            bodyText: buildEventTelegramPostText(result.event),
          });
          dispatchResult = await dispatchDueMessagesAndReminders();
        }

        res.json({ event: result.event, dispatchResult });
      } catch (error) {
        console.error('PATCH /api/events/:id/approval failed:', error);
        res.status(500).json({ error: 'Failed to update event approval.' });
      }
    },
  );

  app.delete(
    '/api/events/:id',
    requireAuth,
    requireAdmin,
    async (req: AuthRequest, res) => {
      const eventId = Number(req.params['id']);
      if (!Number.isInteger(eventId) || eventId <= 0) {
        res.status(400).json({ error: 'Invalid event ID.' });
        return;
      }
      try {
        const result = await deleteEventByAdmin(eventId);
        if (!result.deleted) {
          res.status(result.status).json({ error: result.error });
          return;
        }
        res.json({ ok: true, deletedEventId: result.eventId });
      } catch (error) {
        console.error('DELETE /api/events/:id failed:', error);
        res.status(500).json({ error: 'Failed to delete event.' });
      }
    },
  );

  app.get(
    '/api/events/:id/roster',
    requireAuth,
    requireStaff,
    async (req: AuthRequest, res) => {
      const eventId = Number(req.params['id']);
      if (!Number.isInteger(eventId) || eventId <= 0) {
        res.status(400).json({ error: 'Invalid event ID.' });
        return;
      }
      try {
        const result = await getEventRosterForUser({
          actorUserId: req.dbUser!.id,
          role: req.dbUser!.role,
          eventId,
        });
        if ('error' in result) {
          res.status(result.status).json({ error: result.error });
          return;
        }
        res.json({ event: result.event, roster: result.roster });
      } catch (error) {
        console.error('GET /api/events/:id/roster failed:', error);
        res.status(500).json({ error: 'Failed to load event roster.' });
      }
    },
  );

  app.get(
    '/api/events/:id/engagement',
    requireAuth,
    requireStaff,
    async (req: AuthRequest, res) => {
      const eventId = Number(req.params['id']);
      if (!Number.isInteger(eventId) || eventId <= 0) {
        res.status(400).json({ error: 'Invalid event ID.' });
        return;
      }
      try {
        const result = await getEventEngagementForStaff({
          actorUserId: req.dbUser!.id,
          role: req.dbUser!.role,
          eventId,
        });
        if ('error' in result && result.error) {
          res.status(result.status ?? 400).json({ error: result.error });
          return;
        }
        res.json(result);
      } catch (error) {
        console.error('GET /api/events/:id/engagement failed:', error);
        res.status(500).json({ error: 'Failed to load event likes and comments.' });
      }
    },
  );

  app.post(
    '/api/events/:id/rsvp',
    requireAuth,
    requireStaff,
    async (req: AuthRequest, res) => {
      const eventId = Number(req.params['id']);
      if (!Number.isInteger(eventId) || eventId <= 0) {
        res.status(400).json({ error: 'Invalid event ID.' });
        return;
      }
      const parsed = eventRsvpSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid RSVP payload.' });
        return;
      }
      try {
        const result = await upsertEventRsvp({
          actorUserId: req.dbUser!.id,
          role: req.dbUser!.role,
          eventId,
          memberId: parsed.data.memberId,
          rsvpStatus: parsed.data.rsvpStatus,
          volunteerRole: parsed.data.volunteerRole,
        });
        if ('error' in result) {
          res.status(result.status).json({ error: result.error });
          return;
        }
        res.json({ rsvp: result.rsvp });
      } catch (error) {
        console.error('POST /api/events/:id/rsvp failed:', error);
        res.status(500).json({ error: 'Failed to save RSVP.' });
      }
    },
  );

  app.post(
    '/api/events/:id/remind',
    requireAuth,
    requireStaff,
    async (req: AuthRequest, res) => {
      const eventId = Number(req.params['id']);
      if (!Number.isInteger(eventId) || eventId <= 0) {
        res.status(400).json({ error: 'Invalid event ID.' });
        return;
      }
      const parsed = eventRemindSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Please enter a reminder message.' });
        return;
      }
      try {
        const result = await queueEventReminder({
          actorUserId: req.dbUser!.id,
          role: req.dbUser!.role,
          eventId,
          bodyText: parsed.data.bodyText,
        });
        if ('error' in result) {
          res.status(result.status).json({ error: result.error });
          return;
        }
        const dispatchResult = await dispatchDueMessagesAndReminders();
        res.status(201).json({ message: result.message, dispatchResult });
      } catch (error) {
        console.error('POST /api/events/:id/remind failed:', error);
        res.status(500).json({ error: 'Failed to queue event reminder.' });
      }
    },
  );

  // --- Phase 4: Telegram Bot Webhook, Messaging Hub, Dispatcher & Priest Morning Briefing ---

  app.post('/api/telegram/webhook', async (req, res) => {
    if (!getTelegramBotInstance() && process.env['TELEGRAM_BOT_TOKEN']?.trim()) {
      await initializeTelegramBot();
    }
    const bot = getTelegramBotInstance();
    const expectedSecret = getEffectiveWebhookSecret();
    if (!bot || !expectedSecret) {
      res.status(503).json({
        error: 'Telegram webhook is unavailable: TELEGRAM_BOT_TOKEN is not configured.',
      });
      return;
    }

    const headerSecret = req.header('x-telegram-bot-api-secret-token') ?? '';
    const expectedBuf = Buffer.from(expectedSecret, 'utf8');
    const actualBuf = Buffer.from(headerSecret, 'utf8');
    if (
      expectedBuf.length !== actualBuf.length ||
      !crypto.timingSafeEqual(expectedBuf, actualBuf)
    ) {
      res.status(401).json({ error: 'Invalid webhook secret.' });
      return;
    }

    try {
      await bot.handleUpdate(req.body);
      res.status(200).json({ ok: true });
    } catch (error) {
      const dbErr = formatDatabaseError(error);
      if (dbErr.isDatabaseError) {
        console.error('POST /api/telegram/webhook DB error:', dbErr.logDetail);
        res.status(dbErr.status).json({ error: dbErr.clientMessage });
        return;
      }
      console.error('POST /api/telegram/webhook error:', sanitizeTelegramError(error));
      res.status(500).json({ error: 'Internal webhook error.' });
    }
  });

  app.get(
    '/api/messaging/workspace',
    requireAuth,
    requireStaff,
    async (req: AuthRequest, res) => {
      try {
        const [messages, recipients, campaigns, eventsList, directory, publicMessages] =
          await Promise.all([
            listMessagesForUser(req.dbUser!.id, req.dbUser!.role),
            listRecipientMembersForUser(req.dbUser!.id, req.dbUser!.role),
            listCampaignsForUser(req.dbUser!.id, req.dbUser!.role),
            listEventsForUser(req.dbUser!.id, req.dbUser!.role),
            listPublicMessageDirectory({ kind: 'user', id: req.dbUser!.id }),
            listPublicCommunityMessages(60),
          ]);
        const linkedCount = recipients.filter((r) => r.hasTelegram).length;
        res.json({
          botStatus: getTelegramBotStatus(),
          linkedMembersCount: linkedCount,
          totalMembersCount: recipients.length,
          messages,
          recipients,
          directory,
          publicMessages,
          campaigns,
          events: eventsList,
        });
      } catch (error) {
        console.error('GET /api/messaging/workspace failed:', error);
        res.status(500).json({ error: 'Failed to load messaging workspace.' });
      }
    },
  );

  app.post(
    '/api/messaging/messages',
    requireAuth,
    requireStaff,
    async (req: AuthRequest, res) => {
      const parsed = createMessageSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Please complete the message text and recipient.' });
        return;
      }

      const senderName = req.dbUser!.displayName || req.dbUser!.phone || 'Staff';
      const senderRole =
        req.dbUser!.role === 'admin' || req.dbUser!.role === 'priest'
          ? req.dbUser!.role
          : 'group_leader';

      // Immediate public message: store in unified community_messages board AND broadcast to all linked Telegram users
      if (parsed.data.messageType === 'announcement' && parsed.data.sendNow) {
        try {
          const pubRes = await createPublicCommunityMessage({
            senderKind: 'user',
            senderId: req.dbUser!.id,
            senderName,
            senderRole,
            body: parsed.data.bodyText,
          });
          if ('error' in pubRes) {
            res.status(pubRes.status ?? 400).json({ error: pubRes.error });
            return;
          }
          const delivery = await broadcastPublicCommunityMessageToTelegram({
            recipientChatIds: pubRes.recipientChatIds,
            senderKind: 'user',
            senderId: req.dbUser!.id,
            senderName,
            senderRole,
            body: pubRes.message.body,
          });
          await markCommunityMessageDeliveredCount(pubRes.message.id, delivery.sent);
          res.status(201).json({
            publicMessage: { ...pubRes.message, deliveredCount: delivery.sent },
            dispatchResult: {
              botConfigured: getTelegramBotStatus().configured,
              recipientsDelivered: delivery.sent,
              failedDeliveries: delivery.failed,
            },
          });
          return;
        } catch (error) {
          console.error('POST /api/messaging/messages (public) failed:', error);
          res.status(500).json({ error: 'Failed to post public message.' });
          return;
        }
      }

      // Immediate private message: save in unified 1-to-1 private history AND send on Telegram with 1-tap reply
      if (
        parsed.data.messageType === 'private' &&
        parsed.data.sendNow &&
        (parsed.data.targetMemberId || parsed.data.targetUserId)
      ) {
        try {
          const recipientKind: MessageParticipantKind = parsed.data.targetMemberId
            ? 'member'
            : 'user';
          const recipientId = (parsed.data.targetMemberId ?? parsed.data.targetUserId)!;
          const pmRes = await createPrivateCommunityMessage({
            senderKind: 'user',
            senderId: req.dbUser!.id,
            senderName,
            senderRole,
            recipientKind,
            recipientId,
            body: parsed.data.bodyText,
          });
          if ('error' in pmRes) {
            res.status(pmRes.status ?? 400).json({ error: pmRes.error });
            return;
          }
          let delivered = 0;
          if (pmRes.recipientChatId) {
            const sent = await sendPrivateCommunityMessageToTelegram({
              recipientChatId: pmRes.recipientChatId,
              senderKind: 'user',
              senderId: req.dbUser!.id,
              senderName,
              senderRole,
              body: pmRes.message.body,
            });
            if (sent.ok) {
              delivered = 1;
              await markCommunityMessageDeliveredCount(pmRes.message.id, 1);
            }
          }
          res.status(201).json({
            privateMessage: { ...pmRes.message, deliveredCount: delivered },
            dispatchResult: {
              botConfigured: getTelegramBotStatus().configured,
              recipientsDelivered: delivered,
            },
          });
          return;
        } catch (error) {
          console.error('POST /api/messaging/messages (private) failed:', error);
          res.status(500).json({ error: 'Failed to send private message.' });
          return;
        }
      }

      let scheduledFor = new Date();
      if (!parsed.data.sendNow && parsed.data.scheduledForIso) {
        const dt = new Date(parsed.data.scheduledForIso);
        if (Number.isNaN(dt.getTime())) {
          res.status(400).json({ error: 'Invalid scheduled date/time.' });
          return;
        }
        scheduledFor = dt;
      }

      try {
        const result = await createScheduledMessageForUser({
          actorUserId: req.dbUser!.id,
          role: req.dbUser!.role,
          messageType: parsed.data.messageType,
          groupId: parsed.data.groupId,
          targetMemberId: parsed.data.targetMemberId,
          targetUserId: parsed.data.targetUserId,
          campaignId: parsed.data.campaignId,
          eventId: parsed.data.eventId,
          bodyText: parsed.data.bodyText,
          scheduledFor,
        });

        if ('error' in result && result.error) {
          res.status(result.status ?? 400).json({ error: result.error });
          return;
        }

        let dispatchResult = null;
        if (parsed.data.sendNow) {
          dispatchResult = await dispatchDueMessagesAndReminders();
        }

        res.status(201).json({ message: result.message, dispatchResult });
      } catch (error) {
        console.error('POST /api/messaging/messages failed:', error);
        res.status(500).json({ error: 'Failed to create scheduled message.' });
      }
    },
  );

  app.delete(
    '/api/messaging/messages/:id',
    requireAuth,
    requireStaff,
    async (req: AuthRequest, res) => {
      const messageId = Number(req.params['id']);
      if (!Number.isInteger(messageId) || messageId <= 0) {
        res.status(400).json({ error: 'Invalid message ID.' });
        return;
      }
      try {
        const result = await cancelScheduledMessageForUser(
          req.dbUser!.id,
          req.dbUser!.role,
          messageId,
        );
        if ('error' in result && result.error) {
          res.status(result.status ?? 400).json({ error: result.error });
          return;
        }
        res.json({ message: result.message });
      } catch (error) {
        console.error('DELETE /api/messaging/messages/:id failed:', error);
        res.status(500).json({ error: 'Failed to cancel message.' });
      }
    },
  );

  // Unified Community Public & Private Messaging Endpoints (All Staff <-> Selected Member / Organizer / Priest / Public)
  app.get(
    '/api/community-messages/directory',
    requireAuth,
    requireStaff,
    async (req: AuthRequest, res) => {
      try {
        const directory = await listPublicMessageDirectory({ kind: 'user', id: req.dbUser!.id });
        res.json({ directory });
      } catch (error) {
        console.error('GET /api/community-messages/directory failed:', error);
        res.status(500).json({ error: 'Failed to load recipient directory.' });
      }
    },
  );

  app.get(
    '/api/community-messages/public',
    requireAuth,
    requireStaff,
    async (_req: AuthRequest, res) => {
      try {
        const messages = await listPublicCommunityMessages(80);
        res.json({ messages });
      } catch (error) {
        console.error('GET /api/community-messages/public failed:', error);
        res.status(500).json({ error: 'Failed to load public messages.' });
      }
    },
  );

  app.post(
    '/api/community-messages/public',
    requireAuth,
    requireStaff,
    async (req: AuthRequest, res) => {
      const parsed = createCommunityPublicMessageSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Please enter a message (2 to 1500 characters).' });
        return;
      }
      try {
        const senderName = req.dbUser!.displayName || req.dbUser!.phone || 'Staff';
        const senderRole =
          req.dbUser!.role === 'admin' || req.dbUser!.role === 'priest'
            ? req.dbUser!.role
            : 'group_leader';
        const created = await createPublicCommunityMessage({
          senderKind: 'user',
          senderId: req.dbUser!.id,
          senderName,
          senderRole,
          body: parsed.data.body,
        });
        if ('error' in created) {
          res.status(created.status ?? 400).json({ error: created.error });
          return;
        }
        const delivery = await broadcastPublicCommunityMessageToTelegram({
          recipientChatIds: created.recipientChatIds,
          senderKind: 'user',
          senderId: req.dbUser!.id,
          senderName,
          senderRole,
          body: created.message.body,
        });
        await markCommunityMessageDeliveredCount(created.message.id, delivery.sent);
        res.status(201).json({
          message: { ...created.message, deliveredCount: delivery.sent },
          deliveredCount: delivery.sent,
          failedCount: delivery.failed,
        });
      } catch (error) {
        console.error('POST /api/community-messages/public failed:', error);
        res.status(500).json({ error: 'Failed to post public message.' });
      }
    },
  );

  app.get(
    '/api/community-messages/private/threads',
    requireAuth,
    requireStaff,
    async (req: AuthRequest, res) => {
      try {
        const [threads, directory] = await Promise.all([
          listPrivateCommunityThreadsForStaff(req.dbUser!.id, req.dbUser!.role),
          listPublicMessageDirectory({ kind: 'user', id: req.dbUser!.id }),
        ]);
        res.json({ threads, directory, botStatus: getTelegramBotStatus() });
      } catch (error) {
        console.error('GET /api/community-messages/private/threads failed:', error);
        res.status(500).json({ error: 'Failed to load private conversations.' });
      }
    },
  );

  app.get(
    '/api/community-messages/private/:peerKind/:peerId',
    requireAuth,
    requireStaff,
    async (req: AuthRequest, res) => {
      const peerKind = req.params['peerKind'];
      const peerId = Number(req.params['peerId']);
      if (
        (peerKind !== 'member' && peerKind !== 'user') ||
        !Number.isInteger(peerId) ||
        peerId <= 0
      ) {
        res.status(400).json({ error: 'Invalid conversation recipient.' });
        return;
      }
      try {
        const data = await getPrivateCommunityMessagesForStaff({
          actorUserId: req.dbUser!.id,
          peerKind: peerKind as MessageParticipantKind,
          peerId,
        });
        res.json(data);
      } catch (error) {
        console.error('GET /api/community-messages/private/:peerKind/:peerId failed:', error);
        res.status(500).json({ error: 'Failed to load private conversation.' });
      }
    },
  );

  app.post(
    '/api/community-messages/private',
    requireAuth,
    requireStaff,
    async (req: AuthRequest, res) => {
      const parsed = createCommunityPrivateMessageSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Please select a recipient and write your message.' });
        return;
      }
      try {
        const senderName = req.dbUser!.displayName || req.dbUser!.phone || 'Staff';
        const senderRole =
          req.dbUser!.role === 'admin' || req.dbUser!.role === 'priest'
            ? req.dbUser!.role
            : 'group_leader';

        const created = await createPrivateCommunityMessage({
          senderKind: 'user',
          senderId: req.dbUser!.id,
          senderName,
          senderRole,
          recipientKind: parsed.data.recipientKind,
          recipientId: parsed.data.recipientId,
          body: parsed.data.body,
        });
        if ('error' in created) {
          res.status(created.status ?? 400).json({ error: created.error });
          return;
        }

        let delivered = false;
        let deliveryError: string | undefined;
        if (created.recipientChatId) {
          const sent = await sendPrivateCommunityMessageToTelegram({
            recipientChatId: created.recipientChatId,
            senderKind: 'user',
            senderId: req.dbUser!.id,
            senderName,
            senderRole,
            body: created.message.body,
          });
          delivered = sent.ok;
          deliveryError = sent.error;
          if (delivered) {
            await markCommunityMessageDeliveredCount(created.message.id, 1);
          }
        } else {
          deliveryError =
            created.recipient.kind === 'user'
              ? 'Delivered to their app inbox (Telegram not linked yet).'
              : 'Saved in history (member has not linked Telegram yet).';
        }

        res.status(201).json({
          message: { ...created.message, deliveredViaTelegram: delivered },
          delivered,
          deliveryError,
        });
      } catch (error) {
        console.error('POST /api/community-messages/private failed:', error);
        res.status(500).json({ error: 'Failed to send private message.' });
      }
    },
  );

  app.post(
    '/api/messaging/dispatch-now',
    requireAuth,
    requireLeaderOrAdmin,
    async (_req: AuthRequest, res) => {
      try {
        const [result, prayerRes] = await Promise.all([
          dispatchDueMessagesAndReminders(),
          dispatchDuePrayerRemindersIfNeeded(),
        ]);
        res.json({
          ...result,
          prayersDispatched: prayerRes.prayersDispatched,
        });
      } catch (error) {
        console.error('POST /api/messaging/dispatch-now failed:', error);
        res.status(500).json({ error: 'Failed to run dispatcher.' });
      }
    },
  );

  // Megabe Aelaf & Admin Morning Briefing Configuration & Trigger
  app.get('/api/priest/briefing', requireAuth, requirePriestOrAdmin, async (req: AuthRequest, res) => {
    try {
      const config = await getPriestTelegramConfig(req.dbUser!.id, req.dbUser!.role);
      const previewText = await buildPriestMorningBriefingText(config.priestId);
      res.json({
        telegramChatId: config.telegramChatId,
        morningBriefingHourEat: config.morningBriefingHourEat,
        previewText,
      });
    } catch (error) {
      console.error('GET /api/priest/briefing failed:', error);
      res.status(500).json({ error: 'Failed to load Megabe Aelaf morning briefing.' });
    }
  });

  app.patch('/api/priest/telegram', requireAuth, requirePriestOrAdmin, async (req: AuthRequest, res) => {
    const parsed = priestTelegramSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Please provide a numeric Telegram Chat ID and valid hour (4-11 EAT).' });
      return;
    }
    try {
      const updated = await updatePriestTelegramConfig(
        req.dbUser!.id,
        parsed.data.telegramChatId,
        parsed.data.morningBriefingHourEat,
        req.dbUser!.role,
      );
      res.json({
        telegramChatId: updated.telegramChatId,
        morningBriefingHourEat: updated.morningBriefingHourEat,
      });
    } catch (error) {
      console.error('PATCH /api/priest/telegram failed:', error);
      res.status(500).json({ error: 'Failed to update Megabe Aelaf Telegram settings.' });
    }
  });

  app.post(
    '/api/priest/briefing/send-now',
    requireAuth,
    requirePriestOrAdmin,
    async (req: AuthRequest, res) => {
      try {
        const config = await getPriestTelegramConfig(req.dbUser!.id, req.dbUser!.role);
        if (!config.telegramChatId) {
          res.status(400).json({
            error: 'Please save your Telegram Chat ID first (send /myid to your bot to get it).',
          });
          return;
        }
        const status = getTelegramBotStatus();
        if (!status.configured) {
          res.status(503).json({
            error: 'TELEGRAM_BOT_TOKEN is not configured yet. Add your free @BotFather token in Secrets.',
          });
          return;
        }
        const previewText = await buildPriestMorningBriefingText(config.priestId, {
          escapeMarkdown: true,
        });
        const delivery = await sendTelegramText(config.telegramChatId, previewText);
        if (!delivery.ok) {
          res.status(502).json({ error: delivery.error ?? 'Failed to deliver Telegram briefing.' });
          return;
        }
        res.json({ ok: true });
      } catch (error) {
        console.error('POST /api/priest/briefing/send-now failed:', error);
        res.status(500).json({ error: 'Failed to send morning briefing.' });
      }
    },
  );

  // --- Daily Ethiopian Orthodox 7-Hour Prayer Auto-Reminders ---

  app.get('/api/prayers', requireAuth, requireStaff, async (_req: AuthRequest, res) => {
    try {
      const prayers = await ensureDefaultPrayerReminders();
      res.json({ prayers });
    } catch (error) {
      console.error('GET /api/prayers failed:', error);
      res.status(500).json({ error: 'Failed to load daily prayer schedule.' });
    }
  });

  app.patch('/api/prayers/:id', requireAuth, requireAdmin, async (req: AuthRequest, res) => {
    const prayerId = Number(req.params['id']);
    if (!Number.isInteger(prayerId) || prayerId <= 0) {
      res.status(400).json({ error: 'Invalid prayer ID.' });
      return;
    }
    const parsed = updatePrayerSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid prayer reminder settings.' });
      return;
    }
    try {
      const updated = await updatePrayerReminderById(prayerId, parsed.data);
      if (!updated) {
        res.status(404).json({ error: 'Prayer reminder not found.' });
        return;
      }
      res.json({ prayer: updated });
    } catch (error) {
      console.error('PATCH /api/prayers/:id failed:', error);
      res.status(500).json({ error: 'Failed to update prayer reminder.' });
    }
  });

  app.post(
    '/api/prayers/:id/send-now',
    requireAuth,
    requireAdmin,
    async (req: AuthRequest, res) => {
      const prayerId = Number(req.params['id']);
      if (!Number.isInteger(prayerId) || prayerId <= 0) {
        res.status(400).json({ error: 'Invalid prayer ID.' });
        return;
      }
      try {
        const result = await sendPrayerReminderNow(prayerId);
        if (!result.ok) {
          res.status(result.status ?? 400).json({ error: result.error ?? 'Failed to send prayer reminder.' });
          return;
        }
        res.json({ ok: true, sentCount: result.sentCount });
      } catch (error) {
        console.error('POST /api/prayers/:id/send-now failed:', error);
        res.status(500).json({ error: 'Failed to send prayer reminder.' });
      }
    },
  );

  // --- Private 1-to-1 Member Inbox (Telegram <-> Priest or Group Leader, Strictly Channel & Group Isolated) ---

  app.get('/api/inbox/threads', requireAuth, requireStaff, async (req: AuthRequest, res) => {
    try {
      const threads = await listDirectMessageThreadsForStaff(req.dbUser!.id, req.dbUser!.role);
      res.json({ threads, botStatus: getTelegramBotStatus() });
    } catch (error) {
      console.error('GET /api/inbox/threads failed:', error);
      res.status(500).json({ error: 'Failed to load private conversations.' });
    }
  });

  app.get(
    '/api/inbox/threads/:channel/:memberId',
    requireAuth,
    requireStaff,
    async (req: AuthRequest, res) => {
      const channelParam = req.params['channel'];
      const memberId = Number(req.params['memberId']);
      if (
        (channelParam !== 'priest' && channelParam !== 'group_leader') ||
        !Number.isInteger(memberId) ||
        memberId <= 0
      ) {
        res.status(400).json({ error: 'Invalid conversation thread.' });
        return;
      }
      try {
        const result = await getDirectMessageThreadMessages({
          actorUserId: req.dbUser!.id,
          role: req.dbUser!.role,
          memberId,
          channel: channelParam as DirectMessageChannel,
        });
        if ('error' in result && result.error) {
          res.status(result.status ?? 400).json({ error: result.error });
          return;
        }
        res.json(result);
      } catch (error) {
        console.error('GET /api/inbox/threads/:channel/:memberId failed:', error);
        res.status(500).json({ error: 'Failed to load private messages.' });
      }
    },
  );

  app.post(
    '/api/inbox/threads/:channel/:memberId/reply',
    requireAuth,
    requireStaff,
    async (req: AuthRequest, res) => {
      const channelParam = req.params['channel'];
      const memberId = Number(req.params['memberId']);
      if (
        (channelParam !== 'priest' && channelParam !== 'group_leader') ||
        !Number.isInteger(memberId) ||
        memberId <= 0
      ) {
        res.status(400).json({ error: 'Invalid conversation thread.' });
        return;
      }
      const parsed = directMessageReplySchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Please write a reply message.' });
        return;
      }
      try {
        const channel = channelParam as DirectMessageChannel;
        const result = await createStaffDirectMessageReply({
          actorUserId: req.dbUser!.id,
          role: req.dbUser!.role,
          memberId,
          channel,
          body: parsed.data.body,
        });
        if ('error' in result) {
          res.status(result.status ?? 400).json({ error: result.error });
          return;
        }

        let delivered = false;
        let deliveryError: string | undefined;
        if (result.member.telegramChatId) {
          const sent = await sendDirectMessageReplyToTelegram({
            telegramChatId: result.member.telegramChatId,
            channel,
            senderName: req.dbUser!.displayName || req.dbUser!.phone || 'Staff',
            body: parsed.data.body,
          });
          delivered = sent.ok;
          deliveryError = sent.error;
          if (delivered) {
            await markDirectMessageDelivered(result.message.id);
          }
        } else {
          deliveryError = 'Member has not linked Telegram yet; reply saved in history.';
        }

        res.status(201).json({
          message: { ...result.message, deliveredViaTelegram: delivered },
          delivered,
          deliveryError,
        });
      } catch (error) {
        console.error('POST /api/inbox/threads/:channel/:memberId/reply failed:', error);
        res.status(500).json({ error: 'Failed to send reply.' });
      }
    },
  );

  // Catch-all 404 for unknown API routes
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API route not found.' });
  });

  if (process.env['NODE_ENV'] !== 'production') {
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: false,
      },
      appType: 'spa',
    });

    app.get('/@vite/client', (_req, res) => {
      res.type('application/javascript').send(`
const sheetsMap = new Map();
export function updateStyle(id, content) {
  let style = sheetsMap.get(id);
  if (!style) {
    style = document.createElement('style');
    style.setAttribute('type', 'text/css');
    style.setAttribute('data-vite-dev-id', id);
    style.textContent = content;
    document.head.appendChild(style);
    sheetsMap.set(id, style);
  } else if (style.textContent !== content) {
    style.textContent = content;
  }
}
export function removeStyle(id) {
  const style = sheetsMap.get(id);
  if (style) {
    style.remove();
    sheetsMap.delete(id);
  }
}
export function createHotContext() {
  return {
    data: {},
    accept() {},
    acceptExports() {},
    dispose() {},
    prune() {},
    decline() {},
    invalidate() {},
    on() {},
    off() {},
    send() {},
  };
}
export function injectQuery(url, queryToInject) {
  if (url[0] !== '.' && url[0] !== '/') return url;
  const pathname = url.replace(/[?#].*$/, '');
  const { search, hash } = new URL(url, 'http://vite.dev');
  return pathname + '?' + queryToInject + (search ? '&' + search.slice(1) : '') + (hash || '');
}
export class ErrorOverlay extends HTMLElement {}
`);
    });

    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(
      express.static(distPath, {
        setHeaders: (res, filePath) => {
          const base = path.basename(filePath);
          if (
            base === 'sw.js' ||
            base === 'registerSW.js' ||
            base === 'manifest.webmanifest' ||
            base === 'index.html'
          ) {
            res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
          }
        },
      }),
    );
    app.get('*', (_req, res) => {
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`መጋቤ አእላፍ server listening on http://0.0.0.0:${PORT}`);
    void initializeTelegramBot();
    startBackgroundJobScheduler();
  });

  const gracefulShutdown = (signal: string) => {
    console.log(`Received ${signal}, shutting down cleanly...`);
    void Promise.allSettled([stopTelegramBot(), closePool()]).finally(() => {
      server.close(() => {
        process.exit(0);
      });
      setTimeout(() => process.exit(0), 3000).unref();
    });
  };

  process.once('SIGTERM', () => gracefulShutdown('SIGTERM'));
  process.once('SIGINT', () => gracefulShutdown('SIGINT'));
}

startServer().catch((err) => {
  console.error('Fatal server startup error:', err);
  process.exit(1);
});
