import crypto from 'crypto';
import { Bot, GrammyError, InlineKeyboard, Keyboard } from 'grammy';
import { formatNameWithChristianName, sanitizePersonName } from './member-name.ts';
import {
  findMemberByTelegramChatId,
  findOrEnsureMemberByTelegramChatId,
  getNextUpcomingConsultationForMember,
  getPriestTelegramChatIdByPriestId,
  handleMemberConsultationCallback,
  linkMemberByPhoneFromTelegram,
  listUpcomingEventsForMemberFromBot,
  recordTelegramReceiptSubmission,
  registerMemberFromTelegram,
  updateMemberCommunicantFromTelegram,
  upsertMemberEventRsvpFromBot,
} from '../db/messaging-queries.ts';
import {
  addEventCommentFromTelegram,
  createMemberDirectMessageFromTelegram,
  getEventSocialCountsMap,
  listEventCommentsForTelegram,
  toggleEventLikeFromTelegram,
  type DirectMessageChannel,
} from '../db/engagement-queries.ts';
import {
  buildCampaignTelegramPostText,
  buildEventTelegramPostText,
  findApproverUserByTelegramChatId,
  queueCampaignAnnouncement,
  queueEventReminder,
  updateCampaign,
  updateEventApproval,
} from '../db/community-queries.ts';
import {
  ensureDefaultPrayerReminders,
  formatPrayerScheduleTelegramText,
} from '../db/prayer-queries.ts';
import { linkStaffTelegramByPhone } from '../db/phone-auth-queries.ts';
import {
  createPrivateCommunityMessage,
  createPublicCommunityMessage,
  findTelegramActorByChatId,
  listMessageDirectoryWithChatIds,
  markCommunityMessageDeliveredCount,
  type MessageDirectoryPerson,
  type MessageParticipantKind,
  type MessageRecipientCategory,
} from '../db/community-messaging-queries.ts';
import {
  createNewMemberRegistrationAlert,
  listStaffNotificationTelegramRecipients,
  updateStaffAlertTelegramSentCount,
} from '../db/alerts-queries.ts';
import { formatEatTime, formatParishDate } from './ethiopian-calendar.ts';
import {
  addDaysEthiopian,
  answerTelegramCalendarQuery,
  formatTelegramEthiopianDayReport,
  formatTelegramEthiopianMonthReport,
  formatTelegramOrthodoxCalendarSummary,
  getTodayEthiopianDate,
} from './eotc-calendar.ts';
import { matchesSmartSearch } from './smart-search.ts';

let botInstance: Bot | null = null;
let botUsername: string | null = null;
let botStarted = false;
let shuttingDown = false;
let pollingRetryTimer: ReturnType<typeof setTimeout> | null = null;
let conflictRetryCount = 0;
let lastInitError: string | null = null;
let registeredWebhookUrl: string | null = null;
let lastWebhookRegisteredAt = 0;
let activeInitPromise: Promise<void> | null = null;
let activeFallbackSyncPromise: Promise<{ ok: boolean; processed: number; error?: string }> | null =
  null;

const WEBHOOK_REVERIFY_MS = 5 * 60 * 1000;

export function sanitizeTelegramError(err: unknown): string {
  const token = process.env['TELEGRAM_BOT_TOKEN']?.trim();
  let raw: string;
  if (err instanceof GrammyError) {
    raw = `Telegram API ${err.error_code}: ${err.description}`;
  } else if (err instanceof Error) {
    raw = err.message;
  } else {
    raw = String(err);
  }
  if (token) {
    raw = raw.split(token).join('[REDACTED]');
  }
  return raw.trim() || 'Unknown Telegram error';
}

const TELEGRAM_SECRET_TOKEN_REGEX = /^[A-Za-z0-9_-]{1,256}$/;

export function getEffectiveWebhookSecret(): string | null {
  const explicit = process.env['TELEGRAM_WEBHOOK_SECRET']?.trim();
  const token = process.env['TELEGRAM_BOT_TOKEN']?.trim();
  if (explicit) {
    if (TELEGRAM_SECRET_TOKEN_REGEX.test(explicit)) {
      return explicit;
    }
    // Telegram setWebhook only accepts [A-Za-z0-9_-]{1,256}; derive a deterministic compliant secret
    return crypto
      .createHmac('sha256', explicit)
      .update(`megabe-aelaf-telegram-webhook-secret-v1:${token ?? ''}`)
      .digest('hex')
      .slice(0, 48);
  }
  if (!token) return null;
  // Deterministic server-side secret so Cloud Run restarts verify Telegram webhooks seamlessly
  return crypto
    .createHmac('sha256', token)
    .update('megabe-aelaf-telegram-webhook-v1')
    .digest('hex')
    .slice(0, 48);
}

function isDisallowedWebhookHost(hostname: string): boolean {
  const h = hostname.toLowerCase();
  if (!h || !h.includes('.')) return true;
  if (
    h === 'localhost' ||
    h.endsWith('.localhost') ||
    h.endsWith('.local') ||
    h === '0.0.0.0' ||
    h === '::1' ||
    h.startsWith('127.') ||
    h.startsWith('10.') ||
    h.startsWith('192.168.') ||
    h.startsWith('169.254.')
  ) {
    return true;
  }
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(h)) {
    return true;
  }
  return false;
}

export function normalizePublicHttpsBaseUrl(rawUrl?: string | null): string | null {
  const trimmed = (rawUrl ?? '').trim();
  if (!trimmed || trimmed === 'MY_APP_URL') return null;
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const parsed = new URL(withScheme);
    if (parsed.protocol !== 'https:') return null;
    if (isDisallowedWebhookHost(parsed.hostname)) return null;
    if (!/^[a-z0-9.-]+$/i.test(parsed.hostname)) return null;
    return `${parsed.protocol}//${parsed.host}`;
  } catch {
    return null;
  }
}

type PendingChatActionInput =
  | { type: 'event_comment'; eventId: number; eventTitle: string }
  | { type: 'direct_message'; channel: DirectMessageChannel }
  | {
      type: 'private_community_message';
      recipientKind: MessageParticipantKind;
      recipientId: number;
      recipientName: string;
    }
  | { type: 'pm_search' }
  | { type: 'public_community_message' }
  | { type: 'calendar_query' }
  | {
      type: 'self_register_name';
      phone: string;
      username: string | null;
      suggestedName: string | null;
    }
  | {
      type: 'self_register_christian_name';
      phone: string;
      username: string | null;
      fullName: string;
    };

type PendingChatAction = PendingChatActionInput & { expiresAt: number };

const pendingInputByChat = new Map<string, PendingChatAction>();

function setPendingAction(chatId: string, action: PendingChatActionInput) {
  const now = Date.now();
  if (pendingInputByChat.size > 500) {
    for (const [key, item] of pendingInputByChat) {
      if (now > item.expiresAt) {
        pendingInputByChat.delete(key);
      }
    }
  }
  pendingInputByChat.set(chatId, {
    ...action,
    expiresAt: now + 15 * 60 * 1000,
  });
}

function getPendingAction(chatId: string): PendingChatAction | null {
  const existing = pendingInputByChat.get(chatId);
  if (!existing) return null;
  if (Date.now() > existing.expiresAt) {
    pendingInputByChat.delete(chatId);
    return null;
  }
  return existing;
}

export function getTelegramBotStatus() {
  const tokenPresent = Boolean(process.env['TELEGRAM_BOT_TOKEN']?.trim());
  return {
    configured: tokenPresent && botInstance !== null,
    tokenPresent,
    botUsername,
    pollingActive: botStarted,
    webhookUrl: registeredWebhookUrl,
    lastError: lastInitError,
  };
}

export function getTelegramBotInstance(): Bot | null {
  return botInstance;
}

export function buildConsultationInlineKeyboard(consultationId: number): InlineKeyboard {
  return new InlineKeyboard()
    .text('✅ Confirm / ያረጋግጡ', `cons:confirm:${consultationId}`)
    .text('🔄 Reschedule / ይቀይሩ', `cons:resched:${consultationId}`)
    .row()
    .text('❌ Decline / ይሰርዙ', `cons:decline:${consultationId}`);
}

export function buildEventInlineKeyboard(
  eventId: number,
  likeCount = 0,
  commentCount = 0,
): InlineKeyboard {
  return new InlineKeyboard()
    .text(`❤️ Like (${likeCount})`, `evlike:${eventId}`)
    .text('💬 Comment', `evcomment:${eventId}`)
    .text(`👀 (${commentCount})`, `evcomments:${eventId}`)
    .row()
    .text('✅ Going / እገኛለሁ', `ev:going:${eventId}`)
    .text('🤔 Maybe', `ev:maybe:${eventId}`)
    .text('❌ Decline', `ev:declined:${eventId}`);
}

function escapeTelegramMarkdown(value: string): string {
  return value.replace(/([_*`[\]])/g, '\\$1');
}

async function safeReplyMarkdown(
  ctx: {
    reply: (text: string, other?: Record<string, unknown>) => Promise<unknown>;
  },
  text: string,
  extra: Record<string, unknown> = {},
): Promise<void> {
  try {
    await ctx.reply(text, { ...extra, parse_mode: 'Markdown' });
  } catch (err) {
    const isParseError =
      err instanceof GrammyError &&
      err.error_code === 400 &&
      /parse entities/i.test(err.description);
    if (isParseError) {
      const { parse_mode: _ignored, ...plainExtra } = extra;
      await ctx.reply(text, plainExtra);
      return;
    }
    throw err;
  }
}

export function buildCommunicantKeyboard(currentValue?: boolean): InlineKeyboard {
  const yesLabel =
    currentValue === true
      ? '✅ አዎ — ቆራቢ ነኝ (Yes ✓)'
      : '✅ አዎ — ቆራቢ ነኝ (Yes, Communicant)';
  const noLabel =
    currentValue === false
      ? '⬜ አይ — ቆራቢ አይደለሁም (No ✓)'
      : '⬜ አይ — ቆራቢ አይደለሁም (No)';
  return new InlineKeyboard()
    .text(yesLabel, 'comm:set:yes')
    .row()
    .text(noLabel, 'comm:set:no');
}

function buildSharePhoneKeyboard(): Keyboard {
  return new Keyboard()
    .requestContact('📱 ስልክ ቁጥሬን አጋራ / Share My Phone Number')
    .resized()
    .persistent()
    .placeholder('Tap "Share My Phone Number" below');
}

export function buildMemberHomeKeyboard(): InlineKeyboard {
  return new InlineKeyboard()
    .text('🔒 Private Message / የግል መልእክት', 'nav:private')
    .row()
    .text('📢 Public Message / የጋራ መልእክት', 'nav:public')
    .row()
    .text('📅 Event Posts / ዝግጅቶች', 'nav:events')
    .text('📞 My Call / ቀጠሮዬ', 'nav:appointment')
    .row()
    .text('🍞 ቆራቢ / Communicant', 'nav:communicant')
    .text('🙏 Prayers / ጸሎት', 'nav:prayers')
    .row()
    .text('🗓️ ቀን መቁጠሪያ / Calendar', 'nav:calendar')
    .text('📱 Link Phone / ስልክ አገናኝ', 'nav:link');
}

export function buildStaffHomeKeyboard(): InlineKeyboard {
  return new InlineKeyboard()
    .text('🔒 Private Message / የግል መልእክት', 'nav:private')
    .row()
    .text('📢 Public Message / የጋራ መልእክት', 'nav:public')
    .row()
    .text('🍞 ቆራቢ / Communicant', 'nav:communicant')
    .text('🙏 Prayers / ጸሎት', 'nav:prayers')
    .row()
    .text('🗓️ ቀን መቁጠሪያ / Calendar', 'nav:calendar')
    .text('📱 Link Phone / ስልክ አገናኝ', 'nav:link');
}

export function buildCalendarActionsKeyboard(): InlineKeyboard {
  return new InlineKeyboard()
    .text('📅 ዛሬ / Today', 'cal:today')
    .text('➡️ ነገ / Tomorrow', 'cal:tomorrow')
    .row()
    .text('🗓️ ይህ ወር / This Month', 'cal:month')
    .text('🔍 ቀን / በዓል ጠይቅ', 'cal:ask');
}

function buildPrivateCategoryKeyboard(): InlineKeyboard {
  return new InlineKeyboard()
    .text('🕊️ Priest / መጋቤ አዕላፍ', 'pm:cat:priest:0')
    .text('👥 Organizer / አስተባባሪ', 'pm:cat:organizer:0')
    .row()
    .text('👤 Member / አባል', 'pm:cat:member:0')
    .text('🔍 Search / ፈልግ', 'pm:search');
}

function formatRoleLabelBilingual(role: string): string {
  if (role === 'priest') return 'መጋቤ አዕላፍ / Priest';
  if (role === 'group_leader') return 'አስተባባሪ / Organizer';
  if (role === 'admin') return 'አስተዳዳሪ / Admin';
  return 'አባል / Member';
}

function formatRoleIcon(role: string): string {
  if (role === 'priest') return '🕊️';
  if (role === 'group_leader' || role === 'admin') return '👥';
  return '👤';
}

function buildDirectoryPickerKeyboard(
  people: MessageDirectoryPerson[],
  category: MessageRecipientCategory | 'search',
  page: number,
): InlineKeyboard {
  const PAGE_SIZE = 8;
  const totalPages = Math.max(1, Math.ceil(people.length / PAGE_SIZE));
  const safePage = Math.max(0, Math.min(page, totalPages - 1));
  const slice = people.slice(safePage * PAGE_SIZE, (safePage + 1) * PAGE_SIZE);

  const kb = new InlineKeyboard();
  for (const p of slice) {
    const icon = formatRoleIcon(p.role);
    const labelName = (p.nameAm || p.name).slice(0, 34);
    const tgMark = p.hasTelegram ? '✓' : '';
    kb.text(`${icon} ${labelName}${tgMark ? ` ${tgMark}` : ''}`, `pm:pick:${p.kind}:${p.id}`).row();
  }

  if (category !== 'search' && totalPages > 1) {
    if (safePage > 0) {
      kb.text('⬅️ Prev / ቀዳሚ', `pm:cat:${category}:${safePage - 1}`);
    }
    if (safePage < totalPages - 1) {
      kb.text('Next / ቀጣይ ➡️', `pm:cat:${category}:${safePage + 1}`);
    }
    kb.row();
  }

  kb.text('🔍 Search / ፈልግ', 'pm:search').text('↩️ Back / ተመለስ', 'nav:private');
  return kb;
}

export async function sendTelegramText(
  chatId: string,
  text: string,
  replyMarkup?: InlineKeyboard,
): Promise<{ ok: boolean; error?: string; retryAfterSeconds?: number }> {
  if (!botInstance) {
    const tokenPresent = Boolean(process.env['TELEGRAM_BOT_TOKEN']?.trim());
    return {
      ok: false,
      error: !tokenPresent
        ? 'TELEGRAM_BOT_TOKEN is missing in server environment variables.'
        : lastInitError || 'Telegram bot is not initialized.',
    };
  }
  try {
    await botInstance.api.sendMessage(chatId, text, {
      parse_mode: 'Markdown',
      reply_markup: replyMarkup,
    });
    return { ok: true };
  } catch (err) {
    // Only retry plain text when Markdown formatting fails (400 can't parse entities)
    const isParseError =
      err instanceof GrammyError &&
      err.error_code === 400 &&
      /parse entities/i.test(err.description);
    if (isParseError) {
      try {
        await botInstance.api.sendMessage(chatId, text, {
          reply_markup: replyMarkup,
        });
        return { ok: true };
      } catch (fallbackErr) {
        const msg = sanitizeTelegramError(fallbackErr);
        console.error(`Telegram sendMessage fallback failed for chat ${chatId}:`, msg);
        return { ok: false, error: msg };
      }
    }
    const retryAfterSeconds =
      err instanceof GrammyError && err.error_code === 429
        ? Number(err.parameters?.retry_after ?? 1)
        : undefined;
    const msg = sanitizeTelegramError(err);
    console.error(`Telegram sendMessage failed for chat ${chatId}:`, msg);
    return {
      ok: false,
      error: msg,
      ...(retryAfterSeconds !== undefined && Number.isFinite(retryAfterSeconds)
        ? { retryAfterSeconds }
        : {}),
    };
  }
}

export async function sendPriestPendingEventApproval(
  chatIds: string[],
  ev: {
    id: number;
    titleEn: string;
    titleAm: string;
    location: string;
    description: string;
    startsAt: Date | string;
  },
  creatorName: string,
): Promise<number> {
  if (chatIds.length === 0) return 0;
  const startDate = ev.startsAt instanceof Date ? ev.startsAt : new Date(ev.startsAt);
  const whenStr = !Number.isNaN(startDate.getTime())
    ? `${formatParishDate(startDate, 'ethiopian', 'am', true)} · ${formatEatTime(startDate, 'am')}`
    : '';
  const title = escapeTelegramMarkdown(ev.titleAm || ev.titleEn);
  const safeLocation = ev.location ? escapeTelegramMarkdown(ev.location) : '';
  const safeDescription = ev.description ? escapeTelegramMarkdown(ev.description) : '';
  const safeCreator = escapeTelegramMarkdown(creatorName || 'Staff');
  const text = [
    `🔔 *የመጋቤ አዕላፍ ማረጋገጫ ያስፈልጋል — አዲስ መርሐ ግብር*`,
    `*Approval Required: New Community Event*`,
    ``,
    `📌 *${title}*`,
    whenStr ? `📅 ${whenStr}` : '',
    safeLocation ? `📍 ${safeLocation}` : '',
    safeDescription ? `📝 ${safeDescription}` : '',
    `👤 Submitted by / ያቀረበው፦ ${safeCreator}`,
    ``,
    `ካረጋገጡ በኋላ ብቻ ወደ አባላት Telegram ይላካል።`,
  ]
    .filter(Boolean)
    .join('\n');

  const kb = new InlineKeyboard()
    .text('✅ አጽድቅና ላክ / Approve & Post', `appr:ev:approve:${ev.id}`)
    .row()
    .text('❌ አትፍቀድ / Reject', `appr:ev:reject:${ev.id}`);

  let sent = 0;
  for (const chatId of chatIds) {
    const res = await sendTelegramText(chatId, text, kb);
    if (res.ok) sent++;
  }
  return sent;
}

export async function sendPriestPendingCampaignApproval(
  chatIds: string[],
  camp: {
    id: number;
    titleEn: string;
    titleAm: string;
    beneficiary: string;
    targetAmountEtb: number;
    description: string;
    paymentInstructions: string;
  },
  creatorName: string,
): Promise<number> {
  if (chatIds.length === 0) return 0;
  const title = escapeTelegramMarkdown(camp.titleAm || camp.titleEn);
  const safeBeneficiary = camp.beneficiary ? escapeTelegramMarkdown(camp.beneficiary) : '';
  const safeDescription = camp.description ? escapeTelegramMarkdown(camp.description) : '';
  const safePayment = camp.paymentInstructions
    ? escapeTelegramMarkdown(camp.paymentInstructions)
    : '';
  const safeCreator = escapeTelegramMarkdown(creatorName || 'Staff');
  const text = [
    `🔔 *የመጋቤ አዕላፍ ማረጋገጫ ያስፈልጋል — የገቢ ማሰባሰቢያ*`,
    `*Approval Required: New Fundraising Campaign*`,
    ``,
    `🤝 *${title}*`,
    safeBeneficiary ? `🎯 ${safeBeneficiary}` : '',
    `💰 Target / የታቀደው፦ ${camp.targetAmountEtb.toLocaleString()} ETB`,
    safeDescription ? `📝 ${safeDescription}` : '',
    safePayment ? `💳 ${safePayment}` : '',
    `👤 Submitted by / ያቀረበው፦ ${safeCreator}`,
    ``,
    `ካረጋገጡ በኋላ ብቻ ወደ አባላት Telegram ይላካል።`,
  ]
    .filter(Boolean)
    .join('\n');

  const kb = new InlineKeyboard()
    .text('✅ አጽድቅና ላክ / Approve & Post', `appr:camp:approve:${camp.id}`)
    .row()
    .text('❌ አትፍቀድ / Reject', `appr:camp:reject:${camp.id}`);

  let sent = 0;
  for (const chatId of chatIds) {
    const res = await sendTelegramText(chatId, text, kb);
    if (res.ok) sent++;
  }
  return sent;
}

export async function notifyStaffOfNewTelegramMember(params: {
  member: {
    id: number;
    fullName: string;
    fullNameAm: string;
    christianName?: string;
    phone: string;
  };
  username: string | null;
  registeredChatId: string;
}): Promise<{ alertId: number | null; telegramSentCount: number }> {
  const normalName = (params.member.fullNameAm || params.member.fullName).trim();
  const christianName = (params.member.christianName ?? '').trim();
  const cleanUsername = params.username?.replace(/^@+/, '').trim() || null;
  let alertId: number | null = null;
  let sentCount = 0;

  // 1) Persist in-app alert first so Priest, Organizers, and Admin always see it on the app
  try {
    const alert = await createNewMemberRegistrationAlert({
      memberId: params.member.id,
      fullName: normalName,
      christianName,
      phone: params.member.phone,
      telegramUsername: cleanUsername,
    });
    alertId = alert.id;
  } catch (alertErr) {
    console.error('Failed to persist new-member in-app alert:', alertErr);
  }

  // 2) Send individual private Telegram notifications to Priest, Organizers, and Admin
  try {
    const recipients = await listStaffNotificationTelegramRecipients(params.registeredChatId);
    if (recipients.length === 0) {
      return { alertId, telegramSentCount: 0 };
    }

    const now = new Date();
    const ethDate = formatParishDate(now, 'ethiopian', 'am', true);
    const eatTime = formatEatTime(now, 'am');
    const safeChristian = christianName ? escapeTelegramMarkdown(christianName) : '';
    const safeName = escapeTelegramMarkdown(normalName);
    const safePhone = escapeTelegramMarkdown(params.member.phone);
    const safeUsername = cleanUsername ? `@${escapeTelegramMarkdown(cleanUsername)}` : null;

    const text = [
      `🆕 *አዲስ አባል ተመዝግቧል / New Member Registered*`,
      `_(የግል ማሳወቂያ / Private Notification)_`,
      ``,
      safeChristian ? `✝️ *የክርስትና ስም / Christian Name:* ${safeChristian}` : '',
      `👤 *ስም / Name:* ${safeName}`,
      `📱 *ስልክ / Phone:* ${safePhone}`,
      safeUsername ? `💬 *Telegram:* ${safeUsername}` : '',
      `📅 *ቀን / Date:* ${ethDate} · ${eatTime}`,
      ``,
      `በTelegram በራሳቸው ተመዝግበዋል።`,
      `Self-registered via Telegram. Open *መጋቤ አእላፍ* to view.`,
    ]
      .filter(Boolean)
      .join('\n');

    const kb = new InlineKeyboard().text(
      `🔒 Private Message / የግል መልእክት`,
      `pm:reply:member:${params.member.id}`,
    );

    const shouldPace = recipients.length > 10;
    for (let i = 0; i < recipients.length; i++) {
      const r = recipients[i];
      try {
        let delivery = await sendTelegramText(r.telegramChatId, text, kb);
        if (!delivery.ok && delivery.retryAfterSeconds !== undefined) {
          const waitMs = Math.min(10_000, Math.max(1000, (delivery.retryAfterSeconds + 1) * 1000));
          await new Promise((resolve) => setTimeout(resolve, waitMs));
          delivery = await sendTelegramText(r.telegramChatId, text, kb);
        }
        if (delivery.ok) {
          sentCount += 1;
        }
      } catch (singleErr) {
        console.warn(
          `Private new-member alert failed for ${r.role} (${r.userId}):`,
          sanitizeTelegramError(singleErr),
        );
      }
      if (shouldPace && i < recipients.length - 1) {
        await new Promise((resolve) => setTimeout(resolve, 40));
      }
    }

    if (alertId !== null && sentCount > 0) {
      await updateStaffAlertTelegramSentCount(alertId, sentCount).catch((err) => {
        console.warn('Could not update alert telegramSentCount:', err);
      });
    }
  } catch (notifyErr) {
    console.error('New-member staff Telegram notification error:', sanitizeTelegramError(notifyErr));
  }

  return { alertId, telegramSentCount: sentCount };
}

export async function sendPrivateCommunityMessageToTelegram(params: {
  recipientChatId: string;
  senderKind: MessageParticipantKind;
  senderId: number;
  senderName: string;
  senderRole: string;
  body: string;
}): Promise<{ ok: boolean; error?: string }> {
  const safeSender = escapeTelegramMarkdown(params.senderName || 'Community Member');
  const safeBody = escapeTelegramMarkdown(params.body);
  const roleLabel = formatRoleLabelBilingual(params.senderRole);
  const text = [
    `🔒 *የግል መልእክት / Private Message*`,
    `${formatRoleIcon(params.senderRole)} ከ / From: *${safeSender}* (${roleLabel})`,
    ``,
    safeBody,
  ].join('\n');

  const kb = new InlineKeyboard().text(
    `↩️ Reply to ${params.senderName.slice(0, 24)} / መልስ ይላኩ`,
    `pm:reply:${params.senderKind}:${params.senderId}`,
  );

  return sendTelegramText(params.recipientChatId, text, kb);
}

export async function broadcastPublicCommunityMessageToTelegram(params: {
  recipientChatIds: string[];
  senderKind: MessageParticipantKind;
  senderId: number;
  senderName: string;
  senderRole: string;
  body: string;
}): Promise<{ sent: number; failed: number }> {
  const safeSender = escapeTelegramMarkdown(params.senderName || 'Community Member');
  const safeBody = escapeTelegramMarkdown(params.body);
  const roleLabel = formatRoleLabelBilingual(params.senderRole);
  const text = [
    `📢 *የጋራ መልእክት / Public Message*`,
    `${formatRoleIcon(params.senderRole)} *${safeSender}* (${roleLabel})`,
    ``,
    safeBody,
  ].join('\n');

  const kb = new InlineKeyboard()
    .text('📢 Post Public / የጋራ መልእክት', 'nav:public')
    .row()
    .text(`🔒 Private Reply / የግል መልስ`, `pm:reply:${params.senderKind}:${params.senderId}`);

  let sent = 0;
  let failed = 0;
  const shouldPace = params.recipientChatIds.length > 10;

  for (let i = 0; i < params.recipientChatIds.length; i++) {
    const cid = params.recipientChatIds[i];
    let res = await sendTelegramText(cid, text, kb);
    if (!res.ok && res.retryAfterSeconds !== undefined) {
      const waitMs = Math.min(10_000, Math.max(1000, (res.retryAfterSeconds + 1) * 1000));
      await new Promise((r) => setTimeout(r, waitMs));
      res = await sendTelegramText(cid, text, kb);
    }
    if (res.ok) sent++;
    else failed++;
    if (shouldPace && i < params.recipientChatIds.length - 1) {
      await new Promise((r) => setTimeout(r, 40));
    }
  }

  return { sent, failed };
}

export async function sendDirectMessageReplyToTelegram(params: {
  telegramChatId: string;
  channel: DirectMessageChannel;
  senderName: string;
  body: string;
}): Promise<{ ok: boolean; error?: string }> {
  const heading =
    params.channel === 'priest'
      ? `🕊️ *Private Reply from Megabe Aelaf* (${escapeTelegramMarkdown(params.senderName)})\n*ከመጋቤ አዕላፍ የተላከ የግል መልስ*`
      : `👥 *Private Reply from Community Organizer* (${escapeTelegramMarkdown(params.senderName)})\n*ከአስተባባሪ የተላከ የግል መልስ*`;

  const replyBtn = new InlineKeyboard().text(
    params.channel === 'priest'
      ? '↩️ Reply to Megabe Aelaf / መልስ ይላኩ'
      : '↩️ Reply to Organizer / መልስ ይላኩ',
    params.channel === 'priest' ? 'dm:priest' : 'dm:leader',
  );

  return sendTelegramText(
    params.telegramChatId,
    `${heading}\n\n${escapeTelegramMarkdown(params.body)}`,
    replyBtn,
  );
}

export async function sendStaffLoginOtpToTelegram(
  telegramChatId: string,
  code: string,
  displayName: string,
): Promise<{ ok: boolean; error?: string }> {
  const safeName = displayName ? escapeTelegramMarkdown(displayName) : '';
  const greeting = safeName ? `ሰላም ${safeName}` : 'ሰላም';
  const text = [
    `🔐 *መጋቤ አእላፍ — Sign-In Verification Code*`,
    `*የመግቢያ ማረጋገጫ ኮድ*`,
    ``,
    `${greeting},`,
    `Your 6-digit login code is:`,
    ``,
    `\`${code}\``,
    ``,
    `⏱️ Valid for 5 minutes. Never share this code with anyone.`,
    `ይህ ኮድ ለ5 ደቂቃ ብቻ ያገለግላል። ለማንም አያጋሩ።`,
  ].join('\n');

  return sendTelegramText(telegramChatId, text);
}

export async function sendConsultationNotification(params: {
  consultationId: number;
  telegramChatId: string;
  memberName: string;
  scheduledStart: Date;
  mode: string;
  isReminder?: boolean;
}) {
  const dateEth = formatParishDate(params.scheduledStart, 'ethiopian', 'am', true);
  const timeEth = formatEatTime(params.scheduledStart, 'am');
  const modeEn = 'Phone Call';
  const modeAm = 'በስልክ';

  const heading = params.isReminder
    ? '🔔 *Consultation Reminder / የምክር ቀጠሮ ማስታወሻ*'
    : '📅 *Pastoral Consultation Scheduled / የምክር ቀጠሮ ተይዟል*';

  const safeMemberName = escapeTelegramMarkdown(params.memberName);
  const text = [
    heading,
    ``,
    `ሰላም ${safeMemberName},`,
    `📅 ${dateEth}`,
    `⏰ ${timeEth}`,
    `📞 Mode: ${modeEn} (${modeAm})`,
    ``,
    `Please confirm using the buttons below / እባክዎ ከታች ባሉት አዝራሮች ያረጋግጡ፦`,
  ].join('\n');

  return sendTelegramText(
    params.telegramChatId,
    text,
    buildConsultationInlineKeyboard(params.consultationId),
  );
}

async function replyWithUpcomingEvents(
  chatId: string,
  memberId: number,
  replyFn: (text: string, markup?: InlineKeyboard) => Promise<unknown>,
) {
  const upcoming = await listUpcomingEventsForMemberFromBot(memberId);
  if (upcoming.length === 0) {
    await replyFn('No upcoming parish or group event posts are published at the moment.');
    return;
  }

  const socialMap = await getEventSocialCountsMap(upcoming.map((e) => e.id));

  for (const ev of upcoming) {
    const dateEth = formatParishDate(new Date(ev.startsAt), 'ethiopian', 'am', true);
    const timeEth = formatEatTime(new Date(ev.startsAt), 'am');
    const social = socialMap.get(ev.id) ?? { likeCount: 0, commentCount: 0 };

    const postText = [
      `🎉 *${escapeTelegramMarkdown(ev.titleEn)}*${ev.titleAm ? `\n${escapeTelegramMarkdown(ev.titleAm)}` : ''}`,
      `📅 ${dateEth} · ⏰ ${timeEth}`,
      ev.location ? `📍 ${escapeTelegramMarkdown(ev.location)}` : '',
      ev.description ? `\n${escapeTelegramMarkdown(ev.description)}` : '',
      ``,
      `❤️ ${social.likeCount} likes · 💬 ${social.commentCount} comments`,
    ]
      .filter(Boolean)
      .join('\n');

    await replyFn(postText, buildEventInlineKeyboard(ev.id, social.likeCount, social.commentCount));
  }
  void chatId;
}

function registerBotHandlers(bot: Bot, token: string) {
  bot.command('cancel', async (ctx) => {
    pendingInputByChat.delete(String(ctx.chat.id));
    await ctx.reply('Cancelled. Choose an action anytime with /start.');
  });

  bot.command('myid', async (ctx) => {
    const chatId = String(ctx.chat.id);
    await ctx.reply(`Your Telegram Chat ID is:\n\`${chatId}\``, { parse_mode: 'Markdown' });
  });

  bot.command('start', async (ctx) => {
    const chatId = String(ctx.chat.id);
    pendingInputByChat.delete(chatId);
    const [linked, actor] = await Promise.all([
      findMemberByTelegramChatId(chatId),
      findTelegramActorByChatId(chatId),
    ]);

    if (linked) {
      const safeName = escapeTelegramMarkdown(linked.fullNameAm || linked.fullName);
      const commStatus = linked.isCommunicant
        ? '✅ ቆራቢ (Communicant)'
        : '⬜ ቆራቢ አይደሉም (Not Communicant)';
      await ctx.reply(
        [
          `✦  *መጋቤ አእላፍ*  ✦`,
          `_የንስሐ ልጆች አገልግሎት · የንስሐ ልጆች ማስተባበሪያ_`,
          `━━━━━━━━━━━━━━━━`,
          `ሰላም *${safeName}*`,
          `🍞 የቆራቢ ሁኔታ: ${commStatus}`,
          ``,
          `• /private — የግል መልእክት (Private Message to Member, Organizer, or Priest)`,
          `• /public — የጋራ መልእክት (Public Message for Everyone)`,
          `• /events — መርሐ ግብራት (Event Posts, Like ❤️ & Comment 💬)`,
          `• /communicant — የቆራቢ ሁኔታ ማስተካከያ (Update Communicant)`,
          `• /appointment — ቀጠሮዬ (My Call)`,
          `• /receipt — የመዋጮ ደረሰኝ መላኪያ`,
          `• /prayers — ሰባቱ ጊዜያተ ጸሎት`,
          `• /calendar — የቤተ ክርስቲያን ቀን መቁጠሪያ (Orthodox Calendar)`,
          `• /link — ስልክ ቁጥር አገናኝ (Link / Verify Phone)`,
        ].join('\n'),
        { parse_mode: 'Markdown', reply_markup: buildMemberHomeKeyboard() },
      );
      return;
    }

    if (actor) {
      const safeName = escapeTelegramMarkdown(actor.name);
      await ctx.reply(
        [
          `✦  *መጋቤ አእላፍ*  ✦`,
          `━━━━━━━━━━━━━━━━`,
          `ሰላም *${safeName}* (${formatRoleLabelBilingual(actor.role)})`,
          ``,
          `• /private — የግል መልእክት (Private Message to Member, Organizer, or Priest)`,
          `• /public — የጋራ መልእክት (Public Message for Everyone)`,
          `• /communicant — የቆራቢ ሁኔታ ማስተካከያ (Update Communicant)`,
          `• /prayers — ሰባቱ ጊዜያተ ጸሎት`,
          `• /calendar — የቤተ ክርስቲያን ቀን መቁጠሪያ (Orthodox Calendar)`,
          `• /link — ስልክ ቁጥር አገናኝ (Link / Verify Phone)`,
        ].join('\n'),
        { parse_mode: 'Markdown', reply_markup: buildStaffHomeKeyboard() },
      );
      return;
    }

    if (ctx.chat.type !== 'private') {
      const botHandle = botUsername ? `@${botUsername}` : 'the bot';
      await ctx.reply(
        `📱 ስልክ ቁጥርዎን ለማገናኘት እባክዎ ከ ${botHandle} ጋር በግል ውይይት (Private Chat) /start ይላኩ።\nTelegram only allows sharing your phone number in a private 1-on-1 chat with ${botHandle}.`,
      );
      return;
    }

    await ctx.reply(
      [
        `✦ የመጋቤ አእላፍ`,
        `የንስሐ ልጆች ማስተባበሪያ ✦`,
        `━━━━━━━━━━━━━━━━`,
        `እንኳን በደህና መጡ።`,
        ``,
        `ምእመናን መርሐ ግብራትን ለማየት፣ የግል ወይም የጋራ መልእክት ለመላክ ከታች ያለውን "📱 ስልክ ቁጥሬን አጋራ / Share My Phone Number" አዝራር ይጫኑ።`,
        ``,
        `🔐 አገልጋዮች ለመተግበሪያው ባለ 6 አሃዝ የመግቢያ ኮድ ለመቀበል ከታች "Share My Phone Number" አንድ ጊዜ ይጫኑ።`,
        ``,
        `💡 አዝራሩ ከታች ካልታየ በመጻፊያው ሳጥን ቀኝ ያለውን የቁልፍ ሰሌዳ ምልክት (⊞) ይጫኑ ወይም /link ይላኩ።`,
      ].join('\n'),
      { reply_markup: buildSharePhoneKeyboard() },
    );
  });

  bot.command('private', async (ctx) => {
    const chatId = String(ctx.chat.id);
    const actor = await findTelegramActorByChatId(chatId);
    if (!actor) {
      await ctx.reply(
        'እባክዎ መጀመሪያ /start ተጭነው ስልክ ቁጥርዎን ያጋሩ።\nPlease register or link your phone number first using /start.',
      );
      return;
    }
    pendingInputByChat.delete(chatId);
    await ctx.reply(
      [
        `🔒 *የግል መልእክት / Private Message*`,
        `መልእክት ለማን መላክ ይፈልጋሉ? ከታች ይምረጡ፦`,
        `Who would you like to message privately? Choose below:`,
      ].join('\n'),
      { parse_mode: 'Markdown', reply_markup: buildPrivateCategoryKeyboard() },
    );
  });

  bot.command('public', async (ctx) => {
    const chatId = String(ctx.chat.id);
    const actor = await findTelegramActorByChatId(chatId);
    if (!actor) {
      await ctx.reply(
        'እባክዎ መጀመሪያ /start ተጭነው ስልክ ቁጥርዎን ያጋሩ።\nPlease register or link your phone number first using /start.',
      );
      return;
    }
    const inlineBody = ctx.match?.trim() ?? '';
    if (inlineBody) {
      const res = await createPublicCommunityMessage({
        senderKind: actor.kind,
        senderId: actor.id,
        senderName: actor.name,
        senderRole: actor.role,
        senderChatId: chatId,
        body: inlineBody,
      });
      if ('error' in res) {
        await ctx.reply(`⚠️ ${res.error}`);
        return;
      }
      const delivery = await broadcastPublicCommunityMessageToTelegram({
        recipientChatIds: res.recipientChatIds,
        senderKind: actor.kind,
        senderId: actor.id,
        senderName: actor.name,
        senderRole: actor.role,
        body: res.message.body,
      });
      await markCommunityMessageDeliveredCount(res.message.id, delivery.sent);
      await ctx.reply(
        `✅ *የጋራ መልእክትዎ ተልኳል!* (ለ${delivery.sent} የTelegram ተቀባዮችና ለመተግበሪያው ተጋርቷል።)\nPublic message posted and delivered to ${delivery.sent} Telegram recipient(s).`,
        { parse_mode: 'Markdown' },
      );
      return;
    }

    setPendingAction(chatId, { type: 'public_community_message' });
    await ctx.reply(
      [
        `📢 *የጋራ መልእክት (ለሁሉም የሚታይ) / Public Message for Everyone*`,
        `መልእክትዎን አሁን ይጻፉ — ሁሉም አባላት፣ አስተባባሪዎች እና መጋቤ አዕላፍ ያዩታል።`,
        `Type your public message below — everyone on Telegram and the app will see it.`,
        `_(ለመሰረዝ /cancel ይላኩ)_`,
      ].join('\n'),
      { parse_mode: 'Markdown' },
    );
  });

  bot.command('prayers', async (ctx) => {
    const prayers = await ensureDefaultPrayerReminders();
    await ctx.reply(formatPrayerScheduleTelegramText(prayers), { parse_mode: 'Markdown' });
  });

  bot.command(['calendar', 'beal', 'feast'], async (ctx) => {
    const query = ctx.match?.trim() ?? '';
    const replyText = query
      ? (answerTelegramCalendarQuery(query, new Date(), { strict: false }) ??
        formatTelegramOrthodoxCalendarSummary(new Date()))
      : formatTelegramOrthodoxCalendarSummary(new Date());
    await safeReplyMarkdown(ctx, replyText, {
      reply_markup: buildCalendarActionsKeyboard(),
    });
  });

  bot.command('communicant', async (ctx) => {
    const member = await findOrEnsureMemberByTelegramChatId(String(ctx.chat.id));
    if (!member) {
      await ctx.reply(
        'እባክዎ መጀመሪያ ከታች ያለውን "📱 ስልክ ቁጥሬን አጋራ / Share My Phone Number" አዝራር ተጭነው ስልክ ቁጥርዎን ያጋሩ።\nPlease share your phone number first using the button below (or send /start).',
        ctx.chat.type === 'private' ? { reply_markup: buildSharePhoneKeyboard() } : undefined,
      );
      return;
    }
    const statusText = member.isCommunicant
      ? '✅ ቆራቢ ነኝ (Communicant)'
      : '⬜ ቆራቢ አይደለሁም (Not Communicant)';
    await ctx.reply(
      [
        `🍞 *የቆራቢ ሁኔታ / Communicant Status*`,
        `የአሁኑ ሁኔታዎ: *${statusText}*`,
        ``,
        `ሁኔታዎን ለማዘመን ከታች ይምረጡ / Tap below to update:`,
      ].join('\n'),
      {
        parse_mode: 'Markdown',
        reply_markup: buildCommunicantKeyboard(member.isCommunicant),
      },
    );
  });

  bot.command('link', async (ctx) => {
    if (ctx.chat.type !== 'private') {
      const botHandle = botUsername ? `@${botUsername}` : 'the bot';
      await ctx.reply(
        `📱 ስልክ ቁጥርዎን ለማገናኘት እባክዎ ከ ${botHandle} ጋር በግል ውይይት (Private Chat) /link ይላኩ።\nTelegram only allows sharing your phone number in a private 1-on-1 chat with ${botHandle}.`,
      );
      return;
    }
    await ctx.reply(
      [
        `📱 *ስልክ ቁጥር ማገናኛ / Link Your Phone Number*`,
        `ስልክ ቁጥርዎን በTelegram ለማገናኘት ከታች ያለውን *"📱 ስልክ ቁጥሬን አጋራ / Share My Phone Number"* አዝራር ይጫኑ።`,
        ``,
        `Tap the *"📱 ስልክ ቁጥሬን አጋራ / Share My Phone Number"* button at the bottom of your screen below.`,
      ].join('\n'),
      { parse_mode: 'Markdown', reply_markup: buildSharePhoneKeyboard() },
    );
  });

  bot.on('message:contact', async (ctx) => {
    const chatId = String(ctx.chat.id);
    const contact = ctx.message.contact;
    // Security: require Telegram-verified ownership (contact.user_id must exist and match ctx.from.id)
    if (!contact.user_id || !ctx.from || contact.user_id !== ctx.from.id) {
      await ctx.reply('Please share your own phone number using the button provided.');
      return;
    }

    const [memberRes, staffRes] = await Promise.all([
      linkMemberByPhoneFromTelegram(chatId, ctx.from?.username ?? null, contact.phone_number),
      linkStaffTelegramByPhone(contact.phone_number, chatId),
    ]);

    const linkedMember = !('error' in memberRes) ? memberRes.member : null;
    const linkedStaff = staffRes?.user ?? null;
    const rawSuggested = [
      contact.first_name ?? ctx.from?.first_name ?? '',
      contact.last_name ?? ctx.from?.last_name ?? '',
    ]
      .join(' ')
      .replace(/[\u0000-\u001F\u007F]/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    const suggestedName = rawSuggested.length >= 2 && rawSuggested.length <= 120 ? rawSuggested : null;

    if (!linkedMember && !linkedStaff) {
      setPendingAction(chatId, {
        type: 'self_register_name',
        phone: contact.phone_number,
        username: ctx.from?.username ?? null,
        suggestedName,
      });

      await ctx.reply(
        `📝 *አዲስ የአባል ምዝገባ / New Member Registration*\nስልክ ቁጥርዎ (${contact.phone_number}) ተረጋግጧል።`,
        { parse_mode: 'Markdown', reply_markup: { remove_keyboard: true } },
      );

      const nameKb = suggestedName
        ? new InlineKeyboard().text(`✅ "${suggestedName.slice(0, 36)}" ይሁን / Use this name`, 'reg:use_tg_name')
        : undefined;

      await ctx.reply(
        [
          `እባክዎ *ሙሉ ስምዎን* ይጻፉ (በአማርኛ ወይም በእንግሊዝኛ)፦`,
          `Please type your *full name* below${suggestedName ? `, or tap the button to use *${escapeTelegramMarkdown(suggestedName)}*` : ''}.`,
          ``,
          `_(ለመሰረዝ /cancel ይላኩ)_`,
        ].join('\n'),
        { parse_mode: 'Markdown', reply_markup: nameKb },
      );
      return;
    }

    if (linkedStaff && linkedMember) {
      await ctx.reply(
        `✅ Linked successfully! Welcome, ${escapeTelegramMarkdown(linkedMember.fullName)}.\n\n🔐 Your phone is also linked for *መጋቤ አእላፍ* staff phone login codes (${linkedStaff.role.replace('_', ' ')}).`,
        { parse_mode: 'Markdown', reply_markup: { remove_keyboard: true } },
      );
      await ctx.reply('Choose what you would like to do:', {
        reply_markup: buildMemberHomeKeyboard(),
      });
      return;
    }

    if (linkedStaff) {
      const roleLabel =
        linkedStaff.role === 'admin'
          ? 'Administrator'
          : linkedStaff.role === 'priest'
            ? 'Megabe Aelaf (Priest)'
            : 'Organizer';
      await ctx.reply(
        [
          `✅ *Staff Phone Linked — መጋቤ አእላፍ*`,
          `Welcome, *${escapeTelegramMarkdown(linkedStaff.displayName || linkedStaff.phone || '')}* (${roleLabel}).`,
          ``,
          `🔐 You can now return to the *መጋቤ አእላፍ* app and tap *"Sign In"* with your mobile phone number.`,
        ].join('\n'),
        { parse_mode: 'Markdown', reply_markup: { remove_keyboard: true } },
      );
      return;
    }

    await ctx.reply(
      `✅ Linked successfully! Welcome, ${linkedMember!.fullName}.`,
      { reply_markup: { remove_keyboard: true } },
    );
    await ctx.reply('Choose what you would like to do:', {
      reply_markup: buildMemberHomeKeyboard(),
    });
  });

  bot.command('priest', async (ctx) => {
    const chatId = String(ctx.chat.id);
    const member = await findOrEnsureMemberByTelegramChatId(chatId);
    if (!member) {
      await ctx.reply('Please link your phone number first using /start.');
      return;
    }
    const inlineBody = ctx.match?.trim() ?? '';
    if (inlineBody) {
      const saved = await createMemberDirectMessageFromTelegram(member.id, 'priest', inlineBody);
      if ('error' in saved) {
        await ctx.reply(saved.error ?? 'Could not send message.');
        return;
      }
      await ctx.reply(
        '🕊️ Your private message has been delivered to Megabe Aelaf. You will receive his reply right here on Telegram.',
      );
      if (saved.priestChatId) {
        const senderLabel = formatNameWithChristianName(
          saved.member.christianName,
          saved.member.fullNameAm || saved.member.fullName,
        );
        void sendTelegramText(
          saved.priestChatId,
          `📩 *New Private Message* from *${escapeTelegramMarkdown(senderLabel)}*:\n\n"${escapeTelegramMarkdown(inlineBody.slice(0, 400))}"\n\nOpen መጋቤ አእላፍ → Private Inbox to reply.`,
        );
      }
      return;
    }
    setPendingAction(chatId, { type: 'direct_message', channel: 'priest' });
    await ctx.reply(
      '🕊️ *Private Message to Megabe Aelaf*\nPlease type and send your message now (only Megabe Aelaf and Admin can view this conversation). Send /cancel to stop.',
      { parse_mode: 'Markdown' },
    );
  });

  bot.command(['leader', 'organizer'], async (ctx) => {
    const chatId = String(ctx.chat.id);
    const member = await findOrEnsureMemberByTelegramChatId(chatId);
    if (!member) {
      await ctx.reply('Please link your phone number first using /start.');
      return;
    }
    const inlineBody = ctx.match?.trim() ?? '';
    if (inlineBody) {
      const saved = await createMemberDirectMessageFromTelegram(member.id, 'group_leader', inlineBody);
      if ('error' in saved) {
        await ctx.reply(saved.error ?? 'Could not send message.');
        return;
      }
      await ctx.reply(
        '👥 Your private message has been delivered to the Community Organizer. You will receive their reply right here on Telegram.',
      );
      return;
    }
    setPendingAction(chatId, { type: 'direct_message', channel: 'group_leader' });
    await ctx.reply(
      '👥 *Private Message to Community Organizer*\nPlease type and send your message now. Send /cancel to stop.',
      { parse_mode: 'Markdown' },
    );
  });

  bot.command('appointment', async (ctx) => {
    const member = await findOrEnsureMemberByTelegramChatId(String(ctx.chat.id));
    if (!member) {
      await ctx.reply('Please link your phone number first using /start.');
      return;
    }
    const nextCons = await getNextUpcomingConsultationForMember(member.id);
    if (!nextCons) {
      await ctx.reply('You do not have an upcoming consultation scheduled right now.');
      return;
    }

    const dateEth = formatParishDate(new Date(nextCons.scheduledStart), 'ethiopian', 'am', true);
    const timeEth = formatEatTime(new Date(nextCons.scheduledStart), 'am');
    await safeReplyMarkdown(
      ctx,
      [
        `📅 *Your Upcoming Consultation*`,
        `📅 ${dateEth}`,
        `⏰ ${timeEth}`,
        `Status: ${escapeTelegramMarkdown(nextCons.confirmationStatus.replace(/_/g, ' '))}`,
      ].join('\n'),
      {
        reply_markup: buildConsultationInlineKeyboard(nextCons.id),
      },
    );
  });

  bot.command('events', async (ctx) => {
    const chatId = String(ctx.chat.id);
    const member = await findOrEnsureMemberByTelegramChatId(chatId);
    if (!member) {
      await ctx.reply('Please link your phone number first using /start.');
      return;
    }
    await replyWithUpcomingEvents(chatId, member.id, (text, markup) =>
      safeReplyMarkdown(ctx, text, { reply_markup: markup }),
    );
  });

  bot.command('receipt', async (ctx) => {
    const member = await findOrEnsureMemberByTelegramChatId(String(ctx.chat.id));
    if (!member) {
      await ctx.reply('Please link your phone number first using /start.');
      return;
    }
    await ctx.reply(
      [
        `🧾 *Send Voluntary Contribution Receipt*`,
        `Send your Telebirr or bank transfer screenshot as a *Photo* right here.`,
        `Optional caption format: \`500 FT25119XXXX\` (amount in ETB and transaction reference).`,
        ``,
        `An organizer will verify it in the Contributions dashboard.`,
      ].join('\n'),
      { parse_mode: 'Markdown' },
    );
  });

  bot.on('message:photo', async (ctx) => {
    const member = await findOrEnsureMemberByTelegramChatId(String(ctx.chat.id));
    if (!member) {
      await ctx.reply('Please link your phone number first with /start before uploading a receipt.');
      return;
    }

    try {
      const photos = ctx.message.photo;
      const chosen =
        photos.find((p) => (p.file_size ?? 0) > 0 && (p.file_size ?? 0) <= 380_000) ??
        photos[Math.min(1, photos.length - 1)] ??
        photos[0];

      const fileInfo = await ctx.api.getFile(chosen.file_id);
      if (!fileInfo.file_path) {
        await ctx.reply('Could not retrieve receipt photo. Please try again.');
        return;
      }

      const fileUrl = `https://api.telegram.org/file/bot${token}/${fileInfo.file_path}`;
      const downloadRes = await fetch(fileUrl);
      if (!downloadRes.ok) {
        await ctx.reply('Could not download receipt photo. Please try again.');
        return;
      }

      const arrayBuf = await downloadRes.arrayBuffer();
      if (arrayBuf.byteLength > 420_000) {
        await ctx.reply('Receipt photo is too large. Please send a standard screenshot.');
        return;
      }

      const base64 = Buffer.from(arrayBuf).toString('base64');
      const dataUrl = `data:image/jpeg;base64,${base64}`;

      const caption = (ctx.message.caption ?? '').trim();
      const amountMatch = caption.match(/\b(\d{1,6})\b/);
      const amountEtb = amountMatch ? Number(amountMatch[1]) : null;
      const refText = caption.replace(/\b\d{1,6}\b/, '').trim();

      const saved = await recordTelegramReceiptSubmission({
        memberId: member.id,
        amountEtb,
        transactionReference: refText,
        receiptImageUrl: dataUrl,
      });

      if ('error' in saved) {
        await ctx.reply(saved.error ?? 'Could not save receipt.');
        return;
      }

      await safeReplyMarkdown(
        ctx,
        `✅ Receipt received for *${escapeTelegramMarkdown(saved.groupName)}* (${saved.ethiopianPeriod}) — ${saved.contribution.amountEtb} ETB.\nStatus: Pending Organizer verification. Thank you!`,
      );
    } catch (err) {
      console.error('Telegram photo receipt upload failed:', err);
      await ctx.reply('Sorry, there was an error saving your receipt. Please try again.');
    }
  });

  // Handle plain text replies for Self-Registration, Event Comment, or Private Message flows
  bot.on('message:text', async (ctx) => {
    const text = ctx.message.text.trim();
    if (!text || text.startsWith('/')) {
      return;
    }

    const chatId = String(ctx.chat.id);
    const pending = getPendingAction(chatId);

    // Calendar / feast question mode triggered by "🔍 ቀን / በዓል ጠይቅ"
    if (pending?.type === 'calendar_query') {
      pendingInputByChat.delete(chatId);
      const answer =
        answerTelegramCalendarQuery(text, new Date(), { strict: false }) ??
        formatTelegramOrthodoxCalendarSummary(new Date());
      await safeReplyMarkdown(ctx, answer, {
        reply_markup: buildCalendarActionsKeyboard(),
      });
      return;
    }

    // Self-registration step 1: first-time member typing their full name -> prompt mandatory Christian name next
    if (pending?.type === 'self_register_name') {
      const cleanFullName = sanitizePersonName(text);
      if (cleanFullName.length < 2 || cleanFullName.length > 120) {
        await ctx.reply(
          '⚠️ እባክዎ ትክክለኛ ሙሉ ስምዎን ይጻፉ (2–120 ፊደላት) / Please enter a valid full name (2 to 120 characters). (ወይም /cancel ይላኩ)',
        );
        return;
      }

      setPendingAction(chatId, {
        type: 'self_register_christian_name',
        phone: pending.phone,
        username: pending.username,
        fullName: cleanFullName,
      });

      const safeFullName = escapeTelegramMarkdown(cleanFullName);
      await ctx.reply(
        [
          `✝️ *የክርስትና ስም (ግዴታ) / Christian Name (Required)*`,
          `ስምዎ፦ *${safeFullName}*`,
          ``,
          `እባክዎ *የክርስትና ስምዎን* ይጻፉ (ለምሳሌ፦ _ወልደ ሚካኤል_ / _ወለተ ማርያም_)፦`,
          `Please type your *Christian / baptismal name* below (required so Megabe Aelaf can recognize you):`,
          ``,
          `_(ለመሰረዝ /cancel ይላኩ)_`,
        ].join('\n'),
        { parse_mode: 'Markdown' },
      );
      return;
    }

    // Self-registration step 2: mandatory Christian name (የክርስትና ስም) -> finish registration
    if (pending?.type === 'self_register_christian_name') {
      const res = await registerMemberFromTelegram({
        chatId,
        username: pending.username,
        rawPhone: pending.phone,
        fullName: pending.fullName,
        christianName: text,
      });
      if ('error' in res) {
        await ctx.reply(
          `⚠️ ${res.error}\nእባክዎ *የክርስትና ስምዎን* እንደገና ይጻፉ (ወይም /cancel ይላኩ)።`,
          { parse_mode: 'Markdown' },
        );
        return;
      }

      pendingInputByChat.delete(chatId);
      if (!res.alreadyRegistered) {
        void notifyStaffOfNewTelegramMember({
          member: res.member,
          username: pending.username,
          registeredChatId: chatId,
        }).catch(() => {});
      }
      void import('./job-scheduler.ts')
        .then(({ triggerBackgroundAutoScheduleIfEnabled }) =>
          triggerBackgroundAutoScheduleIfEnabled(),
        )
        .catch(() => {});
      const displayLabel = formatNameWithChristianName(
        res.member.christianName,
        res.member.fullNameAm || res.member.fullName,
      );
      const safeLabel = escapeTelegramMarkdown(displayLabel);
      await ctx.reply(
        [
          `✅ *እንኳን በደህና መጡ፣ ${safeLabel}!*`,
          `ምዝገባዎ ተጠናቋል።`,
          `Welcome, *${safeLabel}*! You are now registered.`,
          ``,
          `🍞 *ቆራቢ ነዎት? / Are you a Communicant?*`,
          `እባክዎ ከታች ይምረጡ (በማንኛውም ጊዜ /communicant ብለው መቀየር ይችላሉ)፦`,
        ].join('\n'),
        {
          parse_mode: 'Markdown',
          reply_markup: buildCommunicantKeyboard(res.member.isCommunicant),
        },
      );
      return;
    }

    // Handle community messaging text inputs (works for BOTH linked members AND linked staff)
    if (
      pending?.type === 'pm_search' ||
      pending?.type === 'private_community_message' ||
      pending?.type === 'public_community_message'
    ) {
      const actor = await findTelegramActorByChatId(chatId);
      if (!actor) {
        pendingInputByChat.delete(chatId);
        await ctx.reply('Please register or link your phone number first using /start.');
        return;
      }

      if (pending.type === 'pm_search') {
        const directory = await listMessageDirectoryWithChatIds();
        const matches = directory.filter(
          (p) =>
            !(p.kind === actor.kind && p.id === actor.id) &&
            matchesSmartSearch(text, {
              texts: [p.name, p.nameAm, p.telegramUsername],
              phones: [p.phone],
              keywords: [p.role, formatRoleLabelBilingual(p.role)],
            }),
        );
        if (matches.length === 0) {
          await ctx.reply(
            `🔍 "${escapeTelegramMarkdown(text)}" የሚመሳሰል ሰው አልተገኘም። ሌላ ስም ወይም ስልክ ይጻፉ (ወይም /cancel ይላኩ)።\nNo matching member, organizer, or priest found. Try another name/phone or send /cancel.`,
            { parse_mode: 'Markdown', reply_markup: buildPrivateCategoryKeyboard() },
          );
          return;
        }
        pendingInputByChat.delete(chatId);
        await ctx.reply(
          `🔍 *የፍለጋ ውጤቶች / Search Results (${matches.length})*\nመልእክት ለመላክ ስሙን ይጫኑ / Tap a person to send a private message:`,
          {
            parse_mode: 'Markdown',
            reply_markup: buildDirectoryPickerKeyboard(matches.slice(0, 12), 'search', 0),
          },
        );
        return;
      }

      if (pending.type === 'private_community_message') {
        pendingInputByChat.delete(chatId);
        const res = await createPrivateCommunityMessage({
          senderKind: actor.kind,
          senderId: actor.id,
          senderName: actor.name,
          senderRole: actor.role,
          recipientKind: pending.recipientKind,
          recipientId: pending.recipientId,
          body: text,
        });
        if ('error' in res) {
          await ctx.reply(`⚠️ ${res.error}`);
          return;
        }
        let delivered = false;
        if (res.recipientChatId) {
          const sent = await sendPrivateCommunityMessageToTelegram({
            recipientChatId: res.recipientChatId,
            senderKind: actor.kind,
            senderId: actor.id,
            senderName: actor.name,
            senderRole: actor.role,
            body: res.message.body,
          });
          delivered = sent.ok;
          if (delivered) {
            await markCommunityMessageDeliveredCount(res.message.id, 1);
          }
        }
        const safeTarget = escapeTelegramMarkdown(pending.recipientName);
        if (delivered) {
          await ctx.reply(
            `✅ የግል መልእክትዎ ለ*${safeTarget}* በTelegram ተልኳል።\nPrivate message delivered to *${safeTarget}* on Telegram.`,
            { parse_mode: 'Markdown' },
          );
        } else if (pending.recipientKind === 'user') {
          await ctx.reply(
            `✅ የግል መልእክትዎ ለ*${safeTarget}* ተቀምጧል (በመተግበሪያው የግል መልእክት ሳጥን ውስጥ ያዩታል)።\nPrivate message sent to *${safeTarget}*'s app inbox.`,
            { parse_mode: 'Markdown' },
          );
        } else {
          await ctx.reply(
            `⚠️ መልእክቱ ተቀምጧል፣ ነገር ግን *${safeTarget}* ገና Telegram ቦቱን (/start) አላገናኙም።\nMessage saved, but *${safeTarget}* has not linked Telegram yet.`,
            { parse_mode: 'Markdown' },
          );
        }
        return;
      }

      if (pending.type === 'public_community_message') {
        pendingInputByChat.delete(chatId);
        const res = await createPublicCommunityMessage({
          senderKind: actor.kind,
          senderId: actor.id,
          senderName: actor.name,
          senderRole: actor.role,
          senderChatId: chatId,
          body: text,
        });
        if ('error' in res) {
          await ctx.reply(`⚠️ ${res.error}`);
          return;
        }
        const delivery = await broadcastPublicCommunityMessageToTelegram({
          recipientChatIds: res.recipientChatIds,
          senderKind: actor.kind,
          senderId: actor.id,
          senderName: actor.name,
          senderRole: actor.role,
          body: res.message.body,
        });
        await markCommunityMessageDeliveredCount(res.message.id, delivery.sent);
        await ctx.reply(
          `✅ *የጋራ መልእክትዎ ተልኳል!* (ለ${delivery.sent} የTelegram ተቀባዮችና ለመተግበሪያው ተጋርቷል።)\nPublic message posted and delivered to ${delivery.sent} Telegram recipient(s).`,
          { parse_mode: 'Markdown' },
        );
        return;
      }
    }

    // When no multi-step prompt is active, automatically answer natural-language Orthodox calendar / feast questions
    if (!pending) {
      const calendarAnswer = answerTelegramCalendarQuery(text, new Date(), { strict: true });
      if (calendarAnswer) {
        await safeReplyMarkdown(ctx, calendarAnswer, {
          reply_markup: buildCalendarActionsKeyboard(),
        });
        return;
      }
    }

    const member = await findMemberByTelegramChatId(chatId);

    if (!member) {
      const staffActor = await findTelegramActorByChatId(chatId);
      if (staffActor) {
        await ctx.reply('Choose an option below / ከታች ይምረጡ:', {
          reply_markup: buildStaffHomeKeyboard(),
        });
        return;
      }
      await ctx.reply('Please link or register your phone number first using /start.');
      return;
    }

    if (!pending) {
      await ctx.reply(
        'Choose an option below to view/comment on events, update your Communicant status, or send a private message:',
        { reply_markup: buildMemberHomeKeyboard() },
      );
      return;
    }

    pendingInputByChat.delete(chatId);

    if (pending.type === 'event_comment') {
      const saved = await addEventCommentFromTelegram(member.id, pending.eventId, text);
      if ('error' in saved) {
        await ctx.reply(saved.error ?? 'Could not post comment.');
        return;
      }
      await safeReplyMarkdown(
        ctx,
        `💬 Comment posted on *${escapeTelegramMarkdown(saved.eventTitle)}*! (${saved.commentCount} total comments)`,
      );
      return;
    }

    if (pending.type === 'direct_message') {
      const saved = await createMemberDirectMessageFromTelegram(member.id, pending.channel, text);
      if ('error' in saved) {
        await ctx.reply(saved.error ?? 'Could not send private message.');
        return;
      }
      if (pending.channel === 'priest') {
        await ctx.reply(
          '🕊️ Your private message was sent to Megabe Aelaf. You will receive his reply right here.',
        );
        if (saved.priestChatId) {
          const senderLabel = formatNameWithChristianName(
            saved.member.christianName,
            saved.member.fullNameAm || saved.member.fullName,
          );
          void sendTelegramText(
            saved.priestChatId,
            `📩 *New Private Message* from *${escapeTelegramMarkdown(senderLabel)}*:\n\n"${escapeTelegramMarkdown(text.slice(0, 400))}"\n\nOpen መጋቤ አእላፍ → Private Inbox to reply.`,
          );
        }
      } else {
        await ctx.reply(
          '👥 Your private message was sent to the Community Organizer. You will receive their reply right here.',
        );
      }
    }
  });

  // Inline Button Callbacks: Priest Approvals, Consultation, Social Event Likes/Comments, RSVPs, Private DMs & Quick Nav
  bot.on('callback_query:data', async (ctx) => {
    const data = ctx.callbackQuery.data;
    const chatId = String(ctx.chat?.id ?? ctx.from.id);

    // Handle Priest/Admin approval workflow buttons before member-only checks
    if (data.startsWith('appr:')) {
      const approver = await findApproverUserByTelegramChatId(chatId);
      if (!approver) {
        await ctx.answerCallbackQuery({
          text: 'Only Megabe Aelaf or Admin can approve posts.',
          show_alert: true,
        });
        return;
      }

      const parts = data.split(':');
      const kind = parts[1];
      const action = parts[2];
      const itemId = Number(parts[3]);
      if (!Number.isInteger(itemId) || itemId <= 0) {
        await ctx.answerCallbackQuery({ text: 'Invalid request.' });
        return;
      }

      if (kind === 'ev' && (action === 'approve' || action === 'reject')) {
        const status = action === 'approve' ? 'approved' : 'rejected';
        const res = await updateEventApproval({
          actorUserId: approver.id,
          role: approver.role,
          eventId: itemId,
          approvalStatus: status,
        });
        if ('error' in res) {
          await ctx.answerCallbackQuery({ text: res.error });
          return;
        }
        if (status === 'approved') {
          if (res.previousStatus !== 'approved') {
            await queueEventReminder({
              actorUserId: approver.id,
              role: approver.role,
              eventId: res.event.id,
              bodyText: buildEventTelegramPostText(res.event),
            });
            const { dispatchDueMessagesAndReminders } = await import('./job-scheduler.ts');
            const dr = await dispatchDueMessagesAndReminders();
            await ctx.answerCallbackQuery({ text: 'Approved & published!' });
            await ctx.reply(
              `✅ መርሐ ግብሩ ጸድቆ ለ${dr.recipientsDelivered} የTelegram ተጠቃሚዎች ተልኳል።\nEvent approved and sent to ${dr.recipientsDelivered} recipient(s).`,
            );
          } else {
            await ctx.answerCallbackQuery({ text: 'Already approved.' });
          }
        } else {
          await ctx.answerCallbackQuery({ text: 'Rejected.' });
          await ctx.reply('❌ መርሐ ግብሩ ውድቅ ተደርጓል (ወደ አባላት አልተላከም)።\nEvent rejected.');
        }
        return;
      }

      if (kind === 'camp' && (action === 'approve' || action === 'reject')) {
        const status = action === 'approve' ? 'approved' : 'closed';
        const res = await updateCampaign({
          actorUserId: approver.id,
          role: approver.role,
          campaignId: itemId,
          approvalStatus: status,
        });
        if ('error' in res) {
          await ctx.answerCallbackQuery({ text: res.error });
          return;
        }
        if (status === 'approved') {
          if (res.previousStatus !== 'approved') {
            await queueCampaignAnnouncement({
              actorUserId: approver.id,
              role: approver.role,
              campaignId: res.campaign.id,
              bodyText: buildCampaignTelegramPostText(res.campaign),
            });
            const { dispatchDueMessagesAndReminders } = await import('./job-scheduler.ts');
            const dr = await dispatchDueMessagesAndReminders();
            await ctx.answerCallbackQuery({ text: 'Approved & published!' });
            await ctx.reply(
              `✅ የገቢ ማሰባሰቢያው ጸድቆ ለ${dr.recipientsDelivered} የTelegram ተጠቃሚዎች ተልኳል።\nFundraising campaign approved and sent to ${dr.recipientsDelivered} recipient(s).`,
            );
          } else {
            await ctx.answerCallbackQuery({ text: 'Already approved.' });
          }
        } else {
          await ctx.answerCallbackQuery({ text: 'Rejected.' });
          await ctx.reply('❌ የገቢ ማሰባሰቢያው ውድቅ ተደርጓል (ወደ አባላት አልተላከም)።\nCampaign rejected.');
        }
        return;
      }
    }

    // Handle first-time self-registration inline buttons before member-only checks
    if (data === 'reg:use_tg_name') {
      const pending = getPendingAction(chatId);
      if (!pending || pending.type !== 'self_register_name' || !pending.suggestedName) {
        await ctx.answerCallbackQuery({
          text: 'Session expired. Tap /start and share your phone number again.',
          show_alert: true,
        });
        return;
      }
      setPendingAction(chatId, {
        type: 'self_register_christian_name',
        phone: pending.phone,
        username: pending.username,
        fullName: pending.suggestedName,
      });
      await ctx.answerCallbackQuery({ text: 'Now enter your Christian name / የክርስትና ስም' });
      const safeFullName = escapeTelegramMarkdown(pending.suggestedName);
      await ctx.reply(
        [
          `✝️ *የክርስትና ስም (ግዴታ) / Christian Name (Required)*`,
          `ስምዎ፦ *${safeFullName}*`,
          ``,
          `እባክዎ *የክርስትና ስምዎን* ይጻፉ (ለምሳሌ፦ _ወልደ ሚካኤል_ / _ወለተ ማርያም_)፦`,
          `Please type your *Christian / baptismal name* below (required so Megabe Aelaf can recognize you):`,
          ``,
          `_(ለመሰረዝ /cancel ይላኩ)_`,
        ].join('\n'),
        { parse_mode: 'Markdown' },
      );
      return;
    }

    if (data === 'nav:link') {
      await ctx.answerCallbackQuery();
      if (ctx.chat && ctx.chat.type !== 'private') {
        const botHandle = botUsername ? `@${botUsername}` : 'the bot';
        await ctx.reply(
          `📱 ስልክ ቁጥርዎን ለማገናኘት እባክዎ ከ ${botHandle} ጋር በግል ውይይት (Private Chat) /link ይላኩ።\nPlease open a private chat with ${botHandle} to share your phone number.`,
        );
        return;
      }
      await ctx.reply(
        [
          `📱 *ስልክ ቁጥር ማገናኛ / Link Your Phone Number*`,
          `ከታች ያለውን *"📱 ስልክ ቁጥሬን አጋራ / Share My Phone Number"* አዝራር ይጫኑ።`,
          ``,
          `Tap *"📱 ስልክ ቁጥሬን አጋራ / Share My Phone Number"* at the bottom of your screen.`,
        ].join('\n'),
        { parse_mode: 'Markdown', reply_markup: buildSharePhoneKeyboard() },
      );
      return;
    }

    // Handle community public & private messaging callbacks (works for BOTH linked members AND linked staff)
    if (
      data === 'nav:private' ||
      data === 'nav:public' ||
      data === 'pm:search' ||
      data.startsWith('pm:cat:') ||
      data.startsWith('pm:pick:') ||
      data.startsWith('pm:reply:')
    ) {
      const actor = await findTelegramActorByChatId(chatId);
      if (!actor) {
        await ctx.answerCallbackQuery({
          text: 'Please register or link your phone via /start first.',
          show_alert: true,
        });
        return;
      }

      if (data === 'nav:private') {
        await ctx.answerCallbackQuery();
        pendingInputByChat.delete(chatId);
        await ctx.reply(
          [
            `🔒 *የግል መልእክት / Private Message*`,
            `መልእክት ለማን መላክ ይፈልጋሉ? ከታች ይምረጡ፦`,
            `Select a category or search for a member, organizer, or priest:`,
          ].join('\n'),
          { parse_mode: 'Markdown', reply_markup: buildPrivateCategoryKeyboard() },
        );
        return;
      }

      if (data === 'nav:public') {
        await ctx.answerCallbackQuery();
        setPendingAction(chatId, { type: 'public_community_message' });
        await ctx.reply(
          [
            `📢 *የጋራ መልእክት (ለሁሉም የሚታይ) / Public Message for Everyone*`,
            `መልእክትዎን አሁን ይጻፉ — ሁሉም አባላት፣ አስተባባሪዎች እና መጋቤ አዕላፍ ያዩታል።`,
            `Type your message below — everyone on Telegram and the app will see it.`,
            `_(ለመሰረዝ /cancel ይላኩ)_`,
          ].join('\n'),
          { parse_mode: 'Markdown' },
        );
        return;
      }

      if (data === 'pm:search') {
        await ctx.answerCallbackQuery();
        setPendingAction(chatId, { type: 'pm_search' });
        await ctx.reply(
          [
            `🔍 *ተቀባይ ይፈልጉ / Search Recipient*`,
            `የአባል፣ የአስተባባሪ ወይም የመጋቤ አዕላፍ ስም (በአማርኛ ወይም በእንግሊዝኛ) ወይም ስልክ ቁጥር ይጻፉ፦`,
            `Type a name (Amharic or English) or phone number to find someone. _(Send /cancel to stop)_`,
          ].join('\n'),
          { parse_mode: 'Markdown' },
        );
        return;
      }

      if (data.startsWith('pm:cat:')) {
        const parts = data.split(':');
        const category = parts[2] as MessageRecipientCategory;
        const page = Number(parts[3] ?? '0') || 0;
        if (category !== 'priest' && category !== 'organizer' && category !== 'member') {
          await ctx.answerCallbackQuery({ text: 'Invalid category.' });
          return;
        }
        await ctx.answerCallbackQuery();
        const directory = await listMessageDirectoryWithChatIds();
        const filtered = directory.filter(
          (p) => p.category === category && !(p.kind === actor.kind && p.id === actor.id),
        );
        if (filtered.length === 0) {
          await ctx.reply(
            category === 'priest'
              ? 'በዚህ ምድብ የተመዘገበ መጋቤ አዕላፍ አልተገኘም። / No priests found.'
              : category === 'organizer'
                ? 'በዚህ ምድብ የተመዘገበ አስተባባሪ አልተገኘም። / No organizers found.'
                : 'በዚህ ምድብ የተመዘገበ አባል አልተገኘም። / No members found.',
            { reply_markup: buildPrivateCategoryKeyboard() },
          );
          return;
        }
        const heading =
          category === 'priest'
            ? '🕊️ *መጋቤ አዕላፍ / Priests*'
            : category === 'organizer'
              ? '👥 *አስተባባሪዎች / Organizers*'
              : '👤 *አባላት / Members*';
        await ctx.reply(
          `${heading} (${filtered.length})\nመልእክት ለመላክ ስሙን ይጫኑ / Tap a name to send a private message:`,
          {
            parse_mode: 'Markdown',
            reply_markup: buildDirectoryPickerKeyboard(filtered, category, page),
          },
        );
        return;
      }

      if (data.startsWith('pm:pick:') || data.startsWith('pm:reply:')) {
        const parts = data.split(':');
        const targetKind = parts[2] as MessageParticipantKind;
        const targetId = Number(parts[3]);
        if (
          (targetKind !== 'member' && targetKind !== 'user') ||
          !Number.isInteger(targetId) ||
          targetId <= 0
        ) {
          await ctx.answerCallbackQuery({ text: 'Invalid recipient.' });
          return;
        }
        if (targetKind === actor.kind && targetId === actor.id) {
          await ctx.answerCallbackQuery({
            text: 'You cannot send a private message to yourself.',
            show_alert: true,
          });
          return;
        }
        const directory = await listMessageDirectoryWithChatIds();
        const target = directory.find((p) => p.kind === targetKind && p.id === targetId);
        if (!target) {
          await ctx.answerCallbackQuery({ text: 'Recipient not found.', show_alert: true });
          return;
        }
        await ctx.answerCallbackQuery();
        const targetLabel = target.nameAm || target.name;
        setPendingAction(chatId, {
          type: 'private_community_message',
          recipientKind: target.kind,
          recipientId: target.id,
          recipientName: targetLabel,
        });
        await ctx.reply(
          [
            `🔒 *የግል መልእክት ወደ / Private Message to* *${escapeTelegramMarkdown(targetLabel)}* (${formatRoleLabelBilingual(target.role)})`,
            `መልእክትዎን አሁን ይጻፉና ይላኩ። _(ለመሰረዝ /cancel ይላኩ)_`,
            `Type and send your private message below.`,
          ].join('\n'),
          { parse_mode: 'Markdown' },
        );
        return;
      }
    }

    if (data === 'nav:prayers') {
      await ctx.answerCallbackQuery();
      const prayers = await ensureDefaultPrayerReminders();
      await ctx.reply(formatPrayerScheduleTelegramText(prayers), { parse_mode: 'Markdown' });
      return;
    }

    if (data === 'nav:calendar') {
      await ctx.answerCallbackQuery();
      pendingInputByChat.delete(chatId);
      await safeReplyMarkdown(ctx, formatTelegramOrthodoxCalendarSummary(new Date()), {
        reply_markup: buildCalendarActionsKeyboard(),
      });
      return;
    }

    if (data === 'cal:today') {
      await ctx.answerCallbackQuery();
      pendingInputByChat.delete(chatId);
      const today = getTodayEthiopianDate(new Date());
      await safeReplyMarkdown(ctx, formatTelegramEthiopianDayReport(today, 'ዛሬ', 'Today'), {
        reply_markup: buildCalendarActionsKeyboard(),
      });
      return;
    }

    if (data === 'cal:tomorrow') {
      await ctx.answerCallbackQuery();
      pendingInputByChat.delete(chatId);
      const tomorrow = addDaysEthiopian(getTodayEthiopianDate(new Date()), 1);
      await safeReplyMarkdown(ctx, formatTelegramEthiopianDayReport(tomorrow, 'ነገ', 'Tomorrow'), {
        reply_markup: buildCalendarActionsKeyboard(),
      });
      return;
    }

    if (data === 'cal:month') {
      await ctx.answerCallbackQuery();
      pendingInputByChat.delete(chatId);
      const today = getTodayEthiopianDate(new Date());
      await safeReplyMarkdown(ctx, formatTelegramEthiopianMonthReport(today.year, today.month), {
        reply_markup: buildCalendarActionsKeyboard(),
      });
      return;
    }

    if (data === 'cal:ask') {
      await ctx.answerCallbackQuery();
      setPendingAction(chatId, { type: 'calendar_query' });
      await safeReplyMarkdown(
        ctx,
        [
          `🔍 *ቀን ወይም በዓል ይጠይቁ / Ask About Any Date or Feast*`,
          `የሚፈልጉትን ቀን፣ ወር ወይም የበዓል ስም አሁን ይጻፉ፦`,
          ``,
          `• \`ዛሬ\` / \`ነገ\` / \`ከነገ ወዲያ\` / \`ትናንት\``,
          `• \`ጥር 11\` / \`ታኅሣሥ 29\` / \`ነሐሴ 13\` / \`Hidar 21\``,
          `• \`ትንሣኤ መቼ ነው\` / \`ጥምቀት\` / \`ቅዱስ ሚካኤል\` / \`ዐቢይ ጾም\``,
          `• \`today\` / \`tomorrow\` / \`when is easter\``,
          ``,
          `_(ለመሰረዝ /cancel ይላኩ)_`,
        ].join('\n'),
      );
      return;
    }

    const member = await findOrEnsureMemberByTelegramChatId(chatId);

    if (!member) {
      await ctx.answerCallbackQuery({ text: 'Please register or link your phone via /start first.' });
      return;
    }

    if (data === 'nav:communicant') {
      await ctx.answerCallbackQuery();
      const statusText = member.isCommunicant
        ? '✅ ቆራቢ ነኝ (Communicant)'
        : '⬜ ቆራቢ አይደለሁም (Not Communicant)';
      await ctx.reply(
        [
          `🍞 *የቆራቢ ሁኔታ / Communicant Status*`,
          `የአሁኑ ሁኔታዎ: *${statusText}*`,
          ``,
          `ሁኔታዎን ለማዘመን ከታች ይምረጡ / Tap below to update:`,
        ].join('\n'),
        {
          parse_mode: 'Markdown',
          reply_markup: buildCommunicantKeyboard(member.isCommunicant),
        },
      );
      return;
    }

    if (data === 'comm:set:yes' || data === 'comm:set:no') {
      const nextValue = data === 'comm:set:yes';
      const updated = await updateMemberCommunicantFromTelegram(chatId, nextValue);
      if (!updated) {
        await ctx.answerCallbackQuery({ text: 'Could not update status. Please try /start.' });
        return;
      }
      await ctx.answerCallbackQuery({
        text: nextValue ? '✅ ቆራቢ ነኝ (Communicant)' : '⬜ ቆራቢ አይደለሁም (Not Communicant)',
      });
      try {
        await ctx.editMessageReplyMarkup({
          reply_markup: buildCommunicantKeyboard(updated.isCommunicant),
        });
      } catch {
        // Message markup may already match; safe to ignore
      }
      const statusSummary = updated.isCommunicant
        ? '✅ *ቆራቢ ነኝ (Communicant)* ተብሎ ተመዝግቧል።'
        : '⬜ *ቆራቢ አይደለሁም (Not Communicant)* ተብሎ ተመዝግቧል።';
      await ctx.reply(
        [
          `🍞 *የቆራቢ ሁኔታ ተዘምኗል / Communicant Status Updated*`,
          statusSummary,
          ``,
          `በማንኛውም ጊዜ /communicant ብለው መቀየር ይችላሉ።`,
        ].join('\n'),
        { parse_mode: 'Markdown', reply_markup: buildMemberHomeKeyboard() },
      );
      return;
    }

    if (data === 'nav:events') {
      await ctx.answerCallbackQuery();
      await replyWithUpcomingEvents(chatId, member.id, (text, markup) =>
        safeReplyMarkdown(ctx, text, { reply_markup: markup }),
      );
      return;
    }

    if (data === 'nav:appointment') {
      await ctx.answerCallbackQuery();
      const nextCons = await getNextUpcomingConsultationForMember(member.id);
      if (!nextCons) {
        await ctx.reply('You do not have an upcoming consultation scheduled right now.');
        return;
      }
      const dateEth = formatParishDate(new Date(nextCons.scheduledStart), 'ethiopian', 'am', true);
      const timeEth = formatEatTime(new Date(nextCons.scheduledStart), 'am');
      await ctx.reply(`📅 *Your Upcoming Consultation*\n${dateEth} · ⏰ ${timeEth}`, {
        parse_mode: 'Markdown',
        reply_markup: buildConsultationInlineKeyboard(nextCons.id),
      });
      return;
    }

    if (data === 'dm:priest') {
      await ctx.answerCallbackQuery();
      setPendingAction(chatId, { type: 'direct_message', channel: 'priest' });
      await ctx.reply(
        '🕊️ *Private Message to Megabe Aelaf*\nType your message now and send it. (Send /cancel to stop.)',
        { parse_mode: 'Markdown' },
      );
      return;
    }

    if (data === 'dm:leader') {
      await ctx.answerCallbackQuery();
      setPendingAction(chatId, { type: 'direct_message', channel: 'group_leader' });
      await ctx.reply(
        '👥 *Private Message to Community Organizer*\nType your message now and send it. (Send /cancel to stop.)',
        { parse_mode: 'Markdown' },
      );
      return;
    }

    if (data.startsWith('evlike:')) {
      const eventId = Number(data.split(':')[1]);
      if (!Number.isInteger(eventId) || eventId <= 0) {
        await ctx.answerCallbackQuery({ text: 'Invalid event.' });
        return;
      }
      const res = await toggleEventLikeFromTelegram(member.id, eventId);
      if ('error' in res) {
        await ctx.answerCallbackQuery({ text: res.error });
        return;
      }
      await ctx.answerCallbackQuery({
        text: res.liked ? `❤️ Liked! (${res.likeCount})` : `Like removed (${res.likeCount})`,
      });
      // Live-update the like count on the event post buttons
      try {
        const counts = (await getEventSocialCountsMap([eventId])).get(eventId) ?? {
          likeCount: res.likeCount,
          commentCount: 0,
        };
        await ctx.editMessageReplyMarkup({
          reply_markup: buildEventInlineKeyboard(eventId, counts.likeCount, counts.commentCount),
        });
      } catch {
        // Ignore if message cannot be edited (e.g., unchanged markup)
      }
      return;
    }

    if (data.startsWith('evcomment:')) {
      const eventId = Number(data.split(':')[1]);
      if (!Number.isInteger(eventId) || eventId <= 0) {
        await ctx.answerCallbackQuery({ text: 'Invalid event.' });
        return;
      }
      const info = await listEventCommentsForTelegram(member.id, eventId);
      if ('error' in info) {
        await ctx.answerCallbackQuery({ text: info.error });
        return;
      }
      await ctx.answerCallbackQuery();
      setPendingAction(chatId, {
        type: 'event_comment',
        eventId,
        eventTitle: info.event.titleEn,
      });
      await safeReplyMarkdown(
        ctx,
        `💬 *Comment on ${escapeTelegramMarkdown(info.event.titleEn)}*\nReply with your comment below (or send /cancel):`,
      );
      return;
    }

    if (data.startsWith('evcomments:')) {
      const eventId = Number(data.split(':')[1]);
      if (!Number.isInteger(eventId) || eventId <= 0) {
        await ctx.answerCallbackQuery({ text: 'Invalid event.' });
        return;
      }
      const res = await listEventCommentsForTelegram(member.id, eventId);
      if ('error' in res) {
        await ctx.answerCallbackQuery({ text: res.error });
        return;
      }
      await ctx.answerCallbackQuery();
      if (res.comments.length === 0) {
        await safeReplyMarkdown(
          ctx,
          `💬 No comments yet on *${escapeTelegramMarkdown(res.event.titleEn)}*. Tap *Comment* to be the first!`,
        );
        return;
      }
      const lines = [
        `💬 *Comments on ${escapeTelegramMarkdown(res.event.titleEn)}*`,
        ``,
        ...res.comments.map(
          (c) => `• *${escapeTelegramMarkdown(c.memberName)}*: ${escapeTelegramMarkdown(c.body)}`,
        ),
      ];
      await safeReplyMarkdown(ctx, lines.join('\n'));
      return;
    }

    if (data.startsWith('cons:')) {
      const [, actionKey, idStr] = data.split(':');
      const consId = Number(idStr);
      if (!Number.isInteger(consId) || consId <= 0) {
        await ctx.answerCallbackQuery({ text: 'Invalid appointment.' });
        return;
      }
      const mappedAction =
        actionKey === 'confirm'
          ? 'confirmed'
          : actionKey === 'resched'
            ? 'reschedule_requested'
            : 'declined';

      const res = await handleMemberConsultationCallback(member.id, consId, mappedAction);
      if ('error' in res) {
        await ctx.answerCallbackQuery({ text: res.error });
        return;
      }

      await ctx.answerCallbackQuery({ text: 'Updated!' });
      if (res.status === 'confirmed') {
        await ctx.reply('✅ Thank you! Your consultation is confirmed.');
      } else if (res.status === 'declined') {
        await ctx.reply('Your appointment was declined. Megabe Aelaf has been informed.');
      } else if (res.rescheduledTo) {
        const newDate = formatParishDate(new Date(res.rescheduledTo), 'ethiopian', 'am', true);
        const newTime = formatEatTime(new Date(res.rescheduledTo), 'am');
        await ctx.reply(
          `🔄 Rescheduled automatically!\nNew appointment:\n📅 ${newDate}\n⏰ ${newTime}`,
        );
      } else {
        await ctx.reply(
          '🔄 Reschedule request recorded. Megabe Aelaf will book a new time for you soon.',
        );
      }

      const priestChatId = await getPriestTelegramChatIdByPriestId(res.priestId);
      if (priestChatId && res.status !== 'confirmed') {
        const displayLabel = formatNameWithChristianName(
          member.christianName,
          member.fullNameAm || member.fullName,
        );
        await sendTelegramText(
          priestChatId,
          `ℹ️ *Consultation Update*: ${escapeTelegramMarkdown(displayLabel)} selected *${escapeTelegramMarkdown(res.status.replace(/_/g, ' '))}*.`,
        );
      }
      return;
    }

    if (data.startsWith('ev:')) {
      const [, statusKey, idStr] = data.split(':');
      const eventId = Number(idStr);
      const rsvpStatus =
        statusKey === 'going' ? 'going' : statusKey === 'maybe' ? 'maybe' : 'declined';
      if (!Number.isInteger(eventId) || eventId <= 0) {
        await ctx.answerCallbackQuery({ text: 'Invalid event.' });
        return;
      }
      const res = await upsertMemberEventRsvpFromBot(member.id, eventId, rsvpStatus);
      if ('error' in res) {
        await ctx.answerCallbackQuery({ text: res.error });
        return;
      }
      await ctx.answerCallbackQuery({ text: `RSVP saved: ${rsvpStatus}` });
      await safeReplyMarkdown(
        ctx,
        `✅ Your RSVP for *${escapeTelegramMarkdown(res.eventTitle)}* is saved as: *${rsvpStatus}*.`,
      );
    }
  });
}

function schedulePollingRetry(bot: Bot): void {
  if (shuttingDown || pollingRetryTimer) {
    return;
  }
  conflictRetryCount += 1;
  const delayMs = Math.min(60_000, 15_000 * Math.pow(2, Math.min(conflictRetryCount - 1, 2)));
  pollingRetryTimer = setTimeout(() => {
    pollingRetryTimer = null;
    if (shuttingDown || botInstance !== bot || bot.isRunning()) {
      return;
    }
    startBotPollingSafely(bot);
  }, delayMs);
  pollingRetryTimer.unref?.();
}

function startBotPollingSafely(bot: Bot): void {
  if (shuttingDown || bot.isRunning()) {
    return;
  }

  bot
    .start({
      onStart: () => {
        botStarted = true;
        conflictRetryCount = 0;
        console.log(`Telegram Bot long-polling active (@${botUsername})`);
      },
    })
    .catch((err: unknown) => {
      botStarted = false;
      if (shuttingDown) {
        return;
      }
      if (err instanceof GrammyError && err.error_code === 409) {
        console.warn(
          'Telegram Bot polling paused (409 Conflict: another instance is currently polling with this token). Outbound messages remain active; will retry automatically.',
        );
        schedulePollingRetry(bot);
        return;
      }
      console.error('Telegram Bot polling stopped unexpectedly:', err);
      schedulePollingRetry(bot);
    });
}

export async function stopTelegramBot(): Promise<void> {
  shuttingDown = true;
  if (pollingRetryTimer) {
    clearTimeout(pollingRetryTimer);
    pollingRetryTimer = null;
  }
  botStarted = false;
  if (botInstance && botInstance.isRunning()) {
    try {
      await botInstance.stop();
    } catch (err) {
      console.warn('Telegram Bot stop warning:', err);
    }
  }
}

export async function ensureTelegramWebhookRegistered(
  preferredBaseUrl?: string | null,
): Promise<{ ok: boolean; webhookUrl: string | null; error?: string }> {
  await initializeTelegramBot();
  if (!botInstance) {
    const tokenPresent = Boolean(process.env['TELEGRAM_BOT_TOKEN']?.trim());
    return {
      ok: false,
      webhookUrl: null,
      error: !tokenPresent
        ? 'TELEGRAM_BOT_TOKEN is missing in server environment variables.'
        : lastInitError || 'Telegram bot failed to initialize.',
    };
  }

  const baseUrl =
    normalizePublicHttpsBaseUrl(preferredBaseUrl) ??
    normalizePublicHttpsBaseUrl(process.env['APP_URL']);

  if (!baseUrl) {
    return { ok: true, webhookUrl: registeredWebhookUrl };
  }

  const targetWebhookUrl = `${baseUrl}/api/telegram/webhook`;
  if (
    registeredWebhookUrl === targetWebhookUrl &&
    Date.now() - lastWebhookRegisteredAt < WEBHOOK_REVERIFY_MS
  ) {
    return { ok: true, webhookUrl: targetWebhookUrl };
  }

  const secret = getEffectiveWebhookSecret();
  if (!secret) {
    return { ok: false, webhookUrl: null, error: 'Could not derive Telegram webhook secret.' };
  }

  try {
    if (pollingRetryTimer) {
      clearTimeout(pollingRetryTimer);
      pollingRetryTimer = null;
    }
    if (botInstance.isRunning()) {
      await botInstance.stop();
      botStarted = false;
    }

    await botInstance.api.setWebhook(targetWebhookUrl, {
      secret_token: secret,
      drop_pending_updates: false,
    });
    registeredWebhookUrl = targetWebhookUrl;
    lastWebhookRegisteredAt = Date.now();
    console.log(`Telegram Bot webhook registered automatically: ${targetWebhookUrl}`);
    return { ok: true, webhookUrl: targetWebhookUrl };
  } catch (err) {
    const msg = sanitizeTelegramError(err);
    console.error(`Telegram setWebhook failed for ${targetWebhookUrl}:`, msg);
    return { ok: false, webhookUrl: registeredWebhookUrl, error: msg };
  }
}

export async function syncPendingTelegramUpdatesFallback(
  preferredBaseUrl?: string | null,
): Promise<{ ok: boolean; processed: number; error?: string }> {
  if (activeFallbackSyncPromise) {
    return activeFallbackSyncPromise;
  }

  activeFallbackSyncPromise = (async () => {
    await initializeTelegramBot();
    if (!botInstance) {
      return {
        ok: false,
        processed: 0,
        error: lastInitError || 'Telegram bot is not initialized.',
      };
    }

    const bot = botInstance;
    const baseUrlToRestore =
      normalizePublicHttpsBaseUrl(preferredBaseUrl) ??
      (registeredWebhookUrl ? registeredWebhookUrl.replace(/\/api\/telegram\/webhook$/, '') : null) ??
      normalizePublicHttpsBaseUrl(process.env['APP_URL']);

    let processed = 0;
    try {
      if (bot.isRunning()) {
        await bot.stop();
        botStarted = false;
      }

      // Temporarily detach webhook without dropping queued updates so getUpdates can read pending /start & contacts
      await bot.api.deleteWebhook({ drop_pending_updates: false });
      registeredWebhookUrl = null;
      lastWebhookRegisteredAt = 0;

      const updates = await bot.api.getUpdates({ limit: 100, timeout: 0 });
      let maxUpdateId = 0;

      for (const upd of updates) {
        if (upd.update_id > maxUpdateId) {
          maxUpdateId = upd.update_id;
        }
        try {
          await bot.handleUpdate(upd);
          processed += 1;
        } catch (handleErr) {
          console.error(
            `getUpdates fallback failed to handle update ${upd.update_id}:`,
            sanitizeTelegramError(handleErr),
          );
        }
      }

      if (maxUpdateId > 0) {
        // Acknowledge processed updates on Telegram so they are not re-delivered
        await bot.api.getUpdates({ offset: maxUpdateId + 1, limit: 1, timeout: 0 }).catch(() => {});
      }

      return { ok: true, processed };
    } catch (err) {
      const msg = sanitizeTelegramError(err);
      console.error('Telegram getUpdates fallback failed:', msg);
      return { ok: false, processed, error: msg };
    } finally {
      if (baseUrlToRestore) {
        await ensureTelegramWebhookRegistered(baseUrlToRestore).catch((restoreErr) => {
          console.error(
            'Failed to restore Telegram webhook after getUpdates fallback:',
            sanitizeTelegramError(restoreErr),
          );
        });
      } else if (process.env['NODE_ENV'] !== 'production' && !shuttingDown && botInstance === bot) {
        startBotPollingSafely(bot);
      }
      activeFallbackSyncPromise = null;
    }
  })();

  return activeFallbackSyncPromise;
}

export async function initializeTelegramBot(): Promise<void> {
  if (botInstance) {
    return;
  }
  if (activeInitPromise) {
    return activeInitPromise;
  }

  activeInitPromise = (async () => {
    const token = process.env['TELEGRAM_BOT_TOKEN']?.trim();
    if (!token) {
      lastInitError = 'TELEGRAM_BOT_TOKEN is missing in server environment variables.';
      console.log('Telegram Bot: TELEGRAM_BOT_TOKEN not set — running in queue-only mode ($0).');
      return;
    }

    shuttingDown = false;

    try {
      const bot = new Bot(token);
      bot.catch((err) => {
        console.error('Telegram Bot middleware error:', sanitizeTelegramError(err.error));
      });
      registerBotHandlers(bot, token);

      // bot.init() fetches getMe() and prepares bot.handleUpdate() for webhook mode
      await bot.init();
      botInstance = bot;
      botUsername = bot.botInfo.username ?? null;
      lastInitError = null;
      console.log(`Telegram Bot connected as @${botUsername}`);

      const desiredBotName = 'የመጋቤ አእላፍ የንስሐ ልጆች ማስተባበሪያ';
      if (bot.botInfo.first_name !== desiredBotName) {
        await bot.api.setMyName(desiredBotName).catch((nameErr) => {
          console.warn('Telegram setMyName skipped:', sanitizeTelegramError(nameErr));
        });
      }

      await bot.api
        .setMyCommands([
          { command: 'start', description: 'መነሻ / Register or open main menu' },
          { command: 'link', description: 'ስልክ ቁጥር አገናኝ / Link your phone number' },
          { command: 'private', description: 'የግል መልእክት / Private message to anyone' },
          { command: 'public', description: 'የጋራ መልእክት / Public message for everyone' },
          { command: 'communicant', description: 'የቆራቢ ሁኔታ / Update Communicant status' },
          { command: 'events', description: 'መርሐ ግብራት / Upcoming events' },
          { command: 'appointment', description: 'ቀጠሮዬ / My upcoming consultation' },
          { command: 'receipt', description: 'የመዋጮ ደረሰኝ / Send contribution receipt' },
          { command: 'prayers', description: 'ሰባቱ ጊዜያተ ጸሎት / Daily prayer times' },
          { command: 'calendar', description: 'የበዓላት ቀን መቁጠሪያ / Ask today, tomorrow, or any feast' },
        ])
        .catch((cmdErr) => {
          console.warn('Telegram setMyCommands skipped:', sanitizeTelegramError(cmdErr));
        });

      const publicAppBaseUrl = normalizePublicHttpsBaseUrl(process.env['APP_URL']);
      if (publicAppBaseUrl) {
        await ensureTelegramWebhookRegistered(publicAppBaseUrl);
      } else if (process.env['NODE_ENV'] !== 'production') {
        await bot.api.deleteWebhook({ drop_pending_updates: false });
        startBotPollingSafely(bot);
      } else {
        console.log(
          'Telegram Bot ready in production; webhook will auto-register on first request host if APP_URL is unset.',
        );
      }
    } catch (err) {
      const msg = sanitizeTelegramError(err);
      lastInitError = msg;
      console.error('Telegram Bot failed to initialize (check TELEGRAM_BOT_TOKEN):', msg);
      botInstance = null;
      botUsername = null;
      botStarted = false;
    } finally {
      activeInitPromise = null;
    }
  })();

  return activeInitPromise;
}
