import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  Bot,
  CheckCircle2,
  Database,
  Mail,
  RefreshCw,
  Send,
  ShieldCheck,
} from 'lucide-react';
import {
  formatEatTime,
  formatParishDate,
  getEthiopianHourParts,
  type AppLanguage,
  type CalendarType,
} from '../lib/ethiopian-calendar.ts';
import { authFetch } from '../lib/firebase.ts';
import type { AdminSystemHealthData, AppUser, CommunityGroup } from '../types/app.ts';
import { UserManagerPanel } from './UserManagerPanel.tsx';

interface AdminSystemHealthViewProps {
  user: AppUser;
  groups: CommunityGroup[];
  lang: AppLanguage;
  calendar: CalendarType;
  onRefresh: () => Promise<void>;
  onNavigateTab: (tab: 'messaging' | 'inbox' | 'events') => void;
}

function formatUptime(seconds: number, lang: AppLanguage): string {
  const hrs = Math.floor(seconds / 3600);
  const mins = Math.floor((seconds % 3600) / 60);
  if (hrs >= 24) {
    const days = Math.floor(hrs / 24);
    const remHrs = hrs % 24;
    return lang === 'am' ? `${days} ቀን ${remHrs} ሰዓት` : `${days}d ${remHrs}h`;
  }
  if (hrs > 0) {
    return lang === 'am' ? `${hrs} ሰዓት ${mins} ደቂቃ` : `${hrs}h ${mins}m`;
  }
  return lang === 'am' ? `${Math.max(1, mins)} ደቂቃ` : `${Math.max(1, mins)}m`;
}

export const AdminSystemHealthView: React.FC<AdminSystemHealthViewProps> = ({
  user,
  groups,
  lang,
  calendar,
  onRefresh,
  onNavigateTab,
}) => {
  const [health, setHealth] = useState<AdminSystemHealthData | null>(null);
  const [loading, setLoading] = useState(true);
  const [dispatching, setDispatching] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const loadHealth = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await authFetch('/api/admin/system-health');
      const data = (await res.json()) as AdminSystemHealthData & { error?: string };
      if (!res.ok) {
        setError(data.error ?? 'Could not load system overview.');
        return;
      }
      setHealth(data);
    } catch (err) {
      console.error('Failed to load system health:', err);
      setError('Network error while checking system overview.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadHealth();
  }, [loadHealth]);

  const handleDispatchNow = async () => {
    setDispatching(true);
    setError(null);
    setNotice(null);
    try {
      const res = await authFetch('/api/messaging/dispatch-now', { method: 'POST' });
      const data = (await res.json()) as {
        botConfigured?: boolean;
        messagesDispatched?: number;
        recipientsDelivered?: number;
        consultationRemindersSent?: number;
        prayersDispatched?: number;
        error?: string;
      };
      if (!res.ok) {
        setError(data.error ?? 'Failed to dispatch scheduled messages.');
        return;
      }
      if (!data.botConfigured) {
        setNotice(
          lang === 'am'
            ? 'የTelegram ቦት ገና አልተገናኘም። በSecrets ውስጥ TELEGRAM_BOT_TOKEN ያስገቡ።'
            : 'Telegram bot token is not configured yet. Add TELEGRAM_BOT_TOKEN in Secrets to deliver messages.',
        );
      } else {
        setNotice(
          lang === 'am'
            ? `ተላልፏል፦ ${data.messagesDispatched ?? 0} የታቀዱ መልእክቶች (${data.recipientsDelivered ?? 0} ተቀባዮች) · ${data.consultationRemindersSent ?? 0} የጥሪ ማስታወሻዎች · ${data.prayersDispatched ?? 0} የጸሎት ማስታወሻዎች።`
            : `Dispatched ${data.messagesDispatched ?? 0} scheduled message(s) to ${data.recipientsDelivered ?? 0} member(s), ${data.consultationRemindersSent ?? 0} call reminder(s), and ${data.prayersDispatched ?? 0} prayer reminder(s).`,
        );
      }
      await loadHealth();
    } catch (err) {
      console.error('Dispatch failed:', err);
      setError('Network error while running Telegram dispatcher.');
    } finally {
      setDispatching(false);
    }
  };

  if (loading && !health) {
    return (
      <div className="space-y-4">
        <div className="h-24 rounded-2xl bg-slate-200/70 dark:bg-slate-800 animate-pulse" />
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="h-28 rounded-2xl bg-slate-200/70 dark:bg-slate-800 animate-pulse" />
          <div className="h-28 rounded-2xl bg-slate-200/70 dark:bg-slate-800 animate-pulse" />
          <div className="h-28 rounded-2xl bg-slate-200/70 dark:bg-slate-800 animate-pulse" />
          <div className="h-28 rounded-2xl bg-slate-200/70 dark:bg-slate-800 animate-pulse" />
        </div>
      </div>
    );
  }

  const bot = health?.botStatus;
  const linkedPct =
    health && health.members.totalActive > 0
      ? Math.round((health.members.telegramLinked / health.members.totalActive) * 100)
      : 0;

  return (
    <div className="space-y-6">
      {/* Primary Admin User Manager */}
      <UserManagerPanel
        user={user}
        groups={groups}
        lang={lang}
        onChanged={async () => {
          await Promise.all([loadHealth(), onRefresh()]);
        }}
      />

      {/* Operations & Telegram Controls */}
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-5 w-5 text-[#166534] dark:text-emerald-400" aria-hidden="true" />
              <h2 className="text-lg font-bold text-slate-900 dark:text-slate-100">
                {lang === 'am'
                  ? 'የአስተዳዳሪ ቁጥጥር እና የTelegram መልእክት ክትትል'
                  : 'Admin Operations & Telegram Delivery Monitor'}
              </h2>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-400">
              {lang === 'am'
                ? 'የሲስተሙን ጤና፣ የTelegram ቦትን እና የታቀዱ መልእክቶችን አፈጻጸም በቀጥታ ይከታተሉ።'
                : 'Monitor server uptime, Telegram bot delivery, and scheduled broadcasts across the parish.'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              disabled={loading}
              onClick={() => void loadHealth()}
              className="inline-flex min-h-[42px] items-center gap-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3.5 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/70 cursor-pointer"
            >
              <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
              <span>{lang === 'am' ? 'አድስ' : 'Refresh'}</span>
            </button>

            <button
              type="button"
              disabled={dispatching}
              onClick={() => void handleDispatchNow()}
              className="inline-flex min-h-[42px] items-center gap-2 rounded-lg bg-[#166534] px-4 text-xs font-semibold text-white hover:bg-[#14532D] disabled:opacity-60 cursor-pointer"
            >
              <Send className="h-4 w-4" aria-hidden="true" />
              <span>
                {dispatching
                  ? lang === 'am'
                    ? 'በመላክ ላይ...'
                    : 'Dispatching...'
                  : lang === 'am'
                    ? 'የታቀዱ መልእክቶችን አሁን ይላኩ'
                    : 'Dispatch Scheduled Messages Now'}
              </span>
            </button>
          </div>
        </div>
      </section>

      {error && (
        <div className="rounded-xl border border-red-200 dark:border-red-800/60 bg-red-50 dark:bg-red-950/40 px-4 py-3 text-sm text-red-800 dark:text-red-300">
          {error}
        </div>
      )}
      {notice && (
        <div className="rounded-xl border border-emerald-200 dark:border-emerald-800/60 bg-emerald-50 dark:bg-emerald-950/50 px-4 py-3 text-sm text-emerald-900 dark:text-emerald-200">
          {notice}
        </div>
      )}

      {/* Core Infrastructure Health Strip */}
      {health && (
        <>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-2">
              <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
                <span>{lang === 'am' ? 'የሲስተም ሁኔታ' : 'Server & Database'}</span>
                <Database className="h-4 w-4 text-[#166534] dark:text-emerald-400" aria-hidden="true" />
              </div>
              <div className="text-xl font-bold text-[#166534] dark:text-emerald-400">
                {health.databaseOk
                  ? lang === 'am'
                    ? 'በመሥራት ላይ'
                    : 'Operational'
                  : lang === 'am'
                    ? 'ችግር አለ'
                    : 'Attention Needed'}
              </div>
              <div className="text-xs font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                {lang === 'am' ? 'የቆይታ ጊዜ፦' : 'Uptime:'}{' '}
                {formatUptime(health.serverUptimeSeconds, lang)}
              </div>
            </div>

            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-2">
              <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
                <span>{lang === 'am' ? 'የTelegram ቦት' : 'Telegram Bot'}</span>
                <Bot className="h-4 w-4 text-[#166534] dark:text-emerald-400" aria-hidden="true" />
              </div>
              <div
                className={`text-xl font-bold ${
                  bot?.configured ? 'text-[#166534] dark:text-emerald-400' : 'text-amber-700 dark:text-amber-300'
                }`}
              >
                {bot?.configured
                  ? bot.botUsername
                    ? `@${bot.botUsername}`
                    : lang === 'am'
                      ? 'ተገናኝቷል'
                      : 'Connected'
                  : lang === 'am'
                    ? 'አልተገናኘም'
                    : 'Not Linked'}
              </div>
              <div className="text-xs font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                {health.members.telegramLinked} / {health.members.totalActive}{' '}
                {lang === 'am' ? `አባላት (${linkedPct}%)` : `members linked (${linkedPct}%)`}
              </div>
            </div>

            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-2">
              <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
                <span>{lang === 'am' ? 'የታቀዱ መልእክቶች' : 'Scheduled Messages'}</span>
                <Activity className="h-4 w-4 text-[#166534] dark:text-emerald-400" aria-hidden="true" />
              </div>
              <div className="text-xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100">
                {health.messaging.sent}{' '}
                <span className="text-sm font-normal text-slate-500 dark:text-slate-400">
                  {lang === 'am' ? 'ተልከዋል' : 'sent'}
                </span>
              </div>
              <div className="text-xs font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                {health.messaging.queued} {lang === 'am' ? 'በወረፋ' : 'queued'} ·{' '}
                {health.messaging.dueNow} {lang === 'am' ? 'አሁን የሚላኩ' : 'due now'} ·{' '}
                {health.messaging.totalDeliveries} {lang === 'am' ? 'ድምር መድረሻ' : 'deliveries'}
              </div>
            </div>

            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-2">
              <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
                <span>{lang === 'am' ? 'ያልተነበቡ የግል መልእክቶች' : 'Unread Member Chats'}</span>
                <Mail className="h-4 w-4 text-[#166534] dark:text-emerald-400" aria-hidden="true" />
              </div>
              <div className="text-xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100">
                {health.totals.unreadPrivateMessages}
              </div>
              <button
                type="button"
                onClick={() => onNavigateTab('inbox')}
                className="text-xs font-semibold text-[#166534] dark:text-emerald-400 hover:underline cursor-pointer"
              >
                {lang === 'am' ? 'የግል መልእክቶችን ይክፈቱ →' : 'Open Private Inbox →'}
              </button>
            </div>
          </div>

          {/* Two-Column Delivery Logs: Recent Scheduled Messages & Daily Prayer Schedule */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden lg:col-span-7">
              <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800/80 px-5 py-4">
                <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                  {lang === 'am'
                    ? 'የቅርብ ጊዜ የTelegram መልእክቶች'
                    : 'Recent Scheduled & Sent Telegram Messages'}
                </h3>
                <button
                  type="button"
                  onClick={() => onNavigateTab('messaging')}
                  className="text-xs font-semibold text-[#166534] dark:text-emerald-400 hover:underline cursor-pointer"
                >
                  {lang === 'am' ? 'ሁሉንም ይመልከቱ →' : 'Open Messaging Hub →'}
                </button>
              </div>

              {health.recentMessages.length === 0 ? (
                <div className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
                  {lang === 'am'
                    ? 'እስካሁን የታቀደ ወይም የተላከ መልእክት የለም።'
                    : 'No scheduled Telegram messages recorded yet.'}
                </div>
              ) : (
                <ul className="divide-y divide-slate-100 dark:divide-slate-800">
                  {health.recentMessages.map((msg) => {
                    const dt = new Date(msg.scheduledFor);
                    const statusColor =
                      msg.status === 'sent'
                        ? 'text-[#166534] dark:text-emerald-400'
                        : msg.status === 'queued'
                          ? 'text-amber-700 dark:text-amber-300'
                          : msg.status === 'failed'
                            ? 'text-red-700 dark:text-red-300'
                            : 'text-slate-400 dark:text-slate-500';
                    return (
                      <li key={msg.id} className="p-4 space-y-1.5">
                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className={`font-mono font-semibold uppercase ${statusColor}`}>
                              {msg.status === 'sent' && (
                                <CheckCircle2
                                  className="mr-1 inline h-3.5 w-3.5"
                                  aria-hidden="true"
                                />
                              )}
                              {msg.status}
                              {msg.status === 'sent' ? ` (${msg.sentCount})` : ''}
                            </span>
                            <span className="text-slate-300">·</span>
                            <span className="font-mono text-slate-600 dark:text-slate-400">
                              {msg.messageType.replace('_', ' ')}
                            </span>
                            {msg.groupNameEn && (
                              <>
                                <span className="text-slate-300">·</span>
                                <span className="font-medium text-slate-700 dark:text-slate-300">
                                  {msg.groupNameEn}
                                </span>
                              </>
                            )}
                          </div>
                          <span className="font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                            {formatParishDate(dt, calendar, lang)} · {formatEatTime(dt, lang)}
                          </span>
                        </div>
                        <p className="line-clamp-2 text-xs text-slate-700 dark:text-slate-300">{msg.bodyText}</p>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>

            <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden lg:col-span-5">
              <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800/80 px-5 py-4">
                <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                  {lang === 'am' ? 'ዕለታዊ የጸሎት ማስታወሻ ሁኔታ' : 'Daily Prayer Reminder Status'}
                </h3>
                <span className="text-xs font-mono text-[#166534] dark:text-emerald-400 tabular-nums">
                  {health.prayers.filter((p) => p.isEnabled).length}/{health.prayers.length}
                </span>
              </div>

              <ul className="divide-y divide-slate-100 dark:divide-slate-800">
                {health.prayers.map((p) => {
                  const { ethHour, periodAm, periodEn } = getEthiopianHourParts(p.eatHour);
                  const mm = String(p.eatMinute).padStart(2, '0');
                  return (
                  <li
                    key={p.id}
                    className="flex items-center justify-between gap-3 px-5 py-3 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="font-semibold text-slate-900 dark:text-slate-100">
                        {lang === 'am' ? p.nameAm : `${p.nameAm} (${p.nameEn})`}
                      </div>
                      <p className="mt-0.5 text-[11px] leading-relaxed text-slate-600 dark:text-slate-400">
                        {p.messageAm}
                      </p>
                      <div className="mt-1 font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                        {lang === 'am'
                          ? `በየቀኑ · ${periodAm} ${ethHour}:${mm} ሰዓት`
                          : `Every day · ${ethHour}:${mm} ${periodEn}`}
                      </div>
                    </div>
                    <span
                      className={`shrink-0 font-mono font-semibold ${
                        p.isEnabled ? 'text-[#166534] dark:text-emerald-400' : 'text-slate-400 dark:text-slate-500'
                      }`}
                    >
                      {p.isEnabled
                        ? lang === 'am'
                          ? 'በርቷል'
                          : 'Active'
                        : lang === 'am'
                          ? 'ጠፍቷል'
                          : 'Paused'}
                    </span>
                  </li>
                  );
                })}
              </ul>
            </section>
          </div>
        </>
      )}
    </div>
  );
};
