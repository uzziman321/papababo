import React, { useCallback, useEffect, useState } from 'react';
import { Bell, CalendarClock, Lock, Phone, RefreshCw, Settings, Trash2 } from 'lucide-react';
import {
  formatEatTime,
  formatParishDate,
  type AppLanguage,
  type CalendarType,
} from '../lib/ethiopian-calendar.ts';
import { authFetch } from '../lib/firebase.ts';
import { t } from '../lib/i18n.ts';
import { getEatDayKey } from '../lib/scheduler.ts';
import type { ConsultationItem, PriestDashboardData } from '../types/app.ts';

interface AutoSchedulerViewProps {
  lang: AppLanguage;
  calendar: CalendarType;
  isAdmin?: boolean;
  maxDailyCalls: number;
  onGoToSettings: () => void;
}

interface AutoScheduleSettingsResponse {
  autoScheduleEnabled: boolean;
  autoScheduleHorizonDays: number;
  autoScheduleNotifyMembers: boolean;
  autoScheduleLastRunAt: string | null;
  autoScheduleLastScheduledCount: number;
  immediateScheduledCount?: number;
  error?: string;
}

export const AutoSchedulerView: React.FC<AutoSchedulerViewProps> = ({
  lang,
  calendar,
  isAdmin = false,
  maxDailyCalls,
  onGoToSettings,
}) => {
  const [upcoming, setUpcoming] = useState<ConsultationItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [savingSettings, setSavingSettings] = useState(false);
  const [runningSchedule, setRunningSchedule] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);
  const [deletingId, setDeletingId] = useState<number | null>(null);
  const [autoEnabled, setAutoEnabled] = useState(true);
  const [horizonDays, setHorizonDays] = useState('14');
  const [notifyMembers, setNotifyMembers] = useState(true);
  const [lastRunAt, setLastRunAt] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [dashRes, settingsRes] = await Promise.all([
        authFetch('/api/consultations/dashboard'),
        authFetch('/api/consultations/auto-schedule/settings'),
      ]);
      const dashJson = (await dashRes.json()) as Partial<PriestDashboardData> & { error?: string };
      if (!dashRes.ok) {
        setError(dashJson.error ?? 'Could not load scheduled calls.');
        return;
      }

      const combined = [
        ...(dashJson.todayConsultations ?? []),
        ...(dashJson.upcomingConsultations ?? []),
      ].filter((c) => c.outcome === 'scheduled');
      setUpcoming(combined);

      if (settingsRes.ok) {
        const sJson = (await settingsRes.json()) as AutoScheduleSettingsResponse;
        setAutoEnabled(Boolean(sJson.autoScheduleEnabled));
        setHorizonDays(String(sJson.autoScheduleHorizonDays || 14));
        setNotifyMembers(Boolean(sJson.autoScheduleNotifyMembers));
        setLastRunAt(sJson.autoScheduleLastRunAt ?? null);
      }
    } catch {
      setError('Network error loading scheduler data.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleUpdateAutoSettings = async (patch: {
    autoScheduleEnabled?: boolean;
    autoScheduleHorizonDays?: number;
    autoScheduleNotifyMembers?: boolean;
  }) => {
    setSavingSettings(true);
    setError(null);
    setNotice(null);
    try {
      const res = await authFetch('/api/consultations/auto-schedule/settings', {
        method: 'PATCH',
        body: JSON.stringify(patch),
      });
      const data = (await res.json()) as AutoScheduleSettingsResponse;
      if (!res.ok) {
        setError(data.error ?? 'Could not save automatic scheduler settings.');
        return;
      }
      setAutoEnabled(Boolean(data.autoScheduleEnabled));
      setHorizonDays(String(data.autoScheduleHorizonDays || 14));
      setNotifyMembers(Boolean(data.autoScheduleNotifyMembers));
      setLastRunAt(data.autoScheduleLastRunAt ?? null);

      const added = data.immediateScheduledCount ?? 0;
      if (patch.autoScheduleEnabled === false) {
        setNotice(
          lang === 'am'
            ? 'በራስ-ሰር ከጀርባ የሚሠራው ቀጠሮ አቀናባሪ ቆሟል።'
            : 'Automatic background scheduling has been paused.',
        );
      } else if (added > 0) {
        setNotice(
          lang === 'am'
            ? `ቅንብሩ ተቀምጧል — ${added} አዲስ የጥሪ ቀጠሮዎች በራስ-ሰር ተይዘዋል።`
            : `Settings saved — ${added} new call(s) were automatically scheduled right away.`,
        );
      } else {
        setNotice(
          lang === 'am'
            ? 'የራስ-ሰር ቀጠሮ አቀናባሪ ቅንብር ተቀምጧል። በየሰዓቱና አዲስ አባል ሲጨመር በራስ-ሰር ይሠራል።'
            : 'Automatic scheduler settings saved. Calls will be planned automatically in the background.',
        );
      }
      await loadData();
    } catch {
      setError('Network error while saving automatic scheduler settings.');
    } finally {
      setSavingSettings(false);
    }
  };

  const handleRunAutoSchedule = async () => {
    setRunningSchedule(true);
    setError(null);
    setNotice(null);
    try {
      const days = Number(horizonDays) || 14;
      const res = await authFetch('/api/consultations/auto-schedule', {
        method: 'POST',
        body: JSON.stringify({
          horizonDays: days,
          defaultMode: 'phone',
          replanPending: true,
          notifyMembers,
        }),
      });
      const data = (await res.json()) as {
        scheduledCount?: number;
        replanned?: boolean;
        maxDailyCalls?: number;
        preservedPriestCount?: number;
        error?: string;
      };
      if (!res.ok) {
        setError(data.error ?? 'Auto-scheduling failed.');
        return;
      }
      const count = data.scheduledCount ?? 0;
      const cap = data.maxDailyCalls ?? maxDailyCalls;
      const preserved = data.preservedPriestCount ?? 0;
      const preservedSuffix =
        preserved > 0
          ? lang === 'am'
            ? ` በካህን የተያዙ ${preserved} ቀጠሮዎች ሳይቀየሩ ተጠብቀዋል።`
            : ` Preserved ${preserved} Priest-scheduled appointment(s).`
          : '';
      setNotice(
        count > 0
          ? (lang === 'am'
              ? data.replanned
                ? `ቀጠሮዎቹ በአዲሱ የየዕለቱ የዝግጁነት ሰዓትና ገደብ እንደገና ታቅደዋል፦ በሚቀጥሉት ${days} ቀናት ውስጥ ${count} ጥሪዎች (በቀን ከፍተኛው ${cap} ጥሪ)።`
                : `በሚቀጥሉት ${days} ቀናት ውስጥ ${count} አዲስ የጥሪ ቀጠሮዎች ታቅደዋል (በቀን ከፍተኛው ${cap} ጥሪ)።`
              : data.replanned
                ? `Re-planned ${count} calls within your per-day available hours across the next ${days} days (max ${cap} per day).`
                : `Planned ${count} new calls within your per-day available hours across the next ${days} days (max ${cap} per day).`) +
              preservedSuffix
          : (lang === 'am'
              ? 'ጊዜያቸው የደረሱ አባላት በሙሉ ቀድሞውኑ ቀጠሮ ተይዞላቸዋል ወይም በቅንብሮች ውስጥ የተመረጠው ሰዓት ክፍት ቦታ የለውም።'
              : 'All due members already have upcoming sessions (or check your available call hours in Settings).') +
              preservedSuffix,
      );
      await loadData();
    } catch {
      setError('Network error while running auto-scheduler.');
    } finally {
      setRunningSchedule(false);
    }
  };

  const handleDeleteConsultation = async (consultationId: number) => {
    setDeletingId(consultationId);
    setError(null);
    setNotice(null);
    try {
      const res = await authFetch(`/api/consultations/${consultationId}`, {
        method: 'DELETE',
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        setError(data.error ?? 'Could not delete appointment.');
        return;
      }
      setConfirmDeleteId(null);
      setNotice(lang === 'am' ? 'ቀጠሮው ተሰርዟል።' : 'Appointment deleted.');
      await loadData();
    } catch {
      setError('Network error while deleting appointment.');
    } finally {
      setDeletingId(null);
    }
  };

  const upcomingByDay = React.useMemo(() => {
    const map = new Map<string, { date: Date; items: ConsultationItem[] }>();
    for (const c of upcoming) {
      const d = new Date(c.scheduledStart);
      const key = getEatDayKey(d);
      const entry = map.get(key);
      if (entry) {
        entry.items.push(c);
      } else {
        map.set(key, { date: d, items: [c] });
      }
    }
    return Array.from(map.entries()).map(([dayKey, value]) => ({
      dayKey,
      date: value.date,
      items: value.items,
    }));
  }, [upcoming]);

  const overloadedDayCount = upcomingByDay.filter((d) => d.items.length > maxDailyCalls).length;

  const formattedLastRun = lastRunAt
    ? `${formatParishDate(new Date(lastRunAt), calendar, lang, false)} · ${formatEatTime(new Date(lastRunAt), lang)}`
    : null;

  return (
    <div className="space-y-8">
      {/* Automatic Background Scheduler Settings */}
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-5">
        <div className="flex flex-col gap-3 border-b border-slate-100 dark:border-slate-800/80 pb-4 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <h2 className="text-lg font-bold text-slate-900 dark:text-slate-100">
              {lang === 'am' ? 'በራስ-ሰር የሚሠራ የቀጠሮ አቀናባሪ' : 'Automatic Background Scheduler'}
            </h2>
            <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
              {lang === 'am'
                ? 'በየሰዓቱና አዲስ አባል ሲመዘገብ ወይም ጥሪ ሲጠናቀቅ በቅንብሮች ባዘጋጁት ሰዓትና ገደብ መሠረት ቀጠሮዎችን ያለ እጅ ጣልቃ ገብነት በራስ-ሰር ያቅዳል።'
                : 'Automatically schedules due members in the background every hour—and whenever a member joins, a call finishes, or hours change—strictly inside your Settings call hours.'}
            </p>
          </div>
          <button
            type="button"
            onClick={onGoToSettings}
            className="inline-flex min-h-[40px] shrink-0 items-center gap-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3.5 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/70 whitespace-nowrap cursor-pointer"
          >
            <Settings className="h-3.5 w-3.5 text-[#166534] dark:text-emerald-400" aria-hidden="true" />
            <span>
              {lang === 'am' ? 'የጥሪ ሰዓት በቅንብሮች ይቀይሩ' : 'Call Hours in Settings'}
            </span>
          </button>
        </div>

        {/* Main ON/OFF Toggle */}
        <div className="flex flex-col gap-4 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 p-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="space-y-1">
            <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              {autoEnabled
                ? lang === 'am'
                  ? 'ራስ-ሰር አቀናባሪ ነቅቷል (ከጀርባ እየሠራ ነው)'
                  : 'Automatic Scheduling Enabled'
                : lang === 'am'
                  ? 'ራስ-ሰር አቀናባሪ ቆሟል (በእጅ ብቻ)'
                  : 'Automatic Scheduling Paused (Manual Only)'}
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {autoEnabled
                ? lang === 'am'
                  ? 'በካህን የተያዙና የተረጋገጡ ቀጠሮዎች ሳይነኩ ጊዜያቸው የደረሱ አባላት በራስ-ሰር ይያዛሉ።'
                  : 'Preserves Priest-locked and confirmed appointments while automatically filling slots for due members.'
                : lang === 'am'
                  ? 'ቀጠሮዎች በራስ-ሰር እንዲያዙ ከቀኝ ያለውን ማብሪያ ያብሩ።'
                  : 'Turn this on to let the app schedule calls automatically without clicking manually.'}
            </p>
            {formattedLastRun && (
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {lang === 'am' ? 'መጨረሻ የሠራበት፦ ' : 'Last run: '}
                <span className="font-mono tabular-nums text-slate-700 dark:text-slate-300">
                  {formattedLastRun}
                </span>
              </p>
            )}
          </div>

          <button
            type="button"
            role="switch"
            aria-checked={autoEnabled}
            disabled={savingSettings || loading}
            onClick={() => void handleUpdateAutoSettings({ autoScheduleEnabled: !autoEnabled })}
            className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full transition-colors focus:outline-none focus:ring-2 focus:ring-[#166534] focus:ring-offset-2 dark:focus:ring-offset-slate-900 disabled:opacity-50 cursor-pointer ${
              autoEnabled ? 'bg-[#166534]' : 'bg-slate-300 dark:bg-slate-700'
            }`}
          >
            <span className="sr-only">
              {lang === 'am' ? 'ራስ-ሰር አቀናባሪ አብራ/አጥፋ' : 'Toggle automatic background scheduling'}
            </span>
            <span
              className={`inline-block h-5 w-5 transform rounded-full bg-white shadow-sm transition-transform ${
                autoEnabled ? 'translate-x-6' : 'translate-x-1'
              }`}
            />
          </button>
        </div>

        {/* Private Telegram Notification Toggle */}
        <label className="flex items-start gap-3 rounded-xl border border-slate-200/80 dark:border-slate-800 px-4 py-3 cursor-pointer">
          <input
            type="checkbox"
            checked={notifyMembers}
            disabled={savingSettings || loading}
            onChange={(e) =>
              void handleUpdateAutoSettings({ autoScheduleNotifyMembers: e.target.checked })
            }
            className="mt-0.5 h-4 w-4 rounded border-slate-300 dark:border-slate-700 text-[#166534] focus:ring-[#166534]"
          />
          <div className="space-y-0.5">
            <div className="flex items-center gap-1.5 text-sm font-medium text-slate-900 dark:text-slate-100">
              <Bell className="h-3.5 w-3.5 text-[#166534] dark:text-emerald-400" aria-hidden="true" />
              <span>
                {lang === 'am'
                  ? 'አዲስ ቀጠሮ ሲያዝ ለአባሉ የግል Telegram ማሳወቂያ ይላክ'
                  : 'Send private Telegram notice when a new call is auto-scheduled'}
              </span>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {lang === 'am'
                ? 'መልእክቱ ለአባሉ በግል ብቻ ይላካል (ለሌላ አባል አይታይም)።'
                : 'Sent privately to each member with Confirm / Reschedule / Decline buttons.'}
            </p>
          </div>
        </label>

        {overloadedDayCount > 0 && (
          <div className="rounded-xl border border-amber-200 dark:border-amber-800/60 bg-amber-50 dark:bg-amber-950/40 px-4 py-3 text-xs text-amber-900 dark:text-amber-200">
            {lang === 'am'
              ? `${overloadedDayCount} ቀናት ገደቡን ከመቀየርዎ በፊት ከ${maxDailyCalls} በላይ ጥሪ ተይዞባቸዋል። "አሁን እንደገና አቅድ" ሲጫኑ ያልተረጋገጡ ቀጠሮዎች በቀን ከፍተኛው ${maxDailyCalls} እንዲሆኑ እንደገና ይከፋፈላሉ።`
              : `${overloadedDayCount} upcoming day(s) still have more than ${maxDailyCalls} call(s) planned. Click Re-plan Now to redistribute unconfirmed calls to at most ${maxDailyCalls} per day.`}
          </div>
        )}

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 sm:items-end">
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              {t(lang, 'horizonLabel')}
            </label>
            <select
              value={horizonDays}
              disabled={savingSettings || loading}
              onChange={(e) => {
                const nextDays = Number(e.target.value) || 14;
                setHorizonDays(String(nextDays));
                void handleUpdateAutoSettings({ autoScheduleHorizonDays: nextDays });
              }}
              className="mt-1.5 min-h-[44px] w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3 text-sm text-slate-900 dark:text-slate-100"
            >
              <option value="7">{lang === 'am' ? '7 ቀናት' : 'Next 7 days'}</option>
              <option value="14">{lang === 'am' ? '14 ቀናት' : 'Next 14 days'}</option>
              <option value="30">{lang === 'am' ? '30 ቀናት' : 'Next 30 days'}</option>
            </select>
          </div>

          <button
            type="button"
            disabled={runningSchedule || loading}
            onClick={handleRunAutoSchedule}
            className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-lg border border-[#166534] bg-[#166534] px-5 text-sm font-semibold text-white transition-colors hover:bg-[#14532D] disabled:opacity-60 cursor-pointer"
          >
            <RefreshCw
              className={`h-4 w-4 ${runningSchedule ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            <span>
              {runningSchedule
                ? '...'
                : lang === 'am'
                  ? 'አሁን እንደገና አቅድ'
                  : 'Re-plan Unconfirmed Now'}
            </span>
          </button>
        </div>

        {error && (
          <div role="alert" className="rounded-lg border border-red-200 dark:border-red-800/60 bg-red-50 dark:bg-red-950/40 px-4 py-2.5 text-sm text-red-800 dark:text-red-300">
            {error}
          </div>
        )}
        {notice && (
          <div role="status" className="rounded-lg border border-emerald-200 dark:border-emerald-800/60 bg-emerald-50 dark:bg-emerald-950/50 px-4 py-2.5 text-sm font-medium text-[#166534] dark:text-emerald-400">
            {notice}
          </div>
        )}
      </section>

      {/* Upcoming Schedule List */}
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6">
        <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800/80 pb-4">
          <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">{t(lang, 'upcomingSessions')}</h3>
          <span className="font-mono text-xs text-slate-500 dark:text-slate-400 tabular-nums">{upcoming.length}</span>
        </div>

        {upcoming.length === 0 ? (
          <div className="py-10 text-center">
            <CalendarClock className="mx-auto h-8 w-8 text-slate-300 dark:text-slate-600" aria-hidden="true" />
            <p className="mt-2 text-sm text-slate-500 dark:text-slate-400">
              {lang === 'am'
                ? 'እስካሁን የተያዘ ቀጠሮ የለም። ራስ-ሰር አቀናባሪው ጊዜያቸው የደረሱ አባላት ሲኖሩ ወዲያውኑ ያቅዳል።'
                : 'No upcoming consultations scheduled yet. Due members are planned automatically when automatic scheduling is enabled.'}
            </p>
          </div>
        ) : (
          <div className="mt-4 space-y-4">
            {upcomingByDay.map((group) => {
              const overCap = group.items.length > maxDailyCalls;
              return (
                <div key={group.dayKey} className="rounded-xl border border-slate-100 dark:border-slate-800/80 bg-slate-50/50 dark:bg-slate-800/40 p-3.5">
                  <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-200/70 dark:border-slate-700/70">
                    <span className="text-xs font-bold text-slate-900 dark:text-slate-100">
                      {formatParishDate(group.date, calendar, lang, true)}
                    </span>
                    <span
                      className={`font-mono text-xs font-semibold tabular-nums ${
                        overCap ? 'text-amber-800 dark:text-amber-300' : 'text-[#166534] dark:text-emerald-400'
                      }`}
                    >
                      {group.items.length} / {maxDailyCalls}{' '}
                      {lang === 'am' ? 'ጥሪ' : group.items.length === 1 ? 'call' : 'calls'}
                    </span>
                  </div>
                  <div className="divide-y divide-slate-100 dark:divide-slate-800">
                    {group.items.map((c) => {
                      const start = new Date(c.scheduledStart);
                      const name = lang === 'am' && c.memberNameAm ? c.memberNameAm : c.memberName;
                      return (
                        <div
                          key={c.id}
                          className="flex flex-col gap-2 py-2.5 sm:flex-row sm:items-center sm:justify-between"
                        >
                          <div>
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">{name}</span>
                              {c.scheduledByPriest && (
                                <>
                                  <span aria-hidden="true" className="text-slate-300 dark:text-slate-600">
                                    ·
                                  </span>
                                  <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#166534] dark:text-emerald-400">
                                    <Lock className="h-3 w-3" aria-hidden="true" />
                                    <span>{lang === 'am' ? 'በካህን የተያዘ' : 'Priest Scheduled'}</span>
                                  </span>
                                </>
                              )}
                            </div>
                            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                              <span>{formatEatTime(start, lang)}</span>
                              <span aria-hidden="true">·</span>
                              <span className="font-sans">{t(lang, 'modePhone')}</span>
                            </div>
                          </div>
                          <div className="flex flex-wrap items-center gap-2 self-start sm:self-center">
                            <a
                              href={`tel:${c.phone}`}
                              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3 text-xs font-semibold text-[#166534] dark:text-emerald-400 hover:bg-slate-50 dark:hover:bg-slate-800/70 whitespace-nowrap"
                            >
                              <Phone className="h-3.5 w-3.5" aria-hidden="true" />
                              <span className="font-mono tabular-nums">{c.phone}</span>
                            </a>
                            {isAdmin &&
                              (confirmDeleteId === c.id ? (
                                <div className="inline-flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    disabled={deletingId === c.id}
                                    onClick={() => void handleDeleteConsultation(c.id)}
                                    className="inline-flex min-h-[38px] items-center rounded-lg bg-red-600 px-3 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-50 whitespace-nowrap cursor-pointer"
                                  >
                                    {deletingId === c.id
                                      ? '...'
                                      : lang === 'am'
                                        ? 'አረጋግጥ'
                                        : 'Confirm'}
                                  </button>
                                  <button
                                    type="button"
                                    disabled={deletingId === c.id}
                                    onClick={() => setConfirmDeleteId(null)}
                                    className="inline-flex min-h-[38px] items-center rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-2.5 text-xs font-semibold text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800/70 whitespace-nowrap cursor-pointer"
                                  >
                                    {lang === 'am' ? 'ተወው' : 'Cancel'}
                                  </button>
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteId(c.id)}
                                  aria-label={lang === 'am' ? 'ቀጠሮ ሰርዝ' : 'Delete appointment'}
                                  className="inline-flex min-h-[38px] items-center gap-1 rounded-lg border border-red-200 dark:border-red-800/60 bg-white dark:bg-slate-900 px-2.5 text-xs font-semibold text-red-700 dark:text-red-300 hover:bg-red-50 dark:hover:bg-red-950/40 whitespace-nowrap cursor-pointer"
                                >
                                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                                  <span>{lang === 'am' ? 'ሰርዝ' : 'Delete'}</span>
                                </button>
                              ))}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
};
