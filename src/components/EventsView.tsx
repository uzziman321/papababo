import React, { useCallback, useEffect, useState } from 'react';
import {
  Bell,
  CalendarDays,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  ExternalLink,
  Heart,
  HeartHandshake,
  MapPin,
  MessageCircle,
  Plus,
  Trash2,
  Users,
  X,
  XCircle,
} from 'lucide-react';
import {
  formatEatTime,
  formatParishDate,
  type AppLanguage,
  type CalendarType,
} from '../lib/ethiopian-calendar.ts';
import { authFetch } from '../lib/firebase.ts';
import { isSafeHttpUrl, parseUrlListJson } from '../lib/image-compress.ts';
import type {
  AppUser,
  EventEngagementData,
  EventRosterRow,
  EventRow,
} from '../types/app.ts';
import { EthiopianDateInput, EthiopianTimeInput } from './EthiopianDateTimeInputs.tsx';

interface EventsViewProps {
  user: AppUser;
  lang: AppLanguage;
  calendar: CalendarType;
  refreshKey?: number;
  onPendingApprovalsChanged?: (openModal?: boolean) => void;
  onRaiseFundsForEvent?: (eventId: number) => void;
}

export const EventsView: React.FC<EventsViewProps> = ({
  user,
  lang,
  calendar,
  refreshKey = 0,
  onPendingApprovalsChanged,
  onRaiseFundsForEvent,
}) => {
  const isAdmin = user.role === 'admin';
  const canApprove = user.role === 'admin' || user.role === 'priest';
  const isOrganizer = user.role === 'group_leader';
  const canManageEvents = canApprove || isOrganizer;

  const [eventsList, setEventsList] = useState<EventRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Create event form
  const [showCreate, setShowCreate] = useState(false);
  const [eventTitle, setEventTitle] = useState('');
  const [eventDate, setEventDate] = useState(() => {
    const d = new Date();
    d.setDate(d.getDate() + 3);
    return d.toISOString().slice(0, 10);
  });
  const [startTimeEat, setStartTimeEat] = useState('09:00');
  const [endTimeEat, setEndTimeEat] = useState('11:30');
  const [location, setLocation] = useState('');
  const [description, setDescription] = useState('');
  const [docLinks, setDocLinks] = useState<string[]>([]);
  const [docInput, setDocInput] = useState('');
  const [saving, setSaving] = useState(false);
  const [approvingEventId, setApprovingEventId] = useState<number | null>(null);
  const [confirmDeleteEventId, setConfirmDeleteEventId] = useState<number | null>(null);
  const [deletingEventId, setDeletingEventId] = useState<number | null>(null);

  // Roster drawer per event
  const [expandedEventId, setExpandedEventId] = useState<number | null>(null);
  const [rosterLoading, setRosterLoading] = useState(false);
  const [roster, setRoster] = useState<EventRosterRow[]>([]);
  const [volunteerDrafts, setVolunteerDrafts] = useState<Record<number, string>>({});
  const [savingRsvpMemberId, setSavingRsvpMemberId] = useState<number | null>(null);

  // Social engagement (Telegram likes & comments) drawer per event
  const [engagementEventId, setEngagementEventId] = useState<number | null>(null);
  const [engagementLoading, setEngagementLoading] = useState(false);
  const [engagementData, setEngagementData] = useState<EventEngagementData | null>(null);

  // Reminder / instruction update inline form
  const [remindingEventId, setRemindingEventId] = useState<number | null>(null);
  const [reminderText, setReminderText] = useState('');
  const [sendingReminder, setSendingReminder] = useState(false);

  const loadEvents = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await authFetch('/api/events');
      const data = (await res.json()) as { events?: EventRow[]; error?: string };
      if (!res.ok) {
        setError(data.error ?? 'Could not load events.');
        return;
      }
      setEventsList(data.events ?? []);
    } catch (err) {
      console.error('Load events failed:', err);
      setError('Network error while loading events.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadEvents();
  }, [loadEvents, refreshKey]);

  const loadRoster = useCallback(async (eventId: number) => {
    setRosterLoading(true);
    setError(null);
    try {
      const res = await authFetch(`/api/events/${eventId}/roster`);
      const data = (await res.json()) as { roster?: EventRosterRow[]; error?: string };
      if (!res.ok) {
        setError(data.error ?? 'Could not load RSVP roster.');
        return;
      }
      const rows = data.roster ?? [];
      setRoster(rows);
      const drafts: Record<number, string> = {};
      for (const r of rows) {
        drafts[r.memberId] = r.volunteerRole;
      }
      setVolunteerDrafts(drafts);
    } catch (err) {
      console.error('Load roster failed:', err);
      setError('Network error while loading event roster.');
    } finally {
      setRosterLoading(false);
    }
  }, []);

  const toggleRoster = (eventId: number) => {
    if (expandedEventId === eventId) {
      setExpandedEventId(null);
      setRoster([]);
      return;
    }
    setEngagementEventId(null);
    setEngagementData(null);
    setExpandedEventId(eventId);
    void loadRoster(eventId);
  };

  const loadEngagement = useCallback(async (eventId: number) => {
    setEngagementLoading(true);
    setError(null);
    try {
      const res = await authFetch(`/api/events/${eventId}/engagement`);
      const data = (await res.json()) as EventEngagementData & { error?: string };
      if (!res.ok) {
        setError(data.error ?? 'Could not load likes and comments.');
        return;
      }
      setEngagementData(data);
    } catch (err) {
      console.error('Load engagement failed:', err);
      setError('Network error while loading event engagement.');
    } finally {
      setEngagementLoading(false);
    }
  }, []);

  const toggleEngagement = (eventId: number) => {
    if (engagementEventId === eventId) {
      setEngagementEventId(null);
      setEngagementData(null);
      return;
    }
    setExpandedEventId(null);
    setRoster([]);
    setEngagementEventId(eventId);
    void loadEngagement(eventId);
  };

  const handleAddDocLink = () => {
    const trimmed = docInput.trim();
    if (!trimmed) return;
    if (!isSafeHttpUrl(trimmed)) {
      setError(
        lang === 'am'
          ? 'እባክዎ ትክክለኛ https:// ሊንክ ያስገቡ።'
          : 'Please enter a valid https:// document link.',
      );
      return;
    }
    if (docLinks.length >= 5) return;
    setDocLinks((prev) => [...prev, trimmed]);
    setDocInput('');
    setError(null);
  };

  const handleCreateEvent = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const startsAtIso = `${eventDate}T${startTimeEat}:00+03:00`;
      const endsAtIso = endTimeEat ? `${eventDate}T${endTimeEat}:00+03:00` : null;
      const resolvedTitle = eventTitle.trim();
      if (resolvedTitle.length < 3) {
        setError(
          lang === 'am'
            ? 'እባክዎ የመርሐ ግብሩን ርዕስ ያስገቡ (ቢያንስ 3 ፊደላት)።'
            : 'Please enter an event title (at least 3 characters).',
        );
        return;
      }
      const res = await authFetch('/api/events', {
        method: 'POST',
        body: JSON.stringify({
          groupId: null,
          titleEn: resolvedTitle,
          titleAm: '',
          location: location.trim(),
          description: description.trim(),
          startsAtIso,
          endsAtIso,
          documentUrls: docLinks,
          publishToTelegram: false,
        }),
      });
      const data = (await res.json()) as {
        event?: { approvalStatus?: string };
        error?: string;
      };
      if (!res.ok) {
        setError(data.error ?? 'Failed to create event.');
        return;
      }
      setShowCreate(false);
      setEventTitle('');
      setLocation('');
      setDescription('');
      setDocLinks([]);
      setNotice(
        lang === 'am'
          ? 'መርሐ ግብሩ ተቀምጧል። በመጋቤ አዕላፍ ማረጋገጫ ከጸደቀ በኋላ ብቻ ወደ Telegram ለአባላት ይላካል።'
          : 'Event saved and queued for Megabe Aelaf confirmation. It will be posted to Telegram only after approval.',
      );
      await loadEvents();
      onPendingApprovalsChanged?.(true);
    } catch (err) {
      console.error('Create event failed:', err);
      setError('Network error while creating event.');
    } finally {
      setSaving(false);
    }
  };

  const handleApprovalDecision = async (
    eventId: number,
    approvalStatus: 'approved' | 'rejected',
  ) => {
    setApprovingEventId(eventId);
    setError(null);
    setNotice(null);
    try {
      const res = await authFetch(`/api/events/${eventId}/approval`, {
        method: 'PATCH',
        body: JSON.stringify({
          approvalStatus,
          publishToTelegram: approvalStatus === 'approved',
        }),
      });
      const data = (await res.json()) as {
        dispatchResult?: {
          botConfigured?: boolean;
          eligibleRecipients?: number;
          recipientsDelivered?: number;
          lastError?: string;
        } | null;
        error?: string;
      };
      if (!res.ok) {
        setError(data.error ?? 'Could not update event approval.');
        return;
      }
      if (approvalStatus === 'approved') {
        const dr = data.dispatchResult;
        const delivered = dr?.recipientsDelivered ?? 0;
        const eligible = dr?.eligibleRecipients ?? 0;
        if (dr?.botConfigured && eligible === 0) {
          setError(
            lang === 'am'
              ? 'መርሐ ግብሩ ጸድቋል፣ ነገር ግን እስካሁን ስልካቸውን ከTelegram ቦት ጋር ያገናኙ አባላት የሉም።'
              : 'Event approved, but 0 members/staff have linked their phone to the Telegram bot yet.',
          );
        } else if (dr?.botConfigured && delivered === 0) {
          setError(
            lang === 'am'
              ? `መርሐ ግብሩ ጸድቋል፣ ነገር ግን ወደ Telegram መላክ አልተቻለም${dr.lastError ? ` (${dr.lastError})` : ''}።`
              : `Event approved, but Telegram delivery failed${dr.lastError ? ` (${dr.lastError})` : ''}.`,
          );
        } else {
          setNotice(
            dr?.botConfigured
              ? lang === 'am'
                ? `መርሐ ግብሩ ጸድቆ በTelegram ለ${delivered} ሰዎች ተልኳል።`
                : `Event approved and sent on Telegram to ${delivered} recipient(s).`
              : lang === 'am'
                ? 'መርሐ ግብሩ ጸድቋል።'
                : 'Event approved and queued for Telegram.',
          );
        }
      } else {
        setNotice(lang === 'am' ? 'መርሐ ግብሩ ውድቅ ተደርጓል።' : 'Event rejected.');
      }
      await loadEvents();
      onPendingApprovalsChanged?.(false);
    } catch (err) {
      console.error('Event approval failed:', err);
      setError('Network error while updating approval.');
    } finally {
      setApprovingEventId(null);
    }
  };

  const handleDeleteEvent = async (eventId: number) => {
    setDeletingEventId(eventId);
    setError(null);
    setNotice(null);
    try {
      const res = await authFetch(`/api/events/${eventId}`, {
        method: 'DELETE',
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setError(data.error ?? (lang === 'am' ? 'መርሐ ግብሩን መሰረዝ አልተቻለም።' : 'Could not delete event.'));
        return;
      }
      setConfirmDeleteEventId(null);
      if (expandedEventId === eventId) {
        setExpandedEventId(null);
        setRoster([]);
      }
      if (engagementEventId === eventId) {
        setEngagementEventId(null);
        setEngagementData(null);
      }
      if (remindingEventId === eventId) {
        setRemindingEventId(null);
      }
      setNotice(lang === 'am' ? 'መርሐ ግብሩ ተሰርዟል።' : 'Event deleted.');
      await loadEvents();
      onPendingApprovalsChanged?.(false);
    } catch (err) {
      console.error('Delete event failed:', err);
      setError('Network error while deleting event.');
    } finally {
      setDeletingEventId(null);
    }
  };

  const handleSaveRsvp = async (
    eventId: number,
    memberId: number,
    rsvpStatus: 'going' | 'maybe' | 'declined',
  ) => {
    setSavingRsvpMemberId(memberId);
    setError(null);
    try {
      const res = await authFetch(`/api/events/${eventId}/rsvp`, {
        method: 'POST',
        body: JSON.stringify({
          memberId,
          rsvpStatus,
          volunteerRole: (volunteerDrafts[memberId] ?? '').trim(),
        }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        setError(data.error ?? 'Could not save RSVP.');
        return;
      }
      await Promise.all([loadRoster(eventId), loadEvents()]);
    } catch (err) {
      console.error('Save RSVP failed:', err);
      setError('Network error while updating RSVP.');
    } finally {
      setSavingRsvpMemberId(null);
    }
  };

  const openReminderForm = (ev: EventRow) => {
    const title = lang === 'am' && ev.titleAm ? ev.titleAm : ev.titleEn;
    const when = `${formatParishDate(new Date(ev.startsAt), calendar, lang, true)} · ${formatEatTime(new Date(ev.startsAt), lang)}`;
    setRemindingEventId(ev.id);
    setReminderText(
      lang === 'am'
        ? `ማስታወሻ እና መመሪያ፦ ${title}\nቀን እና ሰዓት፦ ${when}${ev.location ? `\nቦታ፦ ${ev.location}` : ''}\nእባክዎ መገኘትዎን ያረጋግጡ።`
        : `Update & Instructions: ${title}\nDate & Time: ${when}${ev.location ? `\nLocation: ${ev.location}` : ''}\nPlease confirm your attendance.`,
    );
  };

  const handleQueueEventReminder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!remindingEventId || reminderText.trim().length < 5) return;
    setSendingReminder(true);
    setError(null);
    setNotice(null);
    try {
      const res = await authFetch(`/api/events/${remindingEventId}/remind`, {
        method: 'POST',
        body: JSON.stringify({ bodyText: reminderText.trim() }),
      });
      const data = (await res.json()) as {
        dispatchResult?: {
          botConfigured?: boolean;
          eligibleRecipients?: number;
          recipientsDelivered?: number;
          lastError?: string;
        } | null;
        error?: string;
      };
      if (!res.ok) {
        setError(data.error ?? 'Could not send event update.');
        return;
      }
      setRemindingEventId(null);
      const dr = data.dispatchResult;
      const delivered = dr?.recipientsDelivered ?? 0;
      const eligible = dr?.eligibleRecipients ?? 0;
      if (dr?.botConfigured && eligible === 0) {
        setError(
          lang === 'am'
            ? 'እስካሁን ስልካቸውን ከTelegram ቦት ጋር ያገናኙ አባላት የሉም። አባላትና አገልጋዮች በTelegram ቦቱ ውስጥ "Share My Phone Number" አንድ ጊዜ መጫን አለባቸው።'
            : '0 members/staff have linked their phone to the Telegram bot yet. Ask them to tap "Share My Phone Number" once in the Telegram bot.',
        );
      } else if (dr?.botConfigured && delivered === 0) {
        setError(
          lang === 'am'
            ? `የTelegram መልእክቱን መላክ አልተቻለም${dr.lastError ? ` (${dr.lastError})` : ''}።`
            : `Telegram reminder delivery failed${dr.lastError ? ` (${dr.lastError})` : ''}.`,
        );
      } else {
        setNotice(
          lang === 'am'
            ? `የመርሐ ግብሩ መመሪያና ማስታወሻ በTelegram ለ${delivered} ሰዎች ተልኳል።`
            : `Event instructions & reminder sent on Telegram to ${delivered} recipient(s).`,
        );
      }
      await loadEvents();
    } catch (err) {
      console.error('Queue event reminder failed:', err);
      setError('Network error while sending event update.');
    } finally {
      setSendingReminder(false);
    }
  };

  const pendingCount = eventsList.filter((e) => e.approvalStatus === 'pending').length;

  return (
    <div className="space-y-6">
      <section className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
        <div>
          <h2 className="text-lg font-bold text-slate-900 dark:text-slate-100">
            {lang === 'am' ? 'የማኅበር መርሐ ግብራት' : 'Community Events'}
          </h2>
          <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
            {isOrganizer
              ? lang === 'am'
                ? 'መርሐ ግብርና መመሪያዎችን ለፈቃድ ያቅርቡ፤ ከጸደቀ በኋላ ለአባላት ተጨማሪ መመሪያ መላክና የገቢ ማሰባሰቢያ መክፈት ይችላሉ።'
                : 'Propose community events and member instructions for approval; once approved, send Telegram updates or raise funds for the event.'
              : lang === 'am'
                ? 'መርሐ ግብራትን ይፍጠሩ ወይም በአስተባባሪዎች የቀረቡትን ያጽድቁ፤ የአባላትን ላይክ፣ አስተያየትና የመገኘት ማረጋገጫ ይከታተሉ።'
                : 'Create events or approve Organizer proposals, publish to Telegram, and track RSVPs, likes, and comments.'}
          </p>
        </div>

        {canManageEvents && (
          <button
            type="button"
            onClick={() => {
              setError(null);
              setShowCreate((prev) => !prev);
            }}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-lg bg-[#166534] px-4 text-sm font-semibold text-white hover:bg-[#14532D] cursor-pointer"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            <span>
              {isOrganizer
                ? lang === 'am'
                  ? 'መርሐ ግብር ለፈቃድ አቅርብ'
                  : 'Propose Event'
                : lang === 'am'
                  ? 'አዲስ መርሐ ግብር'
                  : 'Create & Publish Event'}
            </span>
          </button>
        )}
      </section>

      {pendingCount > 0 && canApprove && (
        <div className="flex items-center gap-2.5 rounded-xl border border-amber-200 dark:border-amber-800/60 bg-amber-50 dark:bg-amber-950/40 px-4 py-3 text-sm font-medium text-amber-900 dark:text-amber-200">
          <Clock className="h-4 w-4 shrink-0 text-amber-700 dark:text-amber-300" aria-hidden="true" />
          <span>
            {lang === 'am'
              ? `${pendingCount} በአስተባባሪ የቀረበ መርሐ ግብር የእርስዎን ፈቃድ ይጠብቃል።`
              : `${pendingCount} Organizer event proposal${pendingCount === 1 ? '' : 's'} awaiting your approval.`}
          </span>
        </div>
      )}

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

      {/* Create Event Form */}
      {canManageEvents && showCreate && (
        <form
          onSubmit={handleCreateEvent}
          className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4"
        >
          <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800/80 pb-3">
            <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">
              {isOrganizer
                ? lang === 'am'
                  ? 'መርሐ ግብር ለፈቃድ ያቅርቡ'
                  : 'Propose Community Event (Requires Approval)'
                : lang === 'am'
                  ? 'አዲስ መርሐ ግብር ይፍጠሩ'
                  : 'Create Community Event'}
            </h3>
            <button
              type="button"
              onClick={() => setShowCreate(false)}
              className="rounded-lg p-1.5 text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                {lang === 'am'
                  ? 'የመርሐ ግብር ርዕስ (በአማርኛ ወይም በእንግሊዝኛ) *'
                  : 'Event Title (Amharic or English) *'}
              </label>
              <input
                type="text"
                required
                minLength={3}
                value={eventTitle}
                onChange={(e) => setEventTitle(e.target.value)}
                placeholder={
                  lang === 'am'
                    ? 'ለምሳሌ፦ ወርኃዊ የማኅበር ጉባኤ ወይም Monthly Gathering'
                    : 'e.g. Monthly Mahber Gathering or ወርኃዊ የማኅበር ጉባኤ'
                }
                className="min-h-[44px] w-full rounded-lg border border-slate-200 dark:border-slate-800 px-3 text-sm text-slate-900 dark:text-slate-100"
              />
            </div>

            <div className="sm:col-span-2">
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                {lang === 'am' ? 'ቦታ' : 'Location'}
              </label>
              <input
                type="text"
                value={location}
                onChange={(e) => setLocation(e.target.value)}
                placeholder={lang === 'am' ? 'ለምሳሌ፦ በደብሩ አዳራሽ' : 'e.g. Parish Courtyard / St. Gabriel Hall'}
                className="min-h-[44px] w-full rounded-lg border border-slate-200 dark:border-slate-800 px-3 text-sm text-slate-900 dark:text-slate-100"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                {lang === 'am' ? 'ቀን (የኢትዮጵያ ቀን)' : 'Date (Ethiopian Calendar)'}
              </label>
              <EthiopianDateInput lang={lang} value={eventDate} onChange={setEventDate} />
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  {lang === 'am' ? 'መጀመሪያ ሰዓት' : 'Start Time'}
                </label>
                <EthiopianTimeInput lang={lang} value={startTimeEat} onChange={setStartTimeEat} />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  {lang === 'am' ? 'መጨረሻ ሰዓት' : 'End Time'}
                </label>
                <EthiopianTimeInput lang={lang} value={endTimeEat} onChange={setEndTimeEat} />
              </div>
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              {lang === 'am'
                ? 'መግለጫ / ለአባላት የሚተላለፉ መመሪያዎች'
                : 'Description & Instructions for Members'}
            </label>
            <textarea
              rows={3}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder={
                lang === 'am'
                  ? 'አባላት ማወቅ ያለባቸውን መመሪያዎች፣ ምን ይዘው እንደሚመጡ ወይም አጀንዳውን እዚህ ይጻፉ...'
                  : 'Write what members need to know, instructions to follow, or the agenda...'
              }
              className="w-full rounded-lg border border-slate-200 dark:border-slate-800 p-3 text-sm text-slate-900 dark:text-slate-100"
            />
          </div>

          <div className="space-y-2">
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
              {lang === 'am' ? 'የዝግጅት ሰነዶች (https:// ሊንክ)' : 'Event Documents (https:// links)'}
            </label>
            <div className="flex items-center gap-2">
              <input
                type="url"
                value={docInput}
                onChange={(e) => setDocInput(e.target.value)}
                placeholder="https://drive.google.com/..."
                className="min-h-[42px] flex-1 rounded-lg border border-slate-200 dark:border-slate-800 px-3 text-xs text-slate-900 dark:text-slate-100"
              />
              <button
                type="button"
                onClick={handleAddDocLink}
                className="min-h-[42px] rounded-lg border border-slate-200 dark:border-slate-800 px-3.5 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/70 cursor-pointer"
              >
                {lang === 'am' ? 'ይጨምሩ' : 'Add'}
              </button>
            </div>
            {docLinks.length > 0 && (
              <div className="flex flex-wrap gap-2">
                {docLinks.map((u, idx) => (
                  <span
                    key={idx}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60 px-2.5 py-1 text-xs text-slate-700 dark:text-slate-300"
                  >
                    <span className="max-w-[180px] truncate">{u}</span>
                    <button
                      type="button"
                      onClick={() => setDocLinks((prev) => prev.filter((_, i) => i !== idx))}
                      className="text-slate-400 dark:text-slate-500 hover:text-red-700 cursor-pointer"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </span>
                ))}
              </div>
            )}
          </div>

          <div className="flex flex-col gap-3 border-t border-slate-100 dark:border-slate-800/80 pt-4 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-xs text-amber-800 dark:text-amber-300 font-medium">
              {lang === 'am'
                ? 'መርሐ ግብሩ በመጋቤ አዕላፍ ማረጋገጫ ሲጸድቅ ብቻ ወዲያውኑ በTelegram ለሁሉም አባላት ይታተማል።'
                : 'Once confirmed and approved by Megabe Aelaf, this event will be published to members on Telegram.'}
            </p>

            <div className="flex justify-end gap-2.5 shrink-0">
              <button
                type="button"
                onClick={() => setShowCreate(false)}
                className="min-h-[44px] rounded-lg border border-slate-200 dark:border-slate-800 px-4 text-sm font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/70 cursor-pointer"
              >
                {lang === 'am' ? 'ይሰርዙ' : 'Cancel'}
              </button>
              <button
                type="submit"
                disabled={saving}
                className="min-h-[44px] rounded-lg bg-[#166534] px-5 text-sm font-semibold text-white hover:bg-[#14532D] disabled:opacity-50 cursor-pointer"
              >
                {saving
                  ? lang === 'am'
                    ? 'በማስቀመጥ ላይ...'
                    : 'Submitting...'
                  : lang === 'am'
                    ? 'ለማረጋገጫ አስገባ'
                    : 'Submit for Confirmation'}
              </button>
            </div>
          </div>
        </form>
      )}

      {/* Events List */}
      {loading ? (
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-8 space-y-3">
          <div className="h-5 w-48 rounded bg-slate-200 dark:bg-slate-700 animate-pulse" />
          <div className="h-16 w-full rounded bg-slate-100 dark:bg-slate-800 animate-pulse" />
        </div>
      ) : eventsList.length === 0 ? (
        <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-8 text-center space-y-2">
          <CalendarDays className="mx-auto h-7 w-7 text-slate-400 dark:text-slate-500" aria-hidden="true" />
          <p className="text-sm text-slate-600 dark:text-slate-400">
            {lang === 'am' ? 'እስካሁን የተመዘገበ መርሐ ግብር የለም።' : 'No community events scheduled yet.'}
          </p>
        </section>
      ) : (
        <div className="space-y-4">
          {eventsList.map((ev) => {
            const title = lang === 'am' && ev.titleAm ? ev.titleAm : ev.titleEn;
            const starts = new Date(ev.startsAt);
            const docs = parseUrlListJson(ev.documentUrlsJson);
            const isExpanded = expandedEventId === ev.id;
            const isApproved = ev.approvalStatus === 'approved';
            const isPending = ev.approvalStatus === 'pending';
            const isRejected = ev.approvalStatus === 'rejected';
            const isApprovingThis = approvingEventId === ev.id;

            const statusLabel = isApproved
              ? lang === 'am'
                ? 'የጸደቀ'
                : 'Approved'
              : isPending
                ? lang === 'am'
                  ? 'ፈቃድ ይጠብቃል'
                  : 'Pending Approval'
                : lang === 'am'
                  ? 'ውድቅ ተደርጓል'
                  : 'Rejected';

            const statusClass = isApproved
              ? 'text-[#166534] dark:text-emerald-400'
              : isPending
                ? 'text-amber-700 dark:text-amber-300'
                : 'text-red-700 dark:text-red-300';

            return (
              <article
                key={ev.id}
                className={`rounded-2xl border bg-white dark:bg-slate-900 overflow-hidden ${
                  isPending ? 'border-amber-300 dark:border-amber-700/70' : 'border-slate-200 dark:border-slate-800'
                }`}
              >
                <div className="p-6 space-y-4">
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600 dark:text-slate-400 font-mono tabular-nums">
                        <span className="font-semibold text-[#166534] dark:text-emerald-400">
                          {formatParishDate(starts, calendar, lang, true)}
                        </span>
                        <span>·</span>
                        <span>{formatEatTime(starts, lang)}</span>
                        <span>·</span>
                        <span className={`font-sans font-semibold ${statusClass}`}>
                          {statusLabel}
                        </span>
                        {ev.creatorName && (
                          <>
                            <span>·</span>
                            <span className="font-sans text-slate-500 dark:text-slate-400">
                              {lang === 'am' ? 'ያቀረበው፦' : 'By:'} {ev.creatorName}
                            </span>
                          </>
                        )}
                      </div>
                      <h3 className="text-lg font-bold text-slate-900 dark:text-slate-100">{title}</h3>
                      {ev.location && (
                        <div className="inline-flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-400">
                          <MapPin className="h-3.5 w-3.5 text-slate-400 dark:text-slate-500" aria-hidden="true" />
                          <span>{ev.location}</span>
                        </div>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      {isPending && canApprove && (
                        <>
                          <button
                            type="button"
                            disabled={isApprovingThis}
                            onClick={() => void handleApprovalDecision(ev.id, 'approved')}
                            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-[#166534] px-3.5 text-xs font-semibold text-white hover:bg-[#14532D] disabled:opacity-50 cursor-pointer"
                          >
                            <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                            <span>
                              {lang === 'am' ? 'አጽድቅና ወደ Telegram አትም' : 'Approve & Publish'}
                            </span>
                          </button>
                          <button
                            type="button"
                            disabled={isApprovingThis}
                            onClick={() => void handleApprovalDecision(ev.id, 'rejected')}
                            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-red-200 dark:border-red-800/60 px-3 text-xs font-semibold text-red-700 dark:text-red-300 hover:bg-red-50 disabled:opacity-50 cursor-pointer"
                          >
                            <XCircle className="h-4 w-4" aria-hidden="true" />
                            <span>{lang === 'am' ? 'ውድቅ አድርግ' : 'Reject'}</span>
                          </button>
                        </>
                      )}

                      {isApproved && canManageEvents && (
                        <>
                          <button
                            type="button"
                            onClick={() => openReminderForm(ev)}
                            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-800 px-3 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/70 cursor-pointer"
                          >
                            <Bell className="h-3.5 w-3.5 text-amber-700 dark:text-amber-300" aria-hidden="true" />
                            <span>
                              {lang === 'am' ? 'መመሪያ / ማስታወሻ ላክ' : 'Send Instructions'}
                            </span>
                          </button>

                          {onRaiseFundsForEvent && (
                            <button
                              type="button"
                              onClick={() => onRaiseFundsForEvent(ev.id)}
                              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-emerald-200 dark:border-emerald-800/60 bg-emerald-50/70 dark:bg-emerald-950/50 px-3 text-xs font-semibold text-[#166534] dark:text-emerald-400 hover:bg-emerald-100 cursor-pointer"
                            >
                              <HeartHandshake className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>
                                {lang === 'am' ? 'ለዝግጅቱ ገቢ አሰባስብ' : 'Raise Funds'}
                                {ev.linkedCampaignCount && ev.linkedCampaignCount > 0
                                  ? ` (${ev.linkedCampaignCount})`
                                  : ''}
                              </span>
                            </button>
                          )}
                        </>
                      )}

                      {isApproved && (
                        <>
                          <button
                            type="button"
                            onClick={() => toggleEngagement(ev.id)}
                            className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border px-3 text-xs font-semibold transition-colors cursor-pointer ${
                              engagementEventId === ev.id
                                ? 'border-[#166534] bg-emerald-50 dark:bg-emerald-950/50 text-[#166534] dark:text-emerald-400'
                                : 'border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/70'
                            }`}
                          >
                            <MessageCircle className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>
                              {lang === 'am'
                                ? `ላይክ (${ev.likeCount}) · አስተያየት (${ev.commentCount})`
                                : `Likes (${ev.likeCount}) · Comments (${ev.commentCount})`}
                            </span>
                          </button>

                          <button
                            type="button"
                            onClick={() => toggleRoster(ev.id)}
                            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-[#166534] px-3.5 text-xs font-semibold text-white hover:bg-[#14532D] cursor-pointer"
                          >
                            <Users className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>
                              {lang === 'am' ? 'RSVPs እና በጎ ፈቃደኞች' : 'RSVPs & Volunteers'}
                            </span>
                            {isExpanded ? (
                              <ChevronUp className="h-3.5 w-3.5" />
                            ) : (
                              <ChevronDown className="h-3.5 w-3.5" />
                            )}
                          </button>
                        </>
                      )}

                      {isAdmin &&
                        (confirmDeleteEventId === ev.id ? (
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={deletingEventId === ev.id}
                              onClick={() => void handleDeleteEvent(ev.id)}
                              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-red-600 px-3 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-50 cursor-pointer whitespace-nowrap"
                            >
                              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>
                                {deletingEventId === ev.id
                                  ? '...'
                                  : lang === 'am'
                                    ? 'ሰርዝ (አረጋግጥ)'
                                    : 'Confirm Delete'}
                              </span>
                            </button>
                            <button
                              type="button"
                              disabled={deletingEventId === ev.id}
                              onClick={() => setConfirmDeleteEventId(null)}
                              className="min-h-[40px] rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-2.5 text-xs font-semibold text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800/70 cursor-pointer whitespace-nowrap"
                            >
                              {lang === 'am' ? 'ይቅር' : 'Cancel'}
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            disabled={deletingEventId === ev.id}
                            onClick={() => setConfirmDeleteEventId(ev.id)}
                            aria-label={`${lang === 'am' ? 'መርሐ ግብሩን ሰርዝ' : 'Delete event'} ${title}`}
                            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-red-200 dark:border-red-800/60 bg-white dark:bg-slate-900 px-3 text-xs font-semibold text-red-700 dark:text-red-300 hover:bg-red-50 disabled:opacity-50 cursor-pointer whitespace-nowrap"
                          >
                            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>{lang === 'am' ? 'ሰርዝ' : 'Delete'}</span>
                          </button>
                        ))}
                    </div>
                  </div>

                  {ev.description && (
                    <p className="text-sm leading-relaxed text-slate-700 dark:text-slate-300 whitespace-pre-wrap">
                      {ev.description}
                    </p>
                  )}

                  {isPending && (
                    <div className="rounded-xl border border-amber-200 dark:border-amber-800/60 bg-amber-50/70 dark:bg-amber-950/40 px-3.5 py-2.5 text-xs text-amber-900 dark:text-amber-200">
                      {canApprove
                        ? lang === 'am'
                          ? 'ይህ መርሐ ግብር ገና ለአባላት አልተላከም። ሲያጸድቁት ወዲያውኑ በTelegram ለሁሉም አባላት ይታተማል።'
                          : 'Not yet visible to members. Approving will immediately publish this event to all community members on Telegram.'
                        : lang === 'am'
                          ? 'የአስተዳዳሪ ወይም የመጋቤ አዕላፍ ፈቃድ በመጠባበቅ ላይ ነው። ከጸደቀ በኋላ ለአባላት ይታተማል።'
                          : 'Waiting for Admin or Megabe Aelaf approval before publishing to members on Telegram.'}
                    </div>
                  )}

                  {isRejected && (
                    <div className="rounded-xl border border-red-200 dark:border-red-800/60 bg-red-50/70 px-3.5 py-2.5 text-xs text-red-800 dark:text-red-300">
                      {lang === 'am'
                        ? 'ይህ መርሐ ግብር አልጸደቀም፤ ለአባላት አልተላከም።'
                        : 'This event proposal was rejected and was not published to members.'}
                    </div>
                  )}

                  {/* RSVP & Social Summary Line (only for approved events) */}
                  {isApproved && (
                    <div className="flex flex-wrap items-center gap-3 text-xs font-mono tabular-nums text-slate-700 dark:text-slate-300">
                      <span className="font-semibold text-[#166534] dark:text-emerald-400">
                        {ev.rsvpCounts.going} {lang === 'am' ? 'ይገኛሉ' : 'Going'}
                      </span>
                      <span className="text-slate-300">·</span>
                      <span className="text-amber-700 dark:text-amber-300">
                        {ev.rsvpCounts.maybe} {lang === 'am' ? 'ምናልባት' : 'Maybe'}
                      </span>
                      <span className="text-slate-300">·</span>
                      <span className="text-slate-500 dark:text-slate-400">
                        {ev.rsvpCounts.declined} {lang === 'am' ? 'አይገኙም' : 'Declined'}
                      </span>
                      <span className="text-slate-300">·</span>
                      <span className="font-semibold text-slate-900 dark:text-slate-100">
                        {ev.rsvpCounts.volunteers} {lang === 'am' ? 'በጎ ፈቃደኞች' : 'Volunteers'}
                      </span>
                      <span className="text-slate-300">·</span>
                      <span className="inline-flex items-center gap-1 text-rose-700 dark:text-rose-300 font-semibold">
                        <Heart className="h-3.5 w-3.5" aria-hidden="true" />
                        {ev.likeCount}
                      </span>
                      <span className="inline-flex items-center gap-1 text-slate-700 dark:text-slate-300 font-semibold">
                        <MessageCircle className="h-3.5 w-3.5" aria-hidden="true" />
                        {ev.commentCount}
                      </span>
                      {ev.reminderSentAt && (
                        <>
                          <span className="text-slate-300">·</span>
                          <span className="font-sans text-slate-500 dark:text-slate-400">
                            {lang === 'am' ? 'በTelegram ታትሟል' : 'Published on Telegram'}
                          </span>
                        </>
                      )}
                    </div>
                  )}

                  {/* Documents */}
                  {docs.length > 0 && (
                    <div className="flex flex-wrap items-center gap-2">
                      {docs.map((url, idx) =>
                        isSafeHttpUrl(url) ? (
                          <a
                            key={idx}
                            href={url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-800 px-3 text-xs font-semibold text-[#166534] dark:text-emerald-400 hover:bg-slate-50 dark:hover:bg-slate-800/70"
                          >
                            <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>
                              {lang === 'am' ? `ሰነድ #${idx + 1}` : `Document #${idx + 1}`}
                            </span>
                          </a>
                        ) : null,
                      )}
                    </div>
                  )}

                  {/* Inline Event Reminder / Instructions Form */}
                  {remindingEventId === ev.id && isApproved && (
                    <form
                      onSubmit={handleQueueEventReminder}
                      className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60 p-4 space-y-3"
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-bold text-slate-800 dark:text-slate-200">
                          {lang === 'am'
                            ? 'ለአባላት የሚላክ የTelegram መመሪያ / ማስታወሻ'
                            : 'Send Event Instructions / Update to Members on Telegram'}
                        </span>
                        <button
                          type="button"
                          onClick={() => setRemindingEventId(null)}
                          className="text-slate-500 dark:text-slate-400 hover:text-slate-800 cursor-pointer"
                        >
                          <X className="h-4 w-4" />
                        </button>
                      </div>
                      <textarea
                        rows={3}
                        required
                        value={reminderText}
                        onChange={(e) => setReminderText(e.target.value)}
                        className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-2.5 text-xs text-slate-900 dark:text-slate-100"
                      />
                      <div className="flex justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setRemindingEventId(null)}
                          className="min-h-[38px] rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3 text-xs font-semibold text-slate-700 dark:text-slate-300 cursor-pointer"
                        >
                          {lang === 'am' ? 'ይሰርዙ' : 'Cancel'}
                        </button>
                        <button
                          type="submit"
                          disabled={sendingReminder}
                          className="min-h-[38px] rounded-lg bg-[#166534] px-4 text-xs font-semibold text-white hover:bg-[#14532D] cursor-pointer"
                        >
                          {sendingReminder
                            ? lang === 'am'
                              ? 'በመላክ ላይ...'
                              : 'Sending...'
                            : lang === 'am'
                              ? 'በTelegram ይላኩ'
                              : 'Send to Members'}
                        </button>
                      </div>
                    </form>
                  )}
                </div>

                {/* Expandable Telegram Likes & Comments Drawer */}
                {engagementEventId === ev.id && isApproved && (
                  <div className="border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/60 p-5 space-y-4">
                    <div className="flex items-center justify-between">
                      <div className="text-xs font-bold text-slate-800 dark:text-slate-200">
                        {lang === 'am'
                          ? 'የምእመናን የTelegram ላይክ እና አስተያየቶች'
                          : 'Member Likes & Comments from Telegram'}
                      </div>
                      <button
                        type="button"
                        onClick={() => void loadEngagement(ev.id)}
                        className="text-xs font-semibold text-[#166534] dark:text-emerald-400 hover:underline cursor-pointer"
                      >
                        {lang === 'am' ? 'አድስ' : 'Refresh'}
                      </button>
                    </div>

                    {engagementLoading || !engagementData ? (
                      <div className="h-12 w-full rounded bg-slate-200/70 dark:bg-slate-800 animate-pulse" />
                    ) : (
                      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
                        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 lg:col-span-4 space-y-2">
                          <div className="flex items-center gap-1.5 text-xs font-bold text-rose-700 dark:text-rose-300">
                            <Heart className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>
                              {lang === 'am'
                                ? `ላይክ ያደረጉ (${engagementData.likeCount})`
                                : `Likes (${engagementData.likeCount})`}
                            </span>
                          </div>
                          {engagementData.likes.length === 0 ? (
                            <p className="text-xs text-slate-500 dark:text-slate-400">
                              {lang === 'am' ? 'እስካሁን ላይክ የለም።' : 'No likes yet.'}
                            </p>
                          ) : (
                            <ul className="space-y-1.5 text-xs text-slate-700 dark:text-slate-300">
                              {engagementData.likes.map((lk) => (
                                <li key={lk.memberId} className="truncate font-medium">
                                  {lang === 'am' && lk.memberNameAm
                                    ? lk.memberNameAm
                                    : lk.memberName}
                                </li>
                              ))}
                            </ul>
                          )}
                        </div>

                        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 lg:col-span-8 space-y-3">
                          <div className="flex items-center gap-1.5 text-xs font-bold text-slate-800 dark:text-slate-200">
                            <MessageCircle
                              className="h-3.5 w-3.5 text-[#166534] dark:text-emerald-400"
                              aria-hidden="true"
                            />
                            <span>
                              {lang === 'am'
                                ? `አስተያየቶች (${engagementData.comments.length})`
                                : `Comments (${engagementData.comments.length})`}
                            </span>
                          </div>
                          {engagementData.comments.length === 0 ? (
                            <p className="text-xs text-slate-500 dark:text-slate-400">
                              {lang === 'am'
                                ? 'እስካሁን አስተያየት አልተጻፈም። አባላት በTelegram ቦቱ ላይ አስተያየት መጻፍ ይችላሉ።'
                                : 'No member comments yet. Members can comment directly from the Telegram event post.'}
                            </p>
                          ) : (
                            <ul className="divide-y divide-slate-100 dark:divide-slate-800">
                              {engagementData.comments.map((cm) => {
                                const dt = new Date(cm.createdAt);
                                return (
                                  <li key={cm.id} className="py-2.5 first:pt-0 last:pb-0 space-y-1">
                                    <div className="flex items-center justify-between gap-2 text-xs">
                                      <span className="font-semibold text-slate-900 dark:text-slate-100">
                                        {lang === 'am' && cm.memberNameAm
                                          ? cm.memberNameAm
                                          : cm.memberName}
                                      </span>
                                      <span className="font-mono text-[11px] text-slate-400 dark:text-slate-500 tabular-nums">
                                        {formatParishDate(dt, calendar, lang)} ·{' '}
                                        {formatEatTime(dt, lang)}
                                      </span>
                                    </div>
                                    <p className="text-xs leading-relaxed text-slate-700 dark:text-slate-300 whitespace-pre-wrap">
                                      {cm.body}
                                    </p>
                                  </li>
                                );
                              })}
                            </ul>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {/* Expandable RSVP & Volunteer Roster */}
                {isExpanded && isApproved && (
                  <div className="border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/60 p-5 space-y-3">
                    <div className="text-xs font-bold text-slate-800 dark:text-slate-200">
                      {lang === 'am'
                        ? 'የአባላት የመገኘት ማረጋገጫና የበጎ ፈቃደኞች ምደባ'
                        : 'Community Members — RSVP & Volunteer Assignments'}
                    </div>

                    {rosterLoading ? (
                      <div className="h-12 w-full rounded bg-slate-200/70 dark:bg-slate-800 animate-pulse" />
                    ) : roster.length === 0 ? (
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        {lang === 'am'
                          ? 'እስካሁን የተመዘገቡ አባላት አልተገኙም።'
                          : 'No active community members found yet.'}
                      </p>
                    ) : (
                      <ul className="divide-y divide-slate-200/70 dark:divide-slate-800 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
                        {roster.map((row) => {
                          const name =
                            lang === 'am' && row.fullNameAm ? row.fullNameAm : row.fullName;
                          const isBusy = savingRsvpMemberId === row.memberId;
                          return (
                            <li
                              key={row.memberId}
                              className="flex flex-col gap-2.5 p-3.5 lg:flex-row lg:items-center lg:justify-between"
                            >
                              <div className="min-w-0">
                                <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">{name}</div>
                                <div className="text-xs font-mono text-slate-500 dark:text-slate-400">{row.phone}</div>
                              </div>

                              <div className="flex flex-wrap items-center gap-2">
                                <input
                                  type="text"
                                  value={volunteerDrafts[row.memberId] ?? ''}
                                  onChange={(e) =>
                                    setVolunteerDrafts((prev) => ({
                                      ...prev,
                                      [row.memberId]: e.target.value,
                                    }))
                                  }
                                  placeholder={
                                    lang === 'am'
                                      ? 'የበጎ ፈቃድ ሚና (ለምሳሌ፦ መስተንግዶ)'
                                      : 'Volunteer role (e.g. Hospitality)'
                                  }
                                  className="min-h-[38px] w-48 rounded-lg border border-slate-200 dark:border-slate-800 px-2.5 text-xs text-slate-900 dark:text-slate-100"
                                />

                                <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-800 p-0.5 text-xs">
                                  {(
                                    [
                                      { key: 'going', label: lang === 'am' ? 'ይገኛሉ' : 'Going' },
                                      { key: 'maybe', label: lang === 'am' ? 'ምናልባት' : 'Maybe' },
                                      { key: 'declined', label: lang === 'am' ? 'አይገኙም' : 'No' },
                                    ] as const
                                  ).map((opt) => (
                                    <button
                                      key={opt.key}
                                      type="button"
                                      disabled={isBusy}
                                      onClick={() =>
                                        void handleSaveRsvp(ev.id, row.memberId, opt.key)
                                      }
                                      className={`min-h-[34px] rounded-md px-2.5 font-semibold transition-colors cursor-pointer ${
                                        row.rsvpStatus === opt.key
                                          ? opt.key === 'going'
                                            ? 'bg-[#166534] text-white'
                                            : opt.key === 'maybe'
                                              ? 'bg-amber-600 text-white'
                                              : 'bg-slate-700 text-white'
                                          : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
                                      }`}
                                    >
                                      {opt.label}
                                    </button>
                                  ))}
                                </div>
                              </div>
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
};
