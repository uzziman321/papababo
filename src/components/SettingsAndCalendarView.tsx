import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Clock, LogOut, Moon, Save, Share2, Sun, UserCheck } from 'lucide-react';
import { authFetch } from '../lib/firebase.ts';
import {
  WEEKDAYS_AM,
  WEEKDAYS_EN,
  type AppLanguage,
  type CalendarType,
} from '../lib/ethiopian-calendar.ts';
import { t } from '../lib/i18n.ts';
import type { AppTheme } from '../lib/theme.ts';
import type { AppUser, AvailabilityRuleRow, ParishSettings } from '../types/app.ts';
import { EthiopianTimeInput } from './EthiopianDateTimeInputs.tsx';

interface SettingsAndCalendarViewProps {
  user: AppUser;
  parish: ParishSettings;
  lang: AppLanguage;
  calendar: CalendarType;
  theme?: AppTheme;
  onToggleTheme?: () => void;
  onOpenShare?: () => void;
  onChangePreferences: (nextLang: AppLanguage, nextCal: CalendarType) => Promise<void>;
  onRefresh: () => Promise<void>;
  onSignOut: () => Promise<void>;
}

const DISPLAY_DAY_ORDER = [1, 2, 3, 4, 5, 6, 0] as const;

function toMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return (Number.isFinite(h) ? h : 0) * 60 + (Number.isFinite(m) ? m : 0);
}

export const SettingsAndCalendarView: React.FC<SettingsAndCalendarViewProps> = ({
  user,
  parish,
  lang,
  calendar,
  theme = 'light',
  onToggleTheme,
  onOpenShare,
  onChangePreferences,
  onRefresh,
  onSignOut,
}) => {
  const canManageAvailability = user.role === 'admin' || user.role === 'priest';

  const [maxDailyCalls, setMaxDailyCalls] = useState(String(parish.maxDailyCalls ?? 8));
  const [suggestedMonthlyEtb, setSuggestedMonthlyEtb] = useState(
    String(parish.suggestedMonthlyEtb ?? 200),
  );
  const [savingParish, setSavingParish] = useState(false);
  const [parishStatus, setParishStatus] = useState<string | null>(null);

  // Weekly call availability state (Admin & Priest)
  const [rules, setRules] = useState<AvailabilityRuleRow[]>([]);
  const [loadingRules, setLoadingRules] = useState(false);
  const [savingRules, setSavingRules] = useState(false);
  const [rulesStatus, setRulesStatus] = useState<string | null>(null);
  const [rulesError, setRulesError] = useState<string | null>(null);

  useEffect(() => {
    setMaxDailyCalls(String(parish.maxDailyCalls ?? 8));
    setSuggestedMonthlyEtb(String(parish.suggestedMonthlyEtb ?? 200));
  }, [parish.maxDailyCalls, parish.suggestedMonthlyEtb]);

  const loadAvailability = useCallback(async () => {
    if (!canManageAvailability) return;
    setLoadingRules(true);
    setRulesError(null);
    try {
      const res = await authFetch('/api/availability');
      const json = (await res.json()) as { rules?: AvailabilityRuleRow[]; error?: string };
      if (!res.ok) {
        setRulesError(json.error ?? 'Could not load availability.');
        return;
      }
      const loaded = json.rules ?? [];
      setRules(loaded);
    } catch {
      setRulesError('Network error loading availability.');
    } finally {
      setLoadingRules(false);
    }
  }, [canManageAvailability]);

  useEffect(() => {
    void loadAvailability();
  }, [loadAvailability]);

  const orderedRules = useMemo(() => {
    const byDay = new Map(rules.map((r) => [r.dayOfWeek, r]));
    return DISPLAY_DAY_ORDER.map((day) => byDay.get(day)).filter(
      (r): r is AvailabilityRuleRow => Boolean(r),
    );
  }, [rules]);

  const updateRule = (dayOfWeek: number, patch: Partial<AvailabilityRuleRow>) => {
    setRules((prev) => prev.map((r) => (r.dayOfWeek === dayOfWeek ? { ...r, ...patch } : r)));
    setRulesStatus(null);
  };

  const handleSaveRules = async (e: React.FormEvent) => {
    e.preventDefault();
    setRulesError(null);
    setRulesStatus(null);

    const active = rules.filter((r) => r.isActive);
    if (active.length === 0) {
      setRulesError(
        lang === 'am'
          ? 'እባክዎ ቢያንስ አንድ የጥሪ ቀን ይምረጡ።'
          : 'Please enable at least one day for calls.',
      );
      return;
    }
    for (const r of active) {
      if (toMinutes(r.endTimeEat) <= toMinutes(r.startTimeEat)) {
        const dayName = lang === 'am' ? WEEKDAYS_AM[r.dayOfWeek] : WEEKDAYS_EN[r.dayOfWeek];
        setRulesError(
          lang === 'am'
            ? `ለ${dayName} የመጨረሻ ሰዓቱ ከመጀመሪያ ሰዓቱ በኋላ መሆን አለበት።`
            : `End time must be after start time for ${dayName}.`,
        );
        return;
      }
    }

    setSavingRules(true);
    try {
      const res = await authFetch('/api/availability', {
        method: 'PUT',
        body: JSON.stringify({
          rules: rules.map((r) => ({
            dayOfWeek: r.dayOfWeek,
            startTimeEat: r.startTimeEat,
            endTimeEat: r.endTimeEat,
            sessionLengthMinutes: Number(r.sessionLengthMinutes) || 30,
            dailyLimit: parish.maxDailyCalls ?? 8,
            isActive: r.isActive,
          })),
        }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) {
        setRulesError(json.error ?? 'Could not save availability.');
        return;
      }
      setRulesStatus(
        lang === 'am' ? 'የእያንዳንዱ ቀን የጥሪ ሰዓት ተቀምጧል።' : 'Per-day call hours saved.',
      );
      await loadAvailability();
    } catch {
      setRulesError('Network error saving availability.');
    } finally {
      setSavingRules(false);
    }
  };

  const handleSaveParish = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingParish(true);
    setParishStatus(null);
    const parsedMaxCalls = Math.max(1, Math.min(100, Number(maxDailyCalls) || 8));
    const parsedSuggestedEtb = Math.max(0, Math.min(1000000, Math.round(Number(suggestedMonthlyEtb) || 0)));
    try {
      const res = await authFetch('/api/parish', {
        method: 'PATCH',
        body: JSON.stringify({
          parishNameEn: parish.parishNameEn,
          parishNameAm: parish.parishNameAm,
          defaultLanguage: lang,
          defaultCalendar: calendar,
          maxDailyCalls: parsedMaxCalls,
          suggestedMonthlyEtb: parsedSuggestedEtb,
        }),
      });
      const data = (await res.json()) as { replannedCount?: number; error?: string };
      if (!res.ok) {
        setParishStatus(data.error ?? 'Could not save parish settings.');
        return;
      }
      if (data.replannedCount && data.replannedCount > 0) {
        setParishStatus(
          lang === 'am'
            ? `ተቀምጧል — ${data.replannedCount} ያልተረጋገጡ ቀጠሮዎች በአዲሱ የዕለት ገደብ እንደገና ተከፋፍለዋል።`
            : `Saved — ${data.replannedCount} unconfirmed upcoming call(s) were automatically rebalanced to the new daily limit.`,
        );
      } else {
        setParishStatus(t(lang, 'saved'));
      }
      await onRefresh();
    } catch {
      setParishStatus('Network error while saving parish settings.');
    } finally {
      setSavingParish(false);
    }
  };

  const roleLabel =
    user.role === 'admin'
      ? t(lang, 'roleAdmin')
      : user.role === 'priest'
        ? t(lang, 'rolePriest')
        : t(lang, 'roleLeader');

  return (
    <div className="space-y-8">
      {/* Signed-in Account & Sign Out */}
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-50 dark:bg-emerald-950/50 text-[#166534] dark:text-emerald-400">
              <UserCheck className="h-5 w-5" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <div className="text-xs font-medium text-slate-500 dark:text-slate-400">{t(lang, 'signedInAs')}</div>
              <div className="truncate text-base font-bold text-slate-900 dark:text-slate-100">
                {user.displayName || user.phone}
              </div>
              <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-slate-600 dark:text-slate-400">
                {user.phone && <span className="truncate font-mono">{user.phone}</span>}
                {user.phone && <span aria-hidden="true">·</span>}
                <span className="font-semibold text-[#166534] dark:text-emerald-400">{roleLabel}</span>
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={onSignOut}
            className="inline-flex min-h-[42px] shrink-0 items-center justify-center gap-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-4 text-sm font-semibold text-slate-700 dark:text-slate-200 transition-colors hover:bg-slate-50 dark:hover:bg-slate-700 cursor-pointer"
          >
            <LogOut className="h-4 w-4" aria-hidden="true" />
            <span>{lang === 'am' ? 'ይውጡ / መለያ ይቀይሩ' : 'Sign Out / Switch Account'}</span>
          </button>
        </div>
      </section>

      {/* Appearance (Dark Mode) & Share App */}
      {(onToggleTheme || onOpenShare) && (
        <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">
                {lang === 'am' ? 'የመተግበሪያ ገጽታ እና ማጋሪያ' : 'Appearance & Share App'}
              </h3>
              <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
                {lang === 'am'
                  ? 'ብሩህ ወይም ጨለማ ገጽታ ይምረጡ፣ እንዲሁም የመተግበሪያውን እና የTelegram ቦት ሊንክ ያጋሩ።'
                  : 'Switch between light and dark mode, or share the app and Telegram bot links.'}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2.5">
              {onToggleTheme && (
                <button
                  type="button"
                  onClick={onToggleTheme}
                  className="inline-flex min-h-[42px] items-center gap-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-4 text-xs font-semibold text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-700 cursor-pointer"
                >
                  {theme === 'dark' ? (
                    <>
                      <Sun className="h-4 w-4 text-amber-400" aria-hidden="true" />
                      <span>{t(lang, 'lightMode')}</span>
                    </>
                  ) : (
                    <>
                      <Moon className="h-4 w-4 text-slate-600 dark:text-slate-400" aria-hidden="true" />
                      <span>{t(lang, 'darkMode')}</span>
                    </>
                  )}
                </button>
              )}
              {onOpenShare && (
                <button
                  type="button"
                  onClick={onOpenShare}
                  className="inline-flex min-h-[42px] items-center gap-2 rounded-lg bg-[#166534] dark:bg-emerald-700 px-4 text-xs font-semibold text-white hover:bg-[#14532D] dark:hover:bg-emerald-600 cursor-pointer"
                >
                  <Share2 className="h-4 w-4" aria-hidden="true" />
                  <span>{lang === 'am' ? 'መተግበሪያውን አጋራ' : 'Share App'}</span>
                </button>
              )}
            </div>
          </div>
        </section>
      )}

      {/* Personal Language Preference */}
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6">
        <h2 className="text-lg font-bold text-slate-900 dark:text-slate-100">
          {lang === 'am' ? 'የቋንቋ ምርጫ' : 'Language Preference'}
        </h2>
        <div className="mt-4">
          <div className="inline-flex items-center gap-1 rounded-lg bg-slate-100 dark:bg-slate-800 p-1">
            <button
              type="button"
              onClick={() => onChangePreferences('en', 'ethiopian')}
              className={`min-h-[38px] rounded-md px-4 text-xs font-semibold transition-colors cursor-pointer ${
                lang === 'en' ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs' : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              English
            </button>
            <button
              type="button"
              onClick={() => onChangePreferences('am', 'ethiopian')}
              className={`min-h-[38px] rounded-md px-4 text-xs font-semibold transition-colors cursor-pointer ${
                lang === 'am' ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs' : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              አማርኛ
            </button>
          </div>
        </div>
      </section>

      {/* Per-Day Call Availability Hours (Admin & Priest) */}
      {canManageAvailability && (
        <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-5">
          <div className="border-b border-slate-100 dark:border-slate-800/80 pb-4">
            <div className="flex items-center gap-2">
              <Clock className="h-5 w-5 text-[#166534] dark:text-emerald-400" aria-hidden="true" />
              <h2 className="text-lg font-bold text-slate-900 dark:text-slate-100">
                {lang === 'am'
                  ? 'ለእያንዳንዱ ቀን የጥሪ ዝግጁነት ሰዓትዎን ያዘጋጁ'
                  : 'Set Available Call Hours for Each Day'}
              </h2>
            </div>
            <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
              {lang === 'am'
                ? 'ለሰኞ፣ ለማክሰኞ፣ ለረቡዕና ለቀሪዎቹ ቀናት ዝግጁ የሚሆኑበትን የኢትዮጵያ ሰዓት ያስተካክሉ።'
                : 'Set your exact call window for each day of the week in Ethiopian local time.'}
            </p>
          </div>

          {loadingRules ? (
            <div className="space-y-2">
              <div className="h-12 rounded-lg bg-slate-100 dark:bg-slate-800 animate-pulse" />
              <div className="h-12 rounded-lg bg-slate-100 dark:bg-slate-800 animate-pulse" />
            </div>
          ) : (
            <form onSubmit={handleSaveRules} className="space-y-5">
              <div className="overflow-x-auto">
                <table className="w-full min-w-[560px] border-collapse text-left text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-500 dark:text-slate-400">
                      <th className="py-2.5 pr-4">{lang === 'am' ? 'ቀን' : 'Day'}</th>
                      <th className="py-2.5 px-2">{lang === 'am' ? 'ዝግጁ' : 'Available'}</th>
                      <th className="py-2.5 px-2">{t(lang, 'startEat')}</th>
                      <th className="py-2.5 px-2">{t(lang, 'endEat')}</th>
                      <th className="py-2.5 pl-2">{t(lang, 'sessionLengthMin')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {orderedRules.map((r) => (
                      <tr key={r.dayOfWeek} className={r.isActive ? '' : 'opacity-50'}>
                        <td className="py-3 pr-4 font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap">
                          {lang === 'am' ? WEEKDAYS_AM[r.dayOfWeek] : WEEKDAYS_EN[r.dayOfWeek]}
                        </td>
                        <td className="py-3 px-2">
                          <label className="inline-flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={r.isActive}
                              onChange={(e) =>
                                updateRule(r.dayOfWeek, { isActive: e.target.checked })
                              }
                              className="h-4 w-4 accent-[#166534] cursor-pointer"
                            />
                            <span>
                              {r.isActive
                                ? lang === 'am'
                                  ? 'ክፍት'
                                  : 'On'
                                : lang === 'am'
                                  ? 'ዝግ'
                                  : 'Off'}
                            </span>
                          </label>
                        </td>
                        <td className="py-3 px-2 min-w-[200px]">
                          <EthiopianTimeInput
                            compact
                            lang={lang}
                            ariaLabel={`${WEEKDAYS_EN[r.dayOfWeek]} start time`}
                            disabled={!r.isActive}
                            value={r.startTimeEat}
                            onChange={(next) => updateRule(r.dayOfWeek, { startTimeEat: next })}
                          />
                        </td>
                        <td className="py-3 px-2 min-w-[200px]">
                          <EthiopianTimeInput
                            compact
                            lang={lang}
                            ariaLabel={`${WEEKDAYS_EN[r.dayOfWeek]} end time`}
                            disabled={!r.isActive}
                            value={r.endTimeEat}
                            onChange={(next) => updateRule(r.dayOfWeek, { endTimeEat: next })}
                          />
                        </td>
                        <td className="py-3 pl-2">
                          <input
                            type="number"
                            aria-label={`${WEEKDAYS_EN[r.dayOfWeek]} session minutes`}
                            min={10}
                            max={180}
                            disabled={!r.isActive}
                            value={r.sessionLengthMinutes}
                            onChange={(e) =>
                              updateRule(r.dayOfWeek, {
                                sessionLengthMinutes: Number(e.target.value) || 30,
                              })
                            }
                            className="min-h-[38px] w-20 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-2.5 font-mono text-xs tabular-nums text-slate-900 dark:text-slate-100 disabled:bg-slate-50 focus:border-[#166534] focus:outline-none"
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {rulesError && (
                <div
                  role="alert"
                  className="rounded-lg border border-red-200 dark:border-red-800/60 bg-red-50 dark:bg-red-950/40 px-4 py-2.5 text-sm text-red-800 dark:text-red-300"
                >
                  {rulesError}
                </div>
              )}

              <div className="flex flex-wrap items-center gap-4">
                <button
                  type="submit"
                  disabled={savingRules}
                  className="inline-flex min-h-[42px] items-center gap-2 rounded-lg bg-[#166534] px-5 text-sm font-semibold text-white transition-colors hover:bg-[#14532D] disabled:opacity-60 cursor-pointer"
                >
                  <Save className="h-4 w-4" aria-hidden="true" />
                  <span>{savingRules ? '...' : t(lang, 'saveAvailability')}</span>
                </button>
                {rulesStatus && (
                  <span className="text-sm font-medium text-[#166534] dark:text-emerald-400">{rulesStatus}</span>
                )}
              </div>
            </form>
          )}
        </section>
      )}

      {/* Admin-Only Daily Call Limit & Contribution Settings */}
      {user.role === 'admin' && (
        <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6">
          <form onSubmit={handleSaveParish} className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                {lang === 'am'
                  ? 'በቀን የሚደወልላቸው ከፍተኛ የአባላት ብዛት (ለራስ-ሰር የቀጠሮ ማቀጃ)'
                  : 'Max Members to Call per Day (used by Auto-Scheduler)'}
              </label>
              <div className="mt-1.5 flex flex-col gap-2 sm:flex-row sm:items-center sm:gap-4">
                <input
                  type="number"
                  min={1}
                  max={100}
                  required
                  value={maxDailyCalls}
                  onChange={(e) => setMaxDailyCalls(e.target.value)}
                  className="min-h-[42px] w-32 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3 font-mono text-sm tabular-nums text-slate-900 dark:text-slate-100 focus:border-[#166534] focus:outline-none"
                />
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {lang === 'am'
                    ? 'ራስ-ሰር የቀጠሮ ማቀጃው መጋቤ አዕላፍ በአንድ ቀን ውስጥ የሚያቅዷቸውን ከፍተኛ የጥሪ ብዛት በዚህ ቁጥር ይገድባል።'
                    : 'The Auto-Scheduler uses this limit as the maximum number of members planned per day.'}
                </p>
              </div>
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                {lang === 'am'
                  ? 'የሚመከር ወርኃዊ በጎ ፈቃድ መዋጮ (በብር)'
                  : 'Suggested Monthly Voluntary Contribution (ETB)'}
              </label>
              <div className="mt-1.5 flex flex-col gap-2 sm:flex-row sm:items-center sm:gap-4">
                <input
                  type="number"
                  min={0}
                  max={1000000}
                  value={suggestedMonthlyEtb}
                  onChange={(e) => setSuggestedMonthlyEtb(e.target.value)}
                  className="min-h-[42px] w-36 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3 font-mono text-sm tabular-nums text-slate-900 dark:text-slate-100 focus:border-[#166534] focus:outline-none"
                />
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {lang === 'am'
                    ? 'አስተባባሪዎች ወርኃዊ መዋጮ ሲመዘግቡ እና ላልከፈሉ ማስታወሻ ሲልኩ እንደ መነሻ መጠን ይጠቀሙበታል።'
                    : 'Used as the default suggested amount when Organizers record contributions or send unpaid reminders.'}
                </p>
              </div>
            </div>
            <div className="sm:col-span-2 flex items-center gap-4">
              <button
                type="submit"
                disabled={savingParish}
                className="inline-flex min-h-[42px] items-center gap-2 rounded-lg bg-[#166534] px-5 text-sm font-semibold text-white transition-colors hover:bg-[#14532D] disabled:opacity-60 cursor-pointer"
              >
                <Save className="h-4 w-4" aria-hidden="true" />
                <span>{t(lang, 'saveSettings')}</span>
              </button>
              {parishStatus && (
                <span className="text-sm font-medium text-[#166534] dark:text-emerald-400">{parishStatus}</span>
              )}
            </div>
          </form>
        </section>
      )}
    </div>
  );
};
