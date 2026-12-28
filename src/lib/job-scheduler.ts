import cron from 'node-cron';
import {
  buildPriestMorningBriefingText,
  getConsultationWithMemberForNotify,
  listActivePriestsForBriefing,
  listDueQueuedMessages,
  listUpcomingConsultationsNeedingReminder,
  markConsultationReminderSent,
  markScheduledMessageFailed,
  markScheduledMessageSent,
  resolveTelegramRecipientsForMessage,
} from '../db/messaging-queries.ts';
import {
  listActivePriestIdsForAutoSchedule,
  runAutoSchedulerForPriest,
} from '../db/pastoral-queries.ts';
import {
  getOrCreateParishSettings,
  recordAutoScheduleRun,
} from '../db/queries.ts';
import {
  ensureDefaultPrayerReminders,
  formatPrayerReminderTelegramText,
  getPrayerReminderById,
  listAllPrayerTelegramChatIds,
  markPrayerReminderSent,
} from '../db/prayer-queries.ts';
import { getEventSocialCountsMap } from '../db/engagement-queries.ts';
import { getEatDateParts } from './ethiopian-calendar.ts';
import {
  buildEventInlineKeyboard,
  getTelegramBotInstance,
  getTelegramBotStatus,
  initializeTelegramBot,
  sendConsultationNotification,
  sendTelegramText,
} from './telegram-bot.ts';

let schedulerStarted = false;
let activeCyclePromise: Promise<DispatchCycleResult> | null = null;
let rerunCycleRequested = false;
let isRunningPrayerCycle = false;
let isRunningBriefingCycle = false;
const lastBriefingSentDateByPriest = new Map<number, string>();
let activeAutoSchedulePromise: Promise<BackgroundAutoScheduleResult> | null = null;
let rerunAutoScheduleRequested = false;

export interface BackgroundAutoScheduleResult {
  enabled: boolean;
  skipped: boolean;
  priestsChecked: number;
  scheduledCount: number;
  notifiedCount: number;
  lastError?: string;
}

export interface DispatchCycleResult {
  botConfigured: boolean;
  messagesDispatched: number;
  eligibleRecipients: number;
  recipientsDelivered: number;
  failedDeliveries: number;
  consultationRemindersSent: number;
  lastError?: string;
}

async function ensureBotReadyForDispatch(): Promise<boolean> {
  if (!getTelegramBotInstance() && process.env['TELEGRAM_BOT_TOKEN']?.trim()) {
    await initializeTelegramBot().catch((err) => {
      console.error('Telegram bot lazy init before dispatch failed:', err);
    });
  }
  return getTelegramBotStatus().configured;
}

function getEatDateKey(now: Date = new Date()): {
  eatDateKey: string;
  hour: number;
  minute: number;
} {
  const eat = getEatDateParts(now);
  const eatDateKey = `${eat.year}-${String(eat.month).padStart(2, '0')}-${String(eat.day).padStart(2, '0')}`;
  return { eatDateKey, hour: eat.hour, minute: eat.minute };
}

function sleepMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function sendTelegramTextWithRateLimitRetry(
  chatId: string,
  text: string,
  replyMarkup?: ReturnType<typeof buildEventInlineKeyboard>,
): Promise<{ ok: boolean; error?: string }> {
  let delivery = await sendTelegramText(chatId, text, replyMarkup);
  if (!delivery.ok && delivery.retryAfterSeconds !== undefined) {
    const waitMs = Math.min(10_000, Math.max(1000, (delivery.retryAfterSeconds + 1) * 1000));
    await sleepMs(waitMs);
    delivery = await sendTelegramText(chatId, text, replyMarkup);
  }
  return delivery;
}

async function broadcastPrayerTextToChatIds(
  chatIds: string[],
  text: string,
): Promise<{ sent: number; failed: number; lastError?: string }> {
  let sent = 0;
  let failed = 0;
  let lastError: string | undefined;
  const shouldPace = chatIds.length > 10;

  for (let i = 0; i < chatIds.length; i++) {
    const chatId = chatIds[i];
    const delivery = await sendTelegramTextWithRateLimitRetry(chatId, text);
    if (delivery.ok) {
      sent++;
    } else {
      failed++;
      if (delivery.error) lastError = delivery.error;
    }
    if (shouldPace && i < chatIds.length - 1) {
      await sleepMs(40);
    }
  }

  return { sent, failed, ...(lastError ? { lastError } : {}) };
}

export async function dispatchDuePrayerRemindersIfNeeded(): Promise<{
  botConfigured: boolean;
  prayersDispatched: number;
  recipientsDelivered: number;
}> {
  const ready = await ensureBotReadyForDispatch();
  if (!ready) {
    return { botConfigured: false, prayersDispatched: 0, recipientsDelivered: 0 };
  }

  if (isRunningPrayerCycle) {
    return { botConfigured: true, prayersDispatched: 0, recipientsDelivered: 0 };
  }

  isRunningPrayerCycle = true;
  let prayersDispatched = 0;
  let recipientsDelivered = 0;

  try {
    const { eatDateKey, hour, minute } = getEatDateKey(new Date());
    const nowMinutes = hour * 60 + minute;
    const prayers = await ensureDefaultPrayerReminders();

    const duePrayers = prayers.filter((p) => {
      if (!p.isEnabled) return false;
      if (p.lastSentEatDate === eatDateKey) return false;
      const targetMinutes = p.eatHour * 60 + p.eatMinute;
      // Trigger at exact minute or within a 15-minute grace window (safe across hour boundaries)
      return nowMinutes >= targetMinutes && nowMinutes <= targetMinutes + 15;
    });

    if (duePrayers.length === 0) {
      return { botConfigured: true, prayersDispatched: 0, recipientsDelivered: 0 };
    }

    const chatIds = await listAllPrayerTelegramChatIds();
    for (const prayer of duePrayers) {
      const text = formatPrayerReminderTelegramText(prayer);
      const { sent, failed, lastError } = await broadcastPrayerTextToChatIds(chatIds, text);
      recipientsDelivered += sent;

      if (chatIds.length > 0 && sent === 0) {
        console.warn(
          `Prayer reminder "${prayer.nameEn}" failed for all ${chatIds.length} recipient(s); will retry on next tick. Last error: ${lastError ?? 'unknown'}`,
        );
        continue;
      }

      if (failed > 0) {
        console.warn(
          `Prayer reminder "${prayer.nameEn}" delivered to ${sent}/${chatIds.length} recipient(s) (${failed} failed).`,
        );
      }

      await markPrayerReminderSent(prayer.id, eatDateKey, sent);
      prayersDispatched++;
    }
  } catch (err) {
    console.error('Daily prayer reminder cycle error:', err);
  } finally {
    isRunningPrayerCycle = false;
  }

  return { botConfigured: true, prayersDispatched, recipientsDelivered };
}

export async function dispatchDuePriestMorningBriefingsIfNeeded(): Promise<{
  botConfigured: boolean;
  briefingsSent: number;
}> {
  const ready = await ensureBotReadyForDispatch();
  if (!ready) {
    return { botConfigured: false, briefingsSent: 0 };
  }
  if (isRunningBriefingCycle) {
    return { botConfigured: true, briefingsSent: 0 };
  }

  isRunningBriefingCycle = true;
  let briefingsSent = 0;

  try {
    const { eatDateKey, hour, minute } = getEatDateKey(new Date());
    for (const [pid, sentDate] of lastBriefingSentDateByPriest.entries()) {
      if (sentDate !== eatDateKey) {
        lastBriefingSentDateByPriest.delete(pid);
      }
    }
    // Send during the first 15 minutes of the priest's configured EAT morning briefing hour
    if (minute > 15) {
      return { botConfigured: true, briefingsSent: 0 };
    }

    const priestsDue = await listActivePriestsForBriefing(hour);
    for (const p of priestsDue) {
      if (!p.telegramChatId) continue;
      if (lastBriefingSentDateByPriest.get(p.priestId) === eatDateKey) continue;
      const text = await buildPriestMorningBriefingText(p.priestId, { escapeMarkdown: true });
      const delivery = await sendTelegramTextWithRateLimitRetry(p.telegramChatId, text);
      if (delivery.ok) {
        lastBriefingSentDateByPriest.set(p.priestId, eatDateKey);
        briefingsSent++;
      }
    }
  } catch (err) {
    console.error('Priest morning briefing dispatch error:', err);
  } finally {
    isRunningBriefingCycle = false;
  }

  return { botConfigured: true, briefingsSent };
}

export async function sendPrayerReminderNow(prayerId: number): Promise<{
  ok: boolean;
  sentCount: number;
  eligibleCount?: number;
  failedCount?: number;
  error?: string;
  status?: number;
}> {
  const prayer = await getPrayerReminderById(prayerId);
  if (!prayer) {
    return { ok: false, sentCount: 0, error: 'Prayer reminder not found.', status: 404 };
  }

  const ready = await ensureBotReadyForDispatch();
  if (!ready) {
    return {
      ok: false,
      sentCount: 0,
      error:
        'TELEGRAM_BOT_TOKEN is not configured yet. Add your free @BotFather token in Secrets to send live Telegram reminders.',
      status: 503,
    };
  }

  const chatIds = await listAllPrayerTelegramChatIds();
  const text = formatPrayerReminderTelegramText(prayer);
  const { sent, failed, lastError } = await broadcastPrayerTextToChatIds(chatIds, text);

  if (chatIds.length > 0 && sent === 0) {
    return {
      ok: false,
      sentCount: 0,
      eligibleCount: chatIds.length,
      failedCount: failed,
      error: lastError ?? 'Failed to deliver prayer reminder to linked Telegram recipients.',
      status: 502,
    };
  }

  const { eatDateKey } = getEatDateKey(new Date());
  await markPrayerReminderSent(prayer.id, eatDateKey, sent);
  return { ok: true, sentCount: sent, eligibleCount: chatIds.length, failedCount: failed };
}

async function runSingleDispatchPass(): Promise<DispatchCycleResult> {
  let messagesDispatched = 0;
  let eligibleRecipients = 0;
  let recipientsDelivered = 0;
  let failedDeliveries = 0;
  let consultationRemindersSent = 0;
  let lastError: string | undefined;

  try {
    const now = new Date();

    // 1. Dispatch due scheduled messages (announcements, private messages, contribution/event reminders)
    const dueMessages = await listDueQueuedMessages(now);
    for (const msg of dueMessages) {
      const recipients = await resolveTelegramRecipientsForMessage({
        messageType: msg.messageType,
        groupId: msg.groupId,
        targetMemberId: msg.targetMemberId,
        targetUserId: msg.targetUserId,
      });

      let replyMarkup;
      if (msg.messageType === 'event' && msg.eventId) {
        const social = (await getEventSocialCountsMap([msg.eventId])).get(msg.eventId) ?? {
          likeCount: 0,
          commentCount: 0,
        };
        replyMarkup = buildEventInlineKeyboard(msg.eventId, social.likeCount, social.commentCount);
      }

      let sent = 0;
      let eligibleForMsg = 0;
      const shouldPace = recipients.length > 10;
      for (let i = 0; i < recipients.length; i++) {
        const r = recipients[i];
        if (!r.telegramChatId) continue;
        eligibleRecipients++;
        eligibleForMsg++;
        const delivery = await sendTelegramTextWithRateLimitRetry(
          r.telegramChatId,
          msg.bodyText,
          replyMarkup,
        );
        if (delivery.ok) {
          sent++;
          recipientsDelivered++;
        } else {
          failedDeliveries++;
          if (delivery.error) lastError = delivery.error;
        }
        if (shouldPace && i < recipients.length - 1) {
          await sleepMs(40);
        }
      }

      if (eligibleForMsg > 0 && sent === 0) {
        await markScheduledMessageFailed(msg.id);
      } else {
        await markScheduledMessageSent(msg.id, sent);
      }
      messagesDispatched++;
    }

    // 2. Dispatch upcoming consultation reminders (within next 24h) with Confirm/Reschedule/Decline buttons
    const upcomingReminders = await listUpcomingConsultationsNeedingReminder(now, 24);
    for (const item of upcomingReminders) {
      if (!item.telegramChatId) continue;
      const delivery = await sendConsultationNotification({
        consultationId: item.consultationId,
        telegramChatId: item.telegramChatId,
        memberName: item.memberName,
        scheduledStart: new Date(item.scheduledStart),
        mode: item.mode,
        isReminder: true,
      });
      if (delivery.ok) {
        await markConsultationReminderSent(item.consultationId);
        consultationRemindersSent++;
      }
    }
  } catch (err) {
    console.error('Background reminder dispatcher cycle error:', err);
    lastError = err instanceof Error ? err.message : String(err);
  }

  return {
    botConfigured: true,
    messagesDispatched,
    eligibleRecipients,
    recipientsDelivered,
    failedDeliveries,
    consultationRemindersSent,
    ...(lastError ? { lastError } : {}),
  };
}

export async function dispatchDueMessagesAndReminders(): Promise<DispatchCycleResult> {
  const ready = await ensureBotReadyForDispatch();
  if (!ready) {
    const status = getTelegramBotStatus();
    return {
      botConfigured: false,
      messagesDispatched: 0,
      eligibleRecipients: 0,
      recipientsDelivered: 0,
      failedDeliveries: 0,
      consultationRemindersSent: 0,
      ...(status.lastError ? { lastError: status.lastError } : {}),
    };
  }

  if (activeCyclePromise) {
    // Coalesce into the in-flight loop and trigger a follow-up pass so newly queued events are dispatched immediately
    rerunCycleRequested = true;
    return activeCyclePromise;
  }

  const runLoop = async (): Promise<DispatchCycleResult> => {
    let aggregate: DispatchCycleResult = {
      botConfigured: true,
      messagesDispatched: 0,
      eligibleRecipients: 0,
      recipientsDelivered: 0,
      failedDeliveries: 0,
      consultationRemindersSent: 0,
    };

    try {
      do {
        rerunCycleRequested = false;
        const pass = await runSingleDispatchPass();
        aggregate = {
          botConfigured: true,
          messagesDispatched: aggregate.messagesDispatched + pass.messagesDispatched,
          eligibleRecipients: aggregate.eligibleRecipients + pass.eligibleRecipients,
          recipientsDelivered: aggregate.recipientsDelivered + pass.recipientsDelivered,
          failedDeliveries: aggregate.failedDeliveries + pass.failedDeliveries,
          consultationRemindersSent:
            aggregate.consultationRemindersSent + pass.consultationRemindersSent,
          ...(pass.lastError ? { lastError: pass.lastError } : aggregate.lastError ? { lastError: aggregate.lastError } : {}),
        };
      } while (rerunCycleRequested);
    } finally {
      activeCyclePromise = null;
    }

    return aggregate;
  };

  activeCyclePromise = runLoop();
  return activeCyclePromise;
}

async function runSingleAutoSchedulePass(opts?: {
  force?: boolean;
  priestId?: number;
}): Promise<BackgroundAutoScheduleResult> {
  try {
    const parish = await getOrCreateParishSettings();
    if (!opts?.force && !parish.autoScheduleEnabled) {
      return {
        enabled: false,
        skipped: true,
        priestsChecked: 0,
        scheduledCount: 0,
        notifiedCount: 0,
      };
    }

    const priestIds = opts?.priestId
      ? [opts.priestId]
      : await listActivePriestIdsForAutoSchedule();

    const horizonDays = Math.max(3, Math.min(60, parish.autoScheduleHorizonDays || 14));
    let totalScheduled = 0;
    let totalNotified = 0;
    const newlyCreatedSessionIds: number[] = [];

    for (const pid of priestIds) {
      try {
        // replanPending=false preserves all confirmed, priest-locked, and valid pending calls,
        // while automatically filling newly due/added members and rebalancing if overloaded or outside hours.
        const res = await runAutoSchedulerForPriest(pid, horizonDays, 'phone', false);
        totalScheduled += res.scheduledCount;
        for (const s of res.sessions) {
          newlyCreatedSessionIds.push(s.id);
        }
      } catch (priestErr) {
        console.error(`Background auto-scheduler failed for priest ${pid}:`, priestErr);
      }
    }

    if (parish.autoScheduleNotifyMembers && newlyCreatedSessionIds.length > 0) {
      const botReady = await ensureBotReadyForDispatch();
      if (botReady) {
        const shouldPace = newlyCreatedSessionIds.length > 10;
        for (let i = 0; i < newlyCreatedSessionIds.length; i++) {
          const sessionId = newlyCreatedSessionIds[i];
          try {
            const notifyInfo = await getConsultationWithMemberForNotify(sessionId);
            if (notifyInfo?.telegramChatId) {
              let delivery = await sendConsultationNotification({
                consultationId: notifyInfo.consultationId,
                telegramChatId: notifyInfo.telegramChatId,
                memberName: notifyInfo.memberName,
                scheduledStart: new Date(notifyInfo.scheduledStart),
                mode: notifyInfo.mode,
                isReminder: false,
              });
              if (!delivery.ok && delivery.retryAfterSeconds !== undefined) {
                const waitMs = Math.min(10_000, Math.max(1000, (delivery.retryAfterSeconds + 1) * 1000));
                await sleepMs(waitMs);
                delivery = await sendConsultationNotification({
                  consultationId: notifyInfo.consultationId,
                  telegramChatId: notifyInfo.telegramChatId,
                  memberName: notifyInfo.memberName,
                  scheduledStart: new Date(notifyInfo.scheduledStart),
                  mode: notifyInfo.mode,
                  isReminder: false,
                });
              }
              if (delivery.ok) {
                totalNotified++;
              }
            }
          } catch (notifyErr) {
            console.error(
              `Background auto-schedule private Telegram notify failed for consultation ${sessionId}:`,
              notifyErr,
            );
          }
          if (shouldPace && i < newlyCreatedSessionIds.length - 1) {
            await sleepMs(40);
          }
        }
      }
    }

    await recordAutoScheduleRun(totalScheduled);

    if (totalScheduled > 0) {
      console.log(
        `Background auto-scheduler planned ${totalScheduled} consultation(s) across ${priestIds.length} priest(s) (${totalNotified} notified privately on Telegram).`,
      );
    }

    return {
      enabled: parish.autoScheduleEnabled,
      skipped: false,
      priestsChecked: priestIds.length,
      scheduledCount: totalScheduled,
      notifiedCount: totalNotified,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error('Background auto-scheduler cycle error:', err);
    return {
      enabled: true,
      skipped: false,
      priestsChecked: 0,
      scheduledCount: 0,
      notifiedCount: 0,
      lastError: msg,
    };
  }
}

export async function runBackgroundAutoScheduleCycle(opts?: {
  force?: boolean;
  priestId?: number;
}): Promise<BackgroundAutoScheduleResult> {
  if (activeAutoSchedulePromise) {
    rerunAutoScheduleRequested = true;
    return activeAutoSchedulePromise;
  }

  const runLoop = async (): Promise<BackgroundAutoScheduleResult> => {
    let lastResult: BackgroundAutoScheduleResult = {
      enabled: true,
      skipped: false,
      priestsChecked: 0,
      scheduledCount: 0,
      notifiedCount: 0,
    };
    let aggregateScheduled = 0;
    let aggregateNotified = 0;

    try {
      let currentOpts = opts;
      do {
        rerunAutoScheduleRequested = false;
        const pass = await runSingleAutoSchedulePass(currentOpts);
        currentOpts = undefined;
        aggregateScheduled += pass.scheduledCount;
        aggregateNotified += pass.notifiedCount;
        lastResult = {
          ...pass,
          scheduledCount: aggregateScheduled,
          notifiedCount: aggregateNotified,
        };
      } while (rerunAutoScheduleRequested);
    } finally {
      activeAutoSchedulePromise = null;
    }

    return lastResult;
  };

  activeAutoSchedulePromise = runLoop();
  return activeAutoSchedulePromise;
}

export function triggerBackgroundAutoScheduleIfEnabled(priestId?: number): void {
  void runBackgroundAutoScheduleCycle({ force: false, priestId }).catch((err) => {
    console.error('Triggered background auto-schedule failed:', err);
  });
}

export function startBackgroundJobScheduler(): void {
  if (schedulerStarted) return;
  schedulerStarted = true;

  // Ensure default 7 Ethiopian Orthodox prayer times exist on startup
  void ensureDefaultPrayerReminders().catch((err) => {
    console.error('Failed to seed default prayer reminders:', err);
  });

  // Every 1 minute: dispatch due scheduled messages, consultation reminders, 7-hour prayers, and priest morning briefings
  cron.schedule('* * * * *', () => {
    void dispatchDueMessagesAndReminders();
    void dispatchDuePrayerRemindersIfNeeded();
    void dispatchDuePriestMorningBriefingsIfNeeded();
  });

  // Every hour at :05: automatically schedule any due members in the background when enabled
  cron.schedule('5 * * * *', () => {
    void runBackgroundAutoScheduleCycle({ force: false });
  });

  // Initial background auto-schedule check shortly after server startup
  const startupTimer = setTimeout(() => {
    void runBackgroundAutoScheduleCycle({ force: false });
  }, 15_000);
  startupTimer.unref?.();

  console.log(
    'Zero-cost PostgreSQL reminder, 7-hour prayer & automatic consultation scheduler started (UTC+3 aware).',
  );
}
