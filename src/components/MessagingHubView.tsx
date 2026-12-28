import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CalendarClock,
  CheckCircle2,
  Globe,
  Lock,
  MessageSquare,
  RefreshCw,
  Search,
  Send,
  Trash2,
  X,
} from 'lucide-react';
import {
  formatEatTime,
  formatParishDate,
  type AppLanguage,
  type CalendarType,
} from '../lib/ethiopian-calendar.ts';
import { authFetch } from '../lib/firebase.ts';
import { matchesSmartSearch } from '../lib/smart-search.ts';
import { EthiopianDateInput, EthiopianTimeInput } from './EthiopianDateTimeInputs.tsx';
import type {
  AppUser,
  CommunityPublicMessageRow,
  EventRow,
  FundraisingCampaignRow,
  MessageDirectoryPersonRow,
  MessagingRecipientRow,
  ScheduledMessageRow,
  TelegramBotStatusInfo,
} from '../types/app.ts';

interface MessagingHubViewProps {
  user: AppUser;
  lang: AppLanguage;
  calendar: CalendarType;
}

interface MessagingWorkspaceResponse {
  botStatus: TelegramBotStatusInfo;
  linkedMembersCount: number;
  totalMembersCount: number;
  messages: ScheduledMessageRow[];
  recipients: MessagingRecipientRow[];
  directory?: MessageDirectoryPersonRow[];
  publicMessages?: CommunityPublicMessageRow[];
  campaigns: FundraisingCampaignRow[];
  events: EventRow[];
  error?: string;
}

type RecipientCategoryFilter = 'all' | 'member' | 'organizer' | 'priest';

function formatRoleLabel(role: string, lang: AppLanguage): string {
  if (role === 'priest') return lang === 'am' ? 'መጋቤ አዕላፍ' : 'Priest';
  if (role === 'group_leader') return lang === 'am' ? 'አስተባባሪ' : 'Organizer';
  if (role === 'admin') return lang === 'am' ? 'አስተዳዳሪ' : 'Admin';
  return lang === 'am' ? 'አባል' : 'Member';
}

export const MessagingHubView: React.FC<MessagingHubViewProps> = ({
  user,
  lang,
  calendar,
}) => {
  const canCompose =
    user.role === 'admin' || user.role === 'priest' || user.role === 'group_leader';

  const [workspace, setWorkspace] = useState<MessagingWorkspaceResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Compose state
  const [messageType, setMessageType] = useState<'announcement' | 'private' | 'campaign' | 'event'>(
    'announcement',
  );
  const [recipientCategory, setRecipientCategory] = useState<RecipientCategoryFilter>('all');
  const [recipientSearch, setRecipientSearch] = useState('');
  const [targetPersonKey, setTargetPersonKey] = useState<string>('');
  const [campaignIdStr, setCampaignIdStr] = useState<string>('');
  const [eventIdStr, setEventIdStr] = useState<string>('');
  const [bodyText, setBodyText] = useState('');
  const [sendNow, setSendNow] = useState(true);
  const [scheduleDate, setScheduleDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [scheduleTimeEat, setScheduleTimeEat] = useState('08:00');
  const [sending, setSending] = useState(false);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const wsRes = await authFetch('/api/messaging/workspace');
      const wsData = (await wsRes.json()) as MessagingWorkspaceResponse;
      if (!wsRes.ok) {
        setError(wsData.error ?? 'Failed to load messaging workspace.');
        return;
      }
      setWorkspace(wsData);
    } catch (err) {
      console.error('Failed to load messaging hub:', err);
      setError('Network error while loading messaging hub.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const directory = workspace?.directory ?? [];

  const filteredDirectory = useMemo(() => {
    return directory.filter((person) => {
      if (recipientCategory !== 'all' && person.category !== recipientCategory) {
        return false;
      }
      if (!recipientSearch.trim()) return true;
      return matchesSmartSearch(recipientSearch, {
        texts: [person.name, person.nameAm, person.telegramUsername],
        phones: [person.phone],
        keywords: [person.role, formatRoleLabel(person.role, lang)],
      });
    });
  }, [directory, recipientCategory, recipientSearch, lang]);

  const handleComposeSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSending(true);
    setError(null);
    setNotice(null);
    try {
      let targetMemberId: number | null = null;
      let targetUserId: number | null = null;
      if (messageType === 'private') {
        const [kind, idStr] = targetPersonKey.split(':');
        const parsedId = Number(idStr);
        if (kind === 'member' && Number.isInteger(parsedId) && parsedId > 0) {
          targetMemberId = parsedId;
        } else if (kind === 'user' && Number.isInteger(parsedId) && parsedId > 0) {
          targetUserId = parsedId;
        } else {
          setError(
            lang === 'am'
              ? 'እባክዎ ተቀባይ (አባል፣ አስተባባሪ ወይም መጋቤ አዕላፍ) ይምረጡ።'
              : 'Please select a recipient (member, organizer, or priest).',
          );
          setSending(false);
          return;
        }
      }

      const scheduledForIso = !sendNow ? `${scheduleDate}T${scheduleTimeEat}:00+03:00` : undefined;
      const res = await authFetch('/api/messaging/messages', {
        method: 'POST',
        body: JSON.stringify({
          messageType,
          groupId: null,
          targetMemberId,
          targetUserId,
          campaignId: messageType === 'campaign' && campaignIdStr ? Number(campaignIdStr) : null,
          eventId: messageType === 'event' && eventIdStr ? Number(eventIdStr) : null,
          bodyText: bodyText.trim(),
          sendNow,
          scheduledForIso,
        }),
      });
      const data = (await res.json()) as {
        dispatchResult?: { botConfigured: boolean; recipientsDelivered: number } | null;
        error?: string;
      };
      if (!res.ok) {
        setError(data.error ?? 'Could not send or schedule message.');
        return;
      }

      setBodyText('');
      if (sendNow) {
        if (messageType === 'private') {
          const delivered = data.dispatchResult?.recipientsDelivered ?? 0;
          setNotice(
            delivered > 0
              ? lang === 'am'
                ? 'የግል መልእክቱ በቀጥታ ተልኳል።'
                : 'Private message sent.'
              : lang === 'am'
                ? 'የግል መልእክቱ ተቀምጧል (ተቀባዩ Telegram ሲያገናኙ ወይም መተግበሪያውን ሲከፍቱ ያዩታል)።'
                : 'Private message saved to inbox (recipient has not linked Telegram yet).',
          );
        } else {
          setNotice(
            lang === 'am'
              ? `መልእክቱ ለሁሉም ተጋርቷል (${data.dispatchResult?.recipientsDelivered ?? 0} የTelegram ተቀባዮች)።`
              : `Public message posted and delivered to ${data.dispatchResult?.recipientsDelivered ?? 0} Telegram recipient(s).`,
          );
        }
      } else {
        setNotice(
          lang === 'am' ? 'መልእክቱ ለተመረጠው ሰዓት ታቅዷል።' : 'Message scheduled.',
        );
      }
      await loadAll();
    } catch (err) {
      console.error('Send message failed:', err);
      setError('Network error while saving message.');
    } finally {
      setSending(false);
    }
  };

  const handleCancelMessage = async (messageId: number) => {
    setError(null);
    setNotice(null);
    try {
      const res = await authFetch(`/api/messaging/messages/${messageId}`, { method: 'DELETE' });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        setError(data.error ?? 'Could not cancel message.');
        return;
      }
      setNotice(lang === 'am' ? 'የታቀደው መልእክት ተሰርዟል።' : 'Scheduled message cancelled.');
      await loadAll();
    } catch (err) {
      console.error('Cancel message failed:', err);
      setError('Network error while cancelling message.');
    }
  };

  const publicMessages = workspace?.publicMessages ?? [];

  return (
    <div className="space-y-6">
      {error && (
        <div role="alert" className="rounded-xl border border-red-200 dark:border-red-800/60 bg-red-50 dark:bg-red-950/40 px-4 py-3 text-sm text-red-800 dark:text-red-300">
          {error}
        </div>
      )}
      {notice && (
        <div role="status" className="rounded-xl border border-emerald-200 dark:border-emerald-800/60 bg-emerald-50 dark:bg-emerald-950/50 px-4 py-3 text-sm font-medium text-[#166534] dark:text-emerald-400">
          {notice}
        </div>
      )}

      {/* Compose Message (All Staff: Admin, Priest & Organizers) */}
      {canCompose && (
        <form
          onSubmit={handleComposeSubmit}
          className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4"
        >
          <div className="flex items-center gap-2 border-b border-slate-100 dark:border-slate-800/80 pb-3">
            <MessageSquare className="h-4 w-4 text-[#166534] dark:text-emerald-400" aria-hidden="true" />
            <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">
              {lang === 'am' ? 'መልእክት ይላኩ' : 'Send Message'}
            </h3>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                {lang === 'am' ? 'የመልእክት ዓይነት' : 'Message Type'}
              </label>
              <select
                value={messageType}
                onChange={(e) =>
                  setMessageType(
                    e.target.value as 'announcement' | 'private' | 'campaign' | 'event',
                  )
                }
                className="min-h-[42px] w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3 text-sm text-slate-900 dark:text-slate-100"
              >
                <option value="announcement">
                  {lang === 'am'
                    ? 'የጋራ መልእክት (ለሁሉም የሚታይ)'
                    : 'Public Message (For Everyone to See)'}
                </option>
                <option value="private">
                  {lang === 'am'
                    ? 'የግል መልእክት (ለተመረጠ አባል፣ አስተባባሪ ወይም መጋቤ አዕላፍ)'
                    : 'Private Message (Selected Member, Organizer, or Priest)'}
                </option>
                <option value="campaign">
                  {lang === 'am' ? 'የገቢ ማሰባሰቢያ' : 'Fundraising'}
                </option>
                <option value="event">
                  {lang === 'am' ? 'መርሐ ግብር' : 'Event'}
                </option>
              </select>
            </div>

            {messageType === 'announcement' && (
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  {lang === 'am' ? 'ተቀባይ' : 'Audience'}
                </label>
                <div className="flex min-h-[42px] items-center gap-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60 px-3 text-sm font-medium text-slate-700 dark:text-slate-300">
                  <Globe className="h-4 w-4 text-[#166534] dark:text-emerald-400 shrink-0" aria-hidden="true" />
                  <span>
                    {lang === 'am'
                      ? 'ሁሉም አባላት፣ አስተባባሪዎች እና መጋቤ አዕላፍ'
                      : 'Everyone (All Members, Organizers & Priests)'}
                  </span>
                </div>
              </div>
            )}

            {messageType === 'campaign' && (
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  {lang === 'am' ? 'የጸደቀ ዘመቻ' : 'Approved Campaign'}
                </label>
                <select
                  required
                  value={campaignIdStr}
                  onChange={(e) => setCampaignIdStr(e.target.value)}
                  className="min-h-[42px] w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3 text-sm text-slate-900 dark:text-slate-100"
                >
                  <option value="">{lang === 'am' ? 'ዘመቻ ይምረጡ' : 'Choose campaign'}</option>
                  {(workspace?.campaigns ?? [])
                    .filter((c) => c.approvalStatus === 'approved')
                    .map((c) => (
                      <option key={c.id} value={c.id}>
                        {lang === 'am' && c.titleAm ? c.titleAm : c.titleEn}
                      </option>
                    ))}
                </select>
              </div>
            )}

            {messageType === 'event' && (
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  {lang === 'am' ? 'የጸደቀ መርሐ ግብር' : 'Approved Event'}
                </label>
                <select
                  required
                  value={eventIdStr}
                  onChange={(e) => setEventIdStr(e.target.value)}
                  className="min-h-[42px] w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3 text-sm text-slate-900 dark:text-slate-100"
                >
                  <option value="">{lang === 'am' ? 'መርሐ ግብር ይምረጡ' : 'Choose event'}</option>
                  {(workspace?.events ?? [])
                    .filter((ev) => ev.approvalStatus === 'approved')
                    .map((ev) => (
                      <option key={ev.id} value={ev.id}>
                        {lang === 'am' && ev.titleAm ? ev.titleAm : ev.titleEn}
                      </option>
                    ))}
                </select>
              </div>
            )}
          </div>

          {messageType === 'private' && (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/60 p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-800 dark:text-slate-200">
                  <Lock className="h-3.5 w-3.5 text-[#166534] dark:text-emerald-400" aria-hidden="true" />
                  <span>
                    {lang === 'am'
                      ? 'ተቀባይ ይምረጡ (አባል፣ አስተባባሪ ወይም መጋቤ አዕላፍ)'
                      : 'Select Recipient (Member, Organizer, or Priest)'}
                  </span>
                </div>
                <div className="inline-flex rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-0.5 text-xs">
                  {(
                    [
                      ['all', lang === 'am' ? 'ሁሉም' : 'All'],
                      ['member', lang === 'am' ? 'አባላት' : 'Members'],
                      ['organizer', lang === 'am' ? 'አስተባባሪዎች' : 'Organizers'],
                      ['priest', lang === 'am' ? 'መጋቤ አዕላፍ' : 'Priests'],
                    ] as const
                  ).map(([val, label]) => (
                    <button
                      key={val}
                      type="button"
                      onClick={() => setRecipientCategory(val)}
                      className={`min-h-[30px] rounded-md px-2.5 font-semibold cursor-pointer ${
                        recipientCategory === val
                          ? 'bg-[#166534] text-white'
                          : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="relative">
                  <Search
                    className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400 dark:text-slate-500"
                    aria-hidden="true"
                  />
                  <input
                    type="text"
                    value={recipientSearch}
                    onChange={(e) => setRecipientSearch(e.target.value)}
                    placeholder={
                      lang === 'am'
                        ? 'በስም (አማርኛ/እንግሊዝኛ) ወይም ስልክ ፈልግ...'
                        : 'Search name (Amharic/English) or phone...'
                    }
                    className="min-h-[42px] w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 pl-9 pr-8 text-sm text-slate-900 dark:text-slate-100 focus:border-[#166534] focus:outline-none"
                  />
                  {recipientSearch && (
                    <button
                      type="button"
                      onClick={() => setRecipientSearch('')}
                      aria-label={lang === 'am' ? 'ፍለጋ አጽዳ' : 'Clear search'}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 dark:text-slate-500 hover:text-slate-700 cursor-pointer"
                    >
                      <X className="h-4 w-4" aria-hidden="true" />
                    </button>
                  )}
                </div>

                <select
                  required
                  value={targetPersonKey}
                  onChange={(e) => setTargetPersonKey(e.target.value)}
                  className="min-h-[42px] w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3 text-sm text-slate-900 dark:text-slate-100"
                >
                  <option value="">
                    {lang === 'am'
                      ? `ተቀባይ ይምረጡ (${filteredDirectory.length})`
                      : `Choose recipient (${filteredDirectory.length})`}
                  </option>
                  {filteredDirectory.map((p) => (
                    <option key={p.key} value={p.key}>
                      {lang === 'am' && p.nameAm ? p.nameAm : p.name} ·{' '}
                      {formatRoleLabel(p.role, lang)}
                      {p.phone ? ` (${p.phone})` : ''}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          )}

          <textarea
            rows={3}
            required
            minLength={2}
            value={bodyText}
            onChange={(e) => setBodyText(e.target.value)}
            placeholder={
              messageType === 'announcement'
                ? lang === 'am'
                  ? 'ለሁሉም የሚታይ የጋራ መልእክትዎን እዚህ ይጻፉ...'
                  : 'Write a public message for everyone to see...'
                : lang === 'am'
                  ? 'የግል መልእክትዎን እዚህ ይጻፉ...'
                  : 'Write your message...'
            }
            className="w-full rounded-lg border border-slate-200 dark:border-slate-800 p-3 text-sm text-slate-900 dark:text-slate-100 focus:border-[#166534] focus:outline-none"
          />

          <div className="flex flex-col gap-3 border-t border-slate-100 dark:border-slate-800/80 pt-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex flex-wrap items-center gap-3">
              <div className="inline-flex rounded-lg bg-slate-100 dark:bg-slate-800 p-0.5 text-xs">
                <button
                  type="button"
                  onClick={() => setSendNow(true)}
                  className={`min-h-[34px] rounded-md px-3 font-semibold cursor-pointer ${
                    sendNow ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs' : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  {lang === 'am' ? 'አሁን ይላኩ' : 'Send Now'}
                </button>
                <button
                  type="button"
                  onClick={() => setSendNow(false)}
                  className={`min-h-[34px] rounded-md px-3 font-semibold cursor-pointer ${
                    !sendNow ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs' : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  {lang === 'am' ? 'ለሌላ ጊዜ ያቅዱ' : 'Schedule'}
                </button>
              </div>

              {!sendNow && (
                <div className="flex flex-wrap items-center gap-2">
                  <div className="w-[260px]">
                    <EthiopianDateInput
                      compact
                      lang={lang}
                      value={scheduleDate}
                      onChange={setScheduleDate}
                    />
                  </div>
                  <div className="w-[205px]">
                    <EthiopianTimeInput
                      compact
                      lang={lang}
                      value={scheduleTimeEat}
                      onChange={setScheduleTimeEat}
                    />
                  </div>
                </div>
              )}
            </div>

            <button
              type="submit"
              disabled={sending}
              className="inline-flex min-h-[42px] items-center justify-center gap-2 rounded-lg bg-[#166534] px-5 text-sm font-semibold text-white hover:bg-[#14532D] disabled:opacity-50 cursor-pointer"
            >
              {sendNow ? (
                <Send className="h-4 w-4" aria-hidden="true" />
              ) : (
                <CalendarClock className="h-4 w-4" aria-hidden="true" />
              )}
              <span>
                {sending
                  ? '...'
                  : sendNow
                    ? lang === 'am'
                      ? 'ይላኩ'
                      : 'Send'
                    : lang === 'am'
                      ? 'ያቅዱ'
                      : 'Schedule'}
              </span>
            </button>
          </div>
        </form>
      )}

      {/* Public Community Messages (From Everyone — Members on Telegram & Staff) */}
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
        <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800/80 px-6 py-4">
          <div className="flex items-center gap-2">
            <Globe className="h-4 w-4 text-[#166534] dark:text-emerald-400" aria-hidden="true" />
            <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
              {lang === 'am' ? 'የጋራ መልእክቶች (ለሁሉም የሚታዩ)' : 'Public Messages (Visible to Everyone)'}
            </h3>
            <span className="text-xs font-mono text-slate-500 dark:text-slate-400 tabular-nums">
              {publicMessages.length}
            </span>
          </div>
          <button
            type="button"
            disabled={loading}
            onClick={() => void loadAll()}
            className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/70 cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
            <span>{lang === 'am' ? 'አድስ' : 'Refresh'}</span>
          </button>
        </div>

        {loading && !workspace ? (
          <div className="p-6 space-y-3">
            <div className="h-10 w-full rounded bg-slate-100 dark:bg-slate-800 animate-pulse" />
            <div className="h-10 w-full rounded bg-slate-100 dark:bg-slate-800 animate-pulse" />
          </div>
        ) : publicMessages.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
            {lang === 'am'
              ? 'እስካሁን የጋራ መልእክት የለም። አባላት በTelegram /public በመላክ ወይም እርስዎ ከላይ በመጻፍ መልእክት ማጋራት ይችላሉ።'
              : 'No public messages yet. Anyone can post a public message above or via /public on Telegram.'}
          </div>
        ) : (
          <ul className="divide-y divide-slate-100 dark:divide-slate-800">
            {publicMessages.map((pm) => {
              const dt = new Date(pm.createdAt);
              return (
                <li key={pm.id} className="px-6 py-4 space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-bold text-slate-900 dark:text-slate-100">{pm.senderName}</span>
                      <span className="text-slate-300">·</span>
                      <span className="font-semibold text-[#166534] dark:text-emerald-400">
                        {formatRoleLabel(pm.senderRole, lang)}
                      </span>
                    </div>
                    <span className="font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                      {formatParishDate(dt, calendar, lang)} · {formatEatTime(dt, lang)}
                    </span>
                  </div>
                  <p className="text-sm text-slate-700 dark:text-slate-300 whitespace-pre-wrap">{pm.body}</p>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {/* Scheduled & Event/Campaign Broadcasts */}
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
        <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800/80 px-6 py-4">
          <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
            {lang === 'am' ? 'የታቀዱና የመርሐ ግብር መልእክቶች' : 'Scheduled & Broadcast Messages'}
          </h3>
          <span className="text-xs font-mono text-slate-500 dark:text-slate-400 tabular-nums">
            {workspace?.messages.length ?? 0}
          </span>
        </div>

        {loading && !workspace ? (
          <div className="p-6 space-y-3">
            <div className="h-10 w-full rounded bg-slate-100 dark:bg-slate-800 animate-pulse" />
          </div>
        ) : (workspace?.messages.length ?? 0) === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
            {lang === 'am' ? 'የታቀደ መልእክት የለም።' : 'No scheduled messages yet.'}
          </div>
        ) : (
          <ul className="divide-y divide-slate-100 dark:divide-slate-800">
            {(workspace?.messages ?? []).map((msg) => {
              const sched = new Date(msg.scheduledFor);
              const targetLabel = msg.targetMemberName
                ? msg.targetMemberName
                : msg.targetUserName
                  ? `${msg.targetUserName} (${formatRoleLabel(msg.targetUserRole ?? 'group_leader', lang)})`
                  : msg.campaignTitleEn
                    ? msg.campaignTitleEn
                    : msg.eventTitleEn
                      ? msg.eventTitleEn
                      : msg.groupNameEn
                        ? lang === 'am' && msg.groupNameAm
                          ? msg.groupNameAm
                          : msg.groupNameEn
                        : lang === 'am'
                          ? 'ሁሉም አባላት'
                          : 'Everyone';

              const statusColor =
                msg.status === 'sent'
                  ? 'text-[#166534] dark:text-emerald-400'
                  : msg.status === 'queued'
                    ? 'text-amber-700 dark:text-amber-300'
                    : 'text-slate-400 dark:text-slate-500';

              const statusLabel =
                msg.status === 'sent'
                  ? lang === 'am'
                    ? 'ተልኳል'
                    : 'Sent'
                  : msg.status === 'queued'
                    ? lang === 'am'
                      ? 'ታቅዷል'
                      : 'Scheduled'
                    : lang === 'am'
                      ? 'ተሰርዟል'
                      : 'Cancelled';

              return (
                <li key={msg.id} className="px-6 py-4 space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className={`font-semibold ${statusColor}`}>
                        {msg.status === 'sent' && (
                          <CheckCircle2 className="mr-1 inline h-3.5 w-3.5" aria-hidden="true" />
                        )}
                        {statusLabel}
                      </span>
                      <span className="text-slate-300">·</span>
                      <span className="font-semibold text-slate-800 dark:text-slate-200">{targetLabel}</span>
                    </div>

                    <div className="flex items-center gap-3">
                      <span className="font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                        {formatParishDate(sched, calendar, lang)} · {formatEatTime(sched, lang)}
                      </span>
                      {canCompose && msg.status === 'queued' && (
                        <button
                          type="button"
                          onClick={() => void handleCancelMessage(msg.id)}
                          className="inline-flex items-center gap-1 text-xs font-semibold text-red-700 dark:text-red-300 hover:underline cursor-pointer"
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>{lang === 'am' ? 'ሰርዝ' : 'Cancel'}</span>
                        </button>
                      )}
                    </div>
                  </div>
                  <p className="text-sm text-slate-700 dark:text-slate-300 whitespace-pre-wrap">{msg.bodyText}</p>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
};
