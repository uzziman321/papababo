import React, { useCallback, useEffect, useState } from 'react';
import { CalendarClock, Check, Lock, Phone, StickyNote, Trash2 } from 'lucide-react';
import {
  formatEatTime,
  formatParishDate,
  getEatDateParts,
  type AppLanguage,
  type CalendarType,
} from '../lib/ethiopian-calendar.ts';
import { authFetch } from '../lib/firebase.ts';
import { t } from '../lib/i18n.ts';
import { formatNameWithChristianName } from '../lib/member-name.ts';
import {
  buildEatUtcDate,
  type ConsultationConfirmation,
  type ConsultationOutcome,
} from '../lib/scheduler.ts';
import type { ConsultationItem, PriestDashboardData } from '../types/app.ts';
import { EthiopianDateInput, EthiopianTimeInput } from './EthiopianDateTimeInputs.tsx';

interface PriestDailyDashboardViewProps {
  lang: AppLanguage;
  calendar: CalendarType;
  isAdmin?: boolean;
  onGoToScheduler?: () => void;
}

interface RescheduleDraft {
  targetKey: string; // 'cons:<id>' | 'member:<id>'
  consultationId?: number;
  memberId: number;
  memberName: string;
  actionMode: 'move' | 'followup';
  dateEat: string; // YYYY-MM-DD (EAT)
  timeEat: string; // HH:MM (EAT)
  durationMinutes: number;
  note: string;
}

function getDefaultEatDate(daysAhead = 1): string {
  const eat = getEatDateParts(new Date(Date.now() + daysAhead * 24 * 60 * 60 * 1000));
  return `${eat.year}-${String(eat.month).padStart(2, '0')}-${String(eat.day).padStart(2, '0')}`;
}

function getEatDateAndTimeFromIso(iso: string): { dateEat: string; timeEat: string } {
  const eat = getEatDateParts(new Date(iso));
  return {
    dateEat: `${eat.year}-${String(eat.month).padStart(2, '0')}-${String(eat.day).padStart(2, '0')}`,
    timeEat: `${String(eat.hour).padStart(2, '0')}:${String(eat.minute).padStart(2, '0')}`,
  };
}

function parseEatDateTimeToUtc(dateEat: string, timeEat: string): Date | null {
  const [y, m, d] = dateEat.split('-').map(Number);
  const [hh, mm] = timeEat.split(':').map(Number);
  if (!y || !m || !d || !Number.isFinite(hh) || !Number.isFinite(mm)) {
    return null;
  }
  const dt = buildEatUtcDate(y, m, d, hh, mm);
  return Number.isNaN(dt.getTime()) ? null : dt;
}

export const PriestDailyDashboardView: React.FC<PriestDailyDashboardViewProps> = ({
  lang,
  calendar,
  isAdmin = false,
}) => {
  const [data, setData] = useState<PriestDashboardData | null>(null);
  const [activeTab, setActiveTab] = useState<'today' | 'confirmed' | 'upcoming'>('today');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);
  const [deletingId, setDeletingId] = useState<number | null>(null);
  const [editingNoteId, setEditingNoteId] = useState<number | null>(null);
  const [noteDraft, setNoteDraft] = useState('');
  const [savingNoteId, setSavingNoteId] = useState<number | null>(null);
  const [rescheduleDraft, setRescheduleDraft] = useState<RescheduleDraft | null>(null);
  const [savingReschedule, setSavingReschedule] = useState(false);

  const loadDashboard = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await authFetch('/api/consultations/dashboard');
      const json = (await res.json()) as PriestDashboardData & { error?: string };
      if (!res.ok) {
        setError(json.error ?? 'Could not load daily dashboard.');
        return;
      }
      setData(json);
    } catch {
      setError('Network error loading dashboard.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadDashboard();
  }, [loadDashboard]);

  const handleOutcomeChange = async (consultationId: number, outcome: ConsultationOutcome) => {
    setBusyId(consultationId);
    setNotice(null);
    setError(null);
    try {
      const res = await authFetch(`/api/consultations/${consultationId}/outcome`, {
        method: 'PATCH',
        body: JSON.stringify({ outcome }),
      });
      const json = (await res.json()) as {
        rescheduledSession?: { scheduledStart: string } | null;
        nextDueDate?: string | null;
        error?: string;
      };
      if (!res.ok) {
        setError(json.error ?? 'Could not save outcome.');
        return;
      }

      if (json.nextDueDate) {
        const due = new Date(json.nextDueDate);
        setNotice(
          lang === 'am'
            ? `ጥሪው ተጠናቋል — ቀጣይ ቀጠሮ ለ${formatParishDate(due, calendar, lang)} ተሰልቷል።`
            : `Marked completed — next consultation due on ${formatParishDate(due, calendar, lang)}.`,
        );
      } else if (
        outcome === 'no_answer' ||
        outcome === 'rescheduled' ||
        outcome === 'follow_up_required'
      ) {
        setNotice(
          lang === 'am'
            ? 'ውጤቱ ተመዝግቧል — አዲስ ቀንና ሰዓት ለመምረጥ «ቀጠሮ ቀይር» የሚለውን ይጫኑ።'
            : 'Outcome saved — click Reschedule to pick a new date and time on your calendar.',
        );
      } else {
        setNotice(t(lang, 'saved'));
      }
      await loadDashboard();
    } catch {
      setError('Network error saving outcome.');
    } finally {
      setBusyId(null);
    }
  };

  const handleConfirmationChange = async (
    consultationId: number,
    confirmationStatus: ConsultationConfirmation,
  ) => {
    setBusyId(consultationId);
    try {
      const res = await authFetch(`/api/consultations/${consultationId}/confirmation`, {
        method: 'PATCH',
        body: JSON.stringify({ confirmationStatus }),
      });
      if (res.ok) {
        await loadDashboard();
      }
    } finally {
      setBusyId(null);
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
      const json = (await res.json()) as { error?: string };
      if (!res.ok) {
        setError(json.error ?? 'Could not delete appointment.');
        return;
      }
      setConfirmDeleteId(null);
      setNotice(lang === 'am' ? 'ቀጠሮው ተሰርዟል።' : 'Appointment deleted.');
      await loadDashboard();
    } catch {
      setError('Network error while deleting appointment.');
    } finally {
      setDeletingId(null);
    }
  };

  const openNoteEditor = (consultationId: number, currentNote?: string | null) => {
    if (editingNoteId === consultationId) {
      setEditingNoteId(null);
      setNoteDraft('');
      return;
    }
    setEditingNoteId(consultationId);
    setNoteDraft(currentNote ?? '');
  };

  const handleSaveNote = async (consultationId: number) => {
    setSavingNoteId(consultationId);
    setError(null);
    setNotice(null);
    try {
      const res = await authFetch(`/api/consultations/${consultationId}/note`, {
        method: 'PATCH',
        body: JSON.stringify({ followUpNote: noteDraft }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) {
        setError(json.error ?? 'Could not save follow-up note.');
        return;
      }
      setEditingNoteId(null);
      setNoteDraft('');
      setNotice(
        lang === 'am'
          ? 'የክትትል ማስታወሻ ተቀምጧል። በቀጣይ ጥሪ ጊዜ በራስ-ሰር ይታያል።'
          : 'Follow-up note saved — it will appear automatically before your next call.',
      );
      await loadDashboard();
    } catch {
      setError('Network error saving follow-up note.');
    } finally {
      setSavingNoteId(null);
    }
  };

  const openConsultationRescheduler = (c: ConsultationItem) => {
    const key = `cons:${c.id}`;
    if (rescheduleDraft?.targetKey === key) {
      setRescheduleDraft(null);
      return;
    }
    const normalName = lang === 'am' && c.memberNameAm ? c.memberNameAm : c.memberName;
    const name = formatNameWithChristianName(c.memberChristianName, normalName);
    const isCompleted = c.outcome === 'completed';
    const existingDuration = Math.round(
      (new Date(c.scheduledEnd).getTime() - new Date(c.scheduledStart).getTime()) / (60 * 1000),
    );
    const { dateEat, timeEat } = getEatDateAndTimeFromIso(c.scheduledStart);
    const isPastOrToday = new Date(c.scheduledStart).getTime() <= Date.now();
    setRescheduleDraft({
      targetKey: key,
      consultationId: c.id,
      memberId: c.memberId,
      memberName: name,
      actionMode: isCompleted ? 'followup' : 'move',
      dateEat: isCompleted || isPastOrToday ? getDefaultEatDate(1) : dateEat,
      timeEat: timeEat || '10:00',
      durationMinutes: existingDuration >= 10 && existingDuration <= 180 ? existingDuration : 30,
      note: isCompleted ? '' : (c.followUpNote ?? ''),
    });
    setError(null);
  };

  const handleSubmitReschedule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rescheduleDraft) return;
    const utcStart = parseEatDateTimeToUtc(rescheduleDraft.dateEat, rescheduleDraft.timeEat);
    if (!utcStart) {
      setError(lang === 'am' ? 'እባክዎ ትክክለኛ ቀንና ሰዓት ይምረጡ።' : 'Please select a valid date and time.');
      return;
    }

    setSavingReschedule(true);
    setError(null);
    setNotice(null);
    try {
      const isMove =
        rescheduleDraft.actionMode === 'move' && Boolean(rescheduleDraft.consultationId);
      const endpoint = isMove
        ? `/api/consultations/${rescheduleDraft.consultationId}/reschedule`
        : '/api/consultations';
      const method = isMove ? 'PATCH' : 'POST';
      const payload = isMove
        ? {
            customStartIso: utcStart.toISOString(),
            durationMinutes: rescheduleDraft.durationMinutes,
            followUpNote: rescheduleDraft.note,
          }
        : {
            memberId: rescheduleDraft.memberId,
            mode: 'phone',
            customStartIso: utcStart.toISOString(),
            durationMinutes: rescheduleDraft.durationMinutes,
            followUpNote: rescheduleDraft.note || undefined,
            lockByPriest: true,
          };

      const res = await authFetch(endpoint, {
        method,
        body: JSON.stringify(payload),
      });
      const json = (await res.json()) as {
        consultation?: { scheduledStart: string };
        error?: string;
      };
      if (!res.ok) {
        setError(json.error ?? 'Could not save rescheduled call.');
        return;
      }

      const savedDate = json.consultation ? new Date(json.consultation.scheduledStart) : utcStart;
      setNotice(
        lang === 'am'
          ? `ለ${rescheduleDraft.memberName} ቀጠሮ በ${formatParishDate(savedDate, calendar, lang)} · ${formatEatTime(savedDate, lang)} ተይዟል (በካህን የተቆለፈ — ራስ-ሰር ማቀጃው አይቀይረውም፤ በቴሌግራም ተልኳል)።`
          : `${isMove ? 'Rescheduled' : 'Scheduled follow-up for'} ${rescheduleDraft.memberName} on ${formatParishDate(savedDate, calendar, lang)} · ${formatEatTime(savedDate, lang)} (Priest-locked against Auto-Scheduler; Telegram notification sent).`,
      );
      setRescheduleDraft(null);
      await loadDashboard();
    } catch {
      setError('Network error saving schedule.');
    } finally {
      setSavingReschedule(false);
    }
  };

  const renderRescheduleForm = (allowMove: boolean) => {
    if (!rescheduleDraft) return null;
    const previewDate = parseEatDateTimeToUtc(rescheduleDraft.dateEat, rescheduleDraft.timeEat);
    return (
      <form
        onSubmit={handleSubmitReschedule}
        className="rounded-xl border border-emerald-200 dark:border-emerald-800/60 bg-emerald-50/40 dark:bg-emerald-950/40 p-4 space-y-3"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-bold text-[#166534] dark:text-emerald-400">
            <Lock className="h-3.5 w-3.5" aria-hidden="true" />
            <span>
              {lang === 'am'
                ? `ለ${rescheduleDraft.memberName} ተጨማሪ ቀጠሮ / ቀጠሮ መቀየሪያ`
                : `Priest Schedule for ${rescheduleDraft.memberName}`}
            </span>
          </div>
          {allowMove && (
            <div className="flex items-center gap-3 text-xs">
              <label className="inline-flex items-center gap-1.5 cursor-pointer text-slate-700 dark:text-slate-300">
                <input
                  type="radio"
                  name={`mode-${rescheduleDraft.targetKey}`}
                  checked={rescheduleDraft.actionMode === 'move'}
                  onChange={() =>
                    setRescheduleDraft((prev) => (prev ? { ...prev, actionMode: 'move' } : null))
                  }
                  className="accent-[#166534]"
                />
                <span>{lang === 'am' ? 'ይህን ቀጠሮ ቀይር' : 'Move this call'}</span>
              </label>
              <label className="inline-flex items-center gap-1.5 cursor-pointer text-slate-700 dark:text-slate-300">
                <input
                  type="radio"
                  name={`mode-${rescheduleDraft.targetKey}`}
                  checked={rescheduleDraft.actionMode === 'followup'}
                  onChange={() =>
                    setRescheduleDraft((prev) =>
                      prev ? { ...prev, actionMode: 'followup' } : null,
                    )
                  }
                  className="accent-[#166534]"
                />
                <span>{lang === 'am' ? 'ተጨማሪ ክትትል ያዝ' : 'Add follow-up call'}</span>
              </label>
            </div>
          )}
        </div>

        <div className="grid grid-cols-1 gap-3 lg:grid-cols-12">
          <div className="lg:col-span-5">
            <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
              {lang === 'am' ? 'ቀን (የኢትዮጵያ ቀን)' : 'Date (Ethiopian Calendar)'}
            </label>
            <EthiopianDateInput
              compact
              lang={lang}
              value={rescheduleDraft.dateEat}
              onChange={(nextDate) =>
                setRescheduleDraft((prev) => (prev ? { ...prev, dateEat: nextDate } : null))
              }
            />
          </div>

          <div className="lg:col-span-4">
            <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
              {lang === 'am' ? 'ሰዓት (የኢትዮጵያ ሰዓት)' : 'Time (Ethiopian Time)'}
            </label>
            <EthiopianTimeInput
              compact
              lang={lang}
              value={rescheduleDraft.timeEat}
              onChange={(nextTime) =>
                setRescheduleDraft((prev) => (prev ? { ...prev, timeEat: nextTime } : null))
              }
            />
          </div>

          <div className="lg:col-span-3">
            <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
              {lang === 'am' ? 'ቆይታ (ደቂቃ)' : 'Duration'}
            </label>
            <select
              value={rescheduleDraft.durationMinutes}
              onChange={(e) =>
                setRescheduleDraft((prev) =>
                  prev ? { ...prev, durationMinutes: Number(e.target.value) || 30 } : null,
                )
              }
              className="min-h-[38px] w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3 text-xs text-slate-900 dark:text-slate-100 focus:border-[#166534] focus:outline-none"
            >
              <option value={15}>15 {lang === 'am' ? 'ደቂቃ' : 'min'}</option>
              <option value={30}>30 {lang === 'am' ? 'ደቂቃ' : 'min'}</option>
              <option value={45}>45 {lang === 'am' ? 'ደቂቃ' : 'min'}</option>
              <option value={60}>60 {lang === 'am' ? 'ደቂቃ' : 'min'}</option>
            </select>
          </div>
        </div>

        {previewDate && (
          <div className="text-xs font-medium text-slate-700 dark:text-slate-300">
            {lang === 'am' ? 'የተመረጠው ቀን፦ ' : 'Selected: '}
            <span className="font-semibold text-slate-900 dark:text-slate-100">
              {formatParishDate(previewDate, calendar, lang, true)} · {formatEatTime(previewDate, lang)}
            </span>
          </div>
        )}

        <div>
          <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300">
            {lang === 'am' ? 'አጭር የክትትል ማስታወሻ (አማራጭ)' : 'Engagement note (optional)'}
          </label>
          <input
            type="text"
            maxLength={500}
            value={rescheduleDraft.note}
            onChange={(e) =>
              setRescheduleDraft((prev) => (prev ? { ...prev, note: e.target.value } : null))
            }
            placeholder={
              lang === 'am'
                ? 'ለምሳሌ፦ ለተጨማሪ ምክክርና ጸሎት...'
                : 'e.g. Follow-up spiritual guidance call...'
            }
            className="mt-1 min-h-[38px] w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-xs text-slate-900 dark:text-slate-100 focus:border-[#166534] focus:outline-none"
          />
        </div>

        <p className="text-[11px] text-slate-600 dark:text-slate-400">
          {lang === 'am'
            ? 'ይህ ቀጠሮ በካህን የተቆለፈ ይሆናል — አስተዳዳሪው ራስ-ሰር ማቀጃውን ቢያስኬድም አይቀየርም፤ ለአባሉም በቴሌግራም ማሳወቂያ ይላካል።'
            : 'Locked by Priest — Admin’s Auto-Scheduler will preserve this appointment even if re-run, and the member is notified on Telegram.'}
        </p>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="submit"
            disabled={savingReschedule}
            className="min-h-[38px] rounded-lg bg-[#166534] px-4 text-xs font-semibold text-white hover:bg-[#14532D] disabled:opacity-60 cursor-pointer"
          >
            {savingReschedule
              ? '...'
              : rescheduleDraft.actionMode === 'move' && allowMove
                ? lang === 'am'
                  ? 'ቀጠሮውን ቀይርና ቆልፍ'
                  : 'Save Rescheduled Time'
                : lang === 'am'
                  ? 'ተጨማሪ ቀጠሮ ያዝና ቆልፍ'
                  : 'Schedule & Lock Follow-Up'}
          </button>
          <button
            type="button"
            onClick={() => setRescheduleDraft(null)}
            className="min-h-[38px] rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3.5 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/70 cursor-pointer"
          >
            {t(lang, 'cancel')}
          </button>
        </div>
      </form>
    );
  };

  if (loading && !data) {
    return (
      <div className="space-y-4">
        <div className="h-24 rounded-2xl bg-slate-200 dark:bg-slate-700 animate-pulse" />
        <div className="h-56 rounded-2xl bg-slate-200 dark:bg-slate-700 animate-pulse" />
      </div>
    );
  }

  const summary = data?.summary ?? {
    todayCount: 0,
    confirmedTodayCount: 0,
    completedTodayCount: 0,
    urgentCount: 0,
    totalMembers: 0,
  };
  const todayList = data?.todayConsultations ?? [];
  const confirmedTodayList = todayList.filter((c) => c.confirmationStatus === 'confirmed');
  const upcomingList = data?.upcomingConsultations ?? [];

  const visibleList =
    activeTab === 'today'
      ? todayList
      : activeTab === 'confirmed'
        ? confirmedTodayList
        : upcomingList;

  const emptyMessage =
    activeTab === 'today'
      ? lang === 'am'
        ? 'ለዛሬ የተያዘ የጥሪ ቀጠሮ የለም።'
        : 'No members scheduled for today.'
      : activeTab === 'confirmed'
        ? lang === 'am'
          ? 'ዛሬ ያረጋገጠ አባል የለም።'
          : 'No confirmed members for today yet.'
        : lang === 'am'
          ? 'ቀጣይ የተያዘ ጥሪ የለም።'
          : 'No upcoming calls scheduled.';

  return (
    <div className="space-y-6">
      {/* 3-Column Interactive Tab Strip */}
      <section
        role="tablist"
        aria-label={lang === 'am' ? 'የጥሪ ቀጠሮ ማጣሪያ' : 'Scheduled calls filter'}
        className="grid grid-cols-1 divide-y divide-slate-200 dark:divide-slate-800 overflow-hidden rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 sm:grid-cols-3 sm:divide-x sm:divide-y-0"
      >
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'today'}
          onClick={() => setActiveTab('today')}
          className={`p-5 text-left transition-colors cursor-pointer border-b-2 ${
            activeTab === 'today'
              ? 'border-b-[#166534] bg-emerald-50/40 dark:bg-emerald-950/40'
              : 'border-b-transparent hover:bg-slate-50/70'
          }`}
        >
          <div
            className={`text-xs font-medium ${
              activeTab === 'today' ? 'text-[#166534] dark:text-emerald-400 font-semibold' : 'text-slate-500 dark:text-slate-400'
            }`}
          >
            {t(lang, 'todaySessions')}
          </div>
          <div className="mt-1.5 font-mono text-2xl font-bold text-slate-900 dark:text-slate-100 tabular-nums">
            {summary.todayCount}
          </div>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'confirmed'}
          onClick={() => setActiveTab('confirmed')}
          className={`p-5 text-left transition-colors cursor-pointer border-b-2 ${
            activeTab === 'confirmed'
              ? 'border-b-[#166534] bg-emerald-50/40 dark:bg-emerald-950/40'
              : 'border-b-transparent hover:bg-slate-50/70'
          }`}
        >
          <div
            className={`text-xs font-medium ${
              activeTab === 'confirmed' ? 'text-[#166534] dark:text-emerald-400 font-semibold' : 'text-slate-500 dark:text-slate-400'
            }`}
          >
            {lang === 'am' ? 'ያረጋገጡ' : 'Confirmed'}
          </div>
          <div className="mt-1.5 font-mono text-2xl font-bold text-[#166534] dark:text-emerald-400 tabular-nums">
            {summary.confirmedTodayCount}
          </div>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'upcoming'}
          onClick={() => setActiveTab('upcoming')}
          className={`p-5 text-left transition-colors cursor-pointer border-b-2 ${
            activeTab === 'upcoming'
              ? 'border-b-[#166534] bg-emerald-50/40 dark:bg-emerald-950/40'
              : 'border-b-transparent hover:bg-slate-50/70'
          }`}
        >
          <div
            className={`text-xs font-medium ${
              activeTab === 'upcoming' ? 'text-[#166534] dark:text-emerald-400 font-semibold' : 'text-slate-500 dark:text-slate-400'
            }`}
          >
            {lang === 'am' ? 'ቀሪ ጥሪዎች' : 'Upcoming Calls'}
          </div>
          <div className="mt-1.5 font-mono text-2xl font-bold text-slate-900 dark:text-slate-100 tabular-nums">
            {upcomingList.length}
          </div>
        </button>
      </section>

      {error && (
        <div role="alert" className="rounded-lg border border-red-200 dark:border-red-800/60 bg-red-50 dark:bg-red-950/40 px-4 py-3 text-sm text-red-800 dark:text-red-300">
          {error}
        </div>
      )}
      {notice && (
        <div role="status" className="rounded-lg border border-emerald-200 dark:border-emerald-800/60 bg-emerald-50 dark:bg-emerald-950/50 px-4 py-3 text-sm font-medium text-[#166534] dark:text-emerald-400">
          {notice}
        </div>
      )}

      {/* Scheduled Members List for Active Tab */}
      <section role="tabpanel" className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
        {visibleList.length === 0 ? (
          <div className="px-6 py-12 text-center text-sm text-slate-500 dark:text-slate-400">{emptyMessage}</div>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {visibleList.map((c) => {
              const start = new Date(c.scheduledStart);
              const normalName = lang === 'am' && c.memberNameAm ? c.memberNameAm : c.memberName;
              const name = formatNameWithChristianName(c.memberChristianName, normalName);
              const lastDate = c.lastConsultationAt
                ? formatParishDate(new Date(c.lastConsultationAt), calendar, lang, false)
                : t(lang, 'neverConsulted');
              const prevNoteDate = c.previousNoteAt
                ? formatParishDate(new Date(c.previousNoteAt), calendar, lang, false)
                : null;
              const isEditingNote = editingNoteId === c.id;
              const isRescheduling = rescheduleDraft?.targetKey === `cons:${c.id}`;
              const isUpcomingTab = activeTab === 'upcoming';

              return (
                <div key={c.id} className="px-6 py-4 space-y-3">
                  <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-sm font-bold text-[#166534] dark:text-emerald-400 tabular-nums">
                          {isUpcomingTab
                            ? `${formatParishDate(start, calendar, lang, true)} · ${formatEatTime(start, lang)}`
                            : formatEatTime(start, lang)}
                        </span>
                        <span aria-hidden="true" className="text-slate-300">
                          ·
                        </span>
                        <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">{name}</span>
                        <span aria-hidden="true" className="text-slate-300">
                          ·
                        </span>
                        <span
                          className={`text-xs font-semibold ${
                            c.isCommunicant ? 'text-[#166534] dark:text-emerald-400' : 'text-slate-500 dark:text-slate-400'
                          }`}
                        >
                          {c.isCommunicant ? t(lang, 'communicant') : t(lang, 'nonCommunicant')}
                        </span>
                        {c.scheduledByPriest && (
                          <>
                            <span aria-hidden="true" className="text-slate-300">
                              ·
                            </span>
                            <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#166534] dark:text-emerald-400">
                              <Lock className="h-3 w-3" aria-hidden="true" />
                              <span>{lang === 'am' ? 'በካህን የተያዘ' : 'Priest Scheduled'}</span>
                            </span>
                          </>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                        <span className="font-mono tabular-nums text-slate-700 dark:text-slate-300">{c.phone}</span>
                        <span aria-hidden="true">·</span>
                        <span>
                          {t(lang, 'lastConsultation')}: {lastDate}
                        </span>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                      {/* One-Click Call Link */}
                      <a
                        href={`tel:${c.phone}`}
                        className="inline-flex min-h-[44px] items-center gap-2 rounded-lg bg-[#166534] px-4 text-xs font-semibold text-white hover:bg-[#14532D] whitespace-nowrap"
                      >
                        <Phone className="h-4 w-4" aria-hidden="true" />
                        <span>{t(lang, 'callNow')}</span>
                      </a>

                      {/* Update Note (ማስታወሻ) Toggle */}
                      <button
                        type="button"
                        onClick={() => openNoteEditor(c.id, c.followUpNote)}
                        className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border px-3 text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                          isEditingNote || c.followUpNote
                            ? 'border-emerald-300 dark:border-emerald-700/70 bg-emerald-50 dark:bg-emerald-950/50 text-[#166534] dark:text-emerald-400 hover:bg-emerald-100'
                            : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/70'
                        }`}
                      >
                        <StickyNote className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>
                          {c.followUpNote
                            ? lang === 'am'
                              ? 'ማስታወሻ ያስተካክሉ'
                              : 'Edit Note'
                            : lang === 'am'
                              ? 'ማስታወሻ'
                              : 'Add Note'}
                        </span>
                      </button>

                      {/* Reschedule / Follow-Up Button */}
                      <button
                        type="button"
                        onClick={() => openConsultationRescheduler(c)}
                        className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border px-3 text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                          isRescheduling
                            ? 'border-[#166534] bg-emerald-50 dark:bg-emerald-950/50 text-[#166534] dark:text-emerald-400'
                            : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/70'
                        }`}
                      >
                        <CalendarClock className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>
                          {c.outcome === 'completed'
                            ? lang === 'am'
                              ? 'ተጨማሪ ቀጠሮ'
                              : 'Follow-Up'
                            : lang === 'am'
                              ? 'ቀጠሮ ቀይር'
                              : 'Reschedule'}
                        </span>
                      </button>

                      {/* Confirmation & Outcome Selectors on Today / Confirmed Tabs */}
                      {!isUpcomingTab && (
                        <>
                          <select
                            aria-label={`Confirmation status for ${name}`}
                            disabled={busyId === c.id}
                            value={c.confirmationStatus}
                            onChange={(e) =>
                              handleConfirmationChange(
                                c.id,
                                e.target.value as ConsultationConfirmation,
                              )
                            }
                            className="min-h-[44px] rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-2.5 text-xs font-medium text-slate-700 dark:text-slate-300"
                          >
                            <option value="pending">{t(lang, 'confirmPending')}</option>
                            <option value="confirmed">{t(lang, 'confirmConfirmed')}</option>
                            <option value="declined">{t(lang, 'confirmDeclined')}</option>
                            <option value="reschedule_requested">
                              {t(lang, 'confirmRescheduleReq')}
                            </option>
                          </select>

                          <select
                            aria-label={`Outcome for ${name}`}
                            disabled={busyId === c.id}
                            value={c.outcome}
                            onChange={(e) =>
                              handleOutcomeChange(c.id, e.target.value as ConsultationOutcome)
                            }
                            className="min-h-[44px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-xs font-semibold text-slate-900 dark:text-slate-100"
                          >
                            <option value="scheduled">{t(lang, 'outcomeScheduled')}</option>
                            <option value="completed">{t(lang, 'outcomeCompleted')}</option>
                            <option value="no_answer">{t(lang, 'outcomeNoAnswer')}</option>
                            <option value="rescheduled">{t(lang, 'outcomeRescheduled')}</option>
                            <option value="follow_up_required">{t(lang, 'outcomeFollowUp')}</option>
                          </select>
                        </>
                      )}

                      {/* Admin-Only Delete Appointment Control */}
                      {isAdmin &&
                        (confirmDeleteId === c.id ? (
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={deletingId === c.id}
                              onClick={() => void handleDeleteConsultation(c.id)}
                              className="inline-flex min-h-[44px] items-center rounded-lg bg-red-600 px-3 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-50 whitespace-nowrap cursor-pointer"
                            >
                              {deletingId === c.id
                                ? '...'
                                : lang === 'am'
                                  ? 'ሰርዝ አረጋግጥ'
                                  : 'Confirm Delete'}
                            </button>
                            <button
                              type="button"
                              disabled={deletingId === c.id}
                              onClick={() => setConfirmDeleteId(null)}
                              className="inline-flex min-h-[44px] items-center rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-2.5 text-xs font-semibold text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800/70 whitespace-nowrap cursor-pointer"
                            >
                              {lang === 'am' ? 'ተወው' : 'Cancel'}
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(c.id)}
                            aria-label={lang === 'am' ? 'ቀጠሮ ሰርዝ' : 'Delete appointment'}
                            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-red-200 dark:border-red-800/60 bg-white dark:bg-slate-900 px-3 text-xs font-semibold text-red-700 dark:text-red-300 hover:bg-red-50 whitespace-nowrap cursor-pointer"
                          >
                            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>{lang === 'am' ? 'ሰርዝ' : 'Delete'}</span>
                          </button>
                        ))}
                    </div>
                  </div>

                  {/* Inline Priest Reschedule / Follow-Up Form */}
                  {isRescheduling && renderRescheduleForm(true)}

                  {/* Previous Call Note Reminder */}
                  {c.previousNote && (
                    <div className="flex items-start gap-2 rounded-lg border border-amber-200 dark:border-amber-800/60 bg-amber-50/70 dark:bg-amber-950/40 px-3.5 py-2.5 text-xs text-amber-950 dark:text-amber-100">
                      <StickyNote className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-700 dark:text-amber-300" aria-hidden="true" />
                      <div className="min-w-0 leading-relaxed">
                        <span className="font-semibold">
                          {lang === 'am' ? 'ያለፈው ጥሪ ማስታወሻ' : 'Last call note'}
                          {prevNoteDate ? ` (${prevNoteDate})` : ''}:{' '}
                        </span>
                        <span className="whitespace-pre-wrap">{c.previousNote}</span>
                      </div>
                    </div>
                  )}

                  {/* Saved Note */}
                  {c.followUpNote && !isEditingNote && (
                    <div className="flex items-start gap-2 rounded-lg border border-emerald-200 dark:border-emerald-800/60 bg-emerald-50/60 dark:bg-emerald-950/50 px-3.5 py-2.5 text-xs text-emerald-950 dark:text-emerald-100">
                      <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#166534] dark:text-emerald-400" aria-hidden="true" />
                      <div className="min-w-0 leading-relaxed">
                        <span className="font-semibold">
                          {lang === 'am' ? 'ማስታወሻ፦ ' : 'Note: '}
                        </span>
                        <span className="whitespace-pre-wrap">{c.followUpNote}</span>
                      </div>
                    </div>
                  )}

                  {/* Inline Note (ማስታወሻ) Editor */}
                  {isEditingNote && (
                    <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60 p-3.5 space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <label
                          htmlFor={`note-input-${c.id}`}
                          className="text-xs font-semibold text-slate-700 dark:text-slate-300"
                        >
                          {lang === 'am'
                            ? 'ማስታወሻ (ለቀጣይ ጥሪ ለማስታወስ)'
                            : 'Follow-up note (to remember before the next call)'}
                        </label>
                        <span className="font-mono text-[11px] text-slate-400 dark:text-slate-500 tabular-nums">
                          {noteDraft.length}/500
                        </span>
                      </div>
                      <textarea
                        id={`note-input-${c.id}`}
                        rows={2}
                        maxLength={500}
                        value={noteDraft}
                        onChange={(e) => setNoteDraft(e.target.value)}
                        placeholder={
                          lang === 'am'
                            ? 'ለምሳሌ፦ ስለ ቤተሰባቸው ጤና ይጠይቁ፣ በቀጣይ ሳምንት እንደገና ይደውሉ...'
                            : 'e.g. Check on family health, follow up on prayer request next call...'
                        }
                        className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:border-[#166534] focus:outline-none"
                      />
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={savingNoteId === c.id}
                          onClick={() => void handleSaveNote(c.id)}
                          className="min-h-[38px] rounded-lg bg-[#166534] px-4 text-xs font-semibold text-white hover:bg-[#14532D] disabled:opacity-60 cursor-pointer"
                        >
                          {savingNoteId === c.id
                            ? '...'
                            : lang === 'am'
                              ? 'ማስታወሻ ያስቀምጡ'
                              : 'Save Note'}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setEditingNoteId(null);
                            setNoteDraft('');
                          }}
                          className="min-h-[38px] rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3.5 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/70 cursor-pointer"
                        >
                          {t(lang, 'cancel')}
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
};
