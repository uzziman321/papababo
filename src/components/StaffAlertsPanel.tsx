import React from 'react';
import { Bell, CheckCheck, MessageSquare, UserPlus, Users, X } from 'lucide-react';
import {
  formatEatTime,
  formatParishDate,
  type AppLanguage,
  type CalendarType,
} from '../lib/ethiopian-calendar.ts';
import type { StaffAlertItem } from '../types/app.ts';

interface StaffAlertsPanelProps {
  open: boolean;
  lang: AppLanguage;
  calendar: CalendarType;
  alerts: StaffAlertItem[];
  unreadCount: number;
  canViewMembers: boolean;
  onClose: () => void;
  onMarkRead: (alertId: number) => Promise<void>;
  onMarkAllRead: () => Promise<void>;
  onOpenMembers: (alertId: number) => Promise<void>;
  onOpenInbox: (alertId: number) => Promise<void>;
}

export const StaffAlertsPanel: React.FC<StaffAlertsPanelProps> = ({
  open,
  lang,
  calendar,
  alerts,
  unreadCount,
  canViewMembers,
  onClose,
  onMarkRead,
  onMarkAllRead,
  onOpenMembers,
  onOpenInbox,
}) => {
  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="staff-alerts-title"
      className="fixed inset-0 z-50 flex items-start justify-center bg-slate-900/50 p-4 pt-16 sm:items-center sm:pt-4 backdrop-blur-[2px]"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
    >
      <div className="w-full max-w-lg overflow-hidden rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-xl">
        {/* Header */}
        <div className="flex items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/60 px-5 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#166534]/10 text-[#166534] dark:text-emerald-400">
              <Bell className="h-4 w-4" aria-hidden="true" />
            </div>
            <div>
              <h2
                id="staff-alerts-title"
                className="text-sm font-bold text-slate-900 dark:text-slate-100"
              >
                {lang === 'am' ? 'ማሳወቂያዎች' : 'Alerts'}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                {unreadCount > 0
                  ? lang === 'am'
                    ? `${unreadCount} ያልተነበበ`
                    : `${unreadCount} unread`
                  : lang === 'am'
                    ? 'ሁሉም ተነበዋል'
                    : 'All caught up'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {unreadCount > 0 && (
              <button
                type="button"
                onClick={() => void onMarkAllRead()}
                className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 cursor-pointer whitespace-nowrap"
              >
                <CheckCheck className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{lang === 'am' ? 'ሁሉንም አንብብ' : 'Mark all read'}</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label={lang === 'am' ? 'ዝጋ' : 'Close'}
              className="rounded-lg p-1.5 text-slate-500 dark:text-slate-400 hover:bg-slate-200/70 dark:hover:bg-slate-700 cursor-pointer"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* Alert List */}
        <div className="max-h-[65vh] overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
          {alerts.length === 0 ? (
            <div className="px-6 py-12 text-center space-y-2">
              <Bell className="mx-auto h-7 w-7 text-slate-300 dark:text-slate-600" aria-hidden="true" />
              <p className="text-sm font-medium text-slate-600 dark:text-slate-400">
                {lang === 'am' ? 'እስካሁን ምንም ማሳወቂያ የለም።' : 'No alerts yet.'}
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-500">
                {lang === 'am'
                  ? 'አዲስ አባል በTelegram ሲመዘገብ እዚህ ወዲያውኑ ያዩታል።'
                  : 'New member registrations on Telegram will appear here right away.'}
              </p>
            </div>
          ) : (
            alerts.map((item) => {
              const dt = new Date(item.createdAt);
              const dateText = !Number.isNaN(dt.getTime())
                ? `${formatParishDate(dt, calendar, lang, true)} · ${formatEatTime(dt, lang)}`
                : '';

              return (
                <div
                  key={item.id}
                  className={`px-5 py-4 space-y-2.5 transition-colors ${
                    item.isRead
                      ? 'bg-white dark:bg-slate-900'
                      : 'bg-emerald-50/70 dark:bg-emerald-950/30'
                  }`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-start gap-3 min-w-0">
                      <div
                        className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${
                          item.isRead
                            ? 'bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400'
                            : 'bg-[#166534] text-white'
                        }`}
                      >
                        <UserPlus className="h-4 w-4" aria-hidden="true" />
                      </div>
                      <div className="min-w-0 space-y-1">
                        <div className="flex items-center gap-2">
                          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                            {lang === 'am' ? item.titleAm : item.titleEn}
                          </h3>
                          {!item.isRead && (
                            <span
                              aria-label={lang === 'am' ? 'አዲስ' : 'Unread'}
                              className="h-2 w-2 rounded-full bg-[#166534] dark:bg-emerald-400 shrink-0"
                            />
                          )}
                        </div>
                        <p className="text-xs leading-relaxed text-slate-700 dark:text-slate-300">
                          {lang === 'am' ? item.bodyAm : item.bodyEn}
                        </p>
                        <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                          {dateText && <span>{dateText}</span>}
                          {item.telegramSentCount > 0 && (
                            <span>
                              ·{' '}
                              {lang === 'am'
                                ? `በTelegram ለ${item.telegramSentCount} ተልኳል`
                                : `Sent to ${item.telegramSentCount} on Telegram`}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-end gap-2 pl-11">
                    {canViewMembers ? (
                      <button
                        type="button"
                        onClick={() => void onOpenMembers(item.id)}
                        className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg bg-[#166534] px-3 text-xs font-semibold text-white hover:bg-[#14532D] cursor-pointer whitespace-nowrap"
                      >
                        <Users className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>{lang === 'am' ? 'አባላትን እይ' : 'View Members'}</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => void onOpenInbox(item.id)}
                        className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg bg-[#166534] px-3 text-xs font-semibold text-white hover:bg-[#14532D] cursor-pointer whitespace-nowrap"
                      >
                        <MessageSquare className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>{lang === 'am' ? 'የግል መልእክት' : 'Private Messages'}</span>
                      </button>
                    )}

                    {!item.isRead && (
                      <button
                        type="button"
                        onClick={() => void onMarkRead(item.id)}
                        className="min-h-[34px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 cursor-pointer whitespace-nowrap"
                      >
                        {lang === 'am' ? 'ተነቧል' : 'Mark Read'}
                      </button>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};
