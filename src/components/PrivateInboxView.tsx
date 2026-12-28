import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Lock,
  MessageCircle,
  Phone,
  Plus,
  RefreshCw,
  Search,
  Send,
  UserRound,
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
import type {
  AppUser,
  DirectMessageChannel,
  DirectMessageItem,
  DirectMessageThreadRow,
  MessageDirectoryPersonRow,
  PrivateCommunityMessageItem,
  PrivateCommunityThreadRow,
  TelegramBotStatusInfo,
} from '../types/app.ts';

interface PrivateInboxViewProps {
  user: AppUser;
  lang: AppLanguage;
  calendar: CalendarType;
}

type UnifiedThread =
  | {
      kind: 'community';
      threadKey: string;
      peerKind: 'member' | 'user';
      peerId: number;
      displayName: string;
      displayNameAm: string;
      roleLabel: string;
      phone: string;
      hasTelegram: boolean;
      lastMessageBody: string;
      lastMessageFromSelf: boolean;
      lastMessageAt: string;
      unreadCount: number;
    }
  | {
      kind: 'legacy';
      threadKey: string;
      memberId: number;
      channel: DirectMessageChannel;
      displayName: string;
      displayNameAm: string;
      roleLabel: string;
      phone: string;
      hasTelegram: boolean;
      lastMessageBody: string;
      lastMessageFromSelf: boolean;
      lastMessageAt: string;
      unreadCount: number;
    };

interface UnifiedMessage {
  id: string;
  isFromSelf: boolean;
  senderName: string | null;
  body: string;
  deliveredViaTelegram: boolean;
  createdAt: string;
}

type CategoryFilter = 'all' | 'member' | 'organizer' | 'priest';

function formatRoleLabel(role: string, lang: AppLanguage): string {
  if (role === 'priest') return lang === 'am' ? 'መጋቤ አዕላፍ' : 'Priest';
  if (role === 'group_leader') return lang === 'am' ? 'አስተባባሪ' : 'Organizer';
  if (role === 'admin') return lang === 'am' ? 'አስተዳዳሪ' : 'Admin';
  return lang === 'am' ? 'አባል' : 'Member';
}

export const PrivateInboxView: React.FC<PrivateInboxViewProps> = ({ user, lang, calendar }) => {
  const [communityThreads, setCommunityThreads] = useState<PrivateCommunityThreadRow[]>([]);
  const [legacyThreads, setLegacyThreads] = useState<DirectMessageThreadRow[]>([]);
  const [directory, setDirectory] = useState<MessageDirectoryPersonRow[]>([]);
  const [botStatus, setBotStatus] = useState<TelegramBotStatusInfo | null>(null);
  const [loadingThreads, setLoadingThreads] = useState(true);

  const [selectedThreadKey, setSelectedThreadKey] = useState<string | null>(null);
  const [messages, setMessages] = useState<UnifiedMessage[]>([]);
  const [loadingMessages, setLoadingMessages] = useState(false);

  const [replyText, setReplyText] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // New Private Message composer state
  const [showNewComposer, setShowNewComposer] = useState(false);
  const [newCategory, setNewCategory] = useState<CategoryFilter>('all');
  const [newSearch, setNewSearch] = useState('');
  const [newTargetKey, setNewTargetKey] = useState('');
  const [newBody, setNewBody] = useState('');
  const [sendingNew, setSendingNew] = useState(false);

  const unifiedThreads = useMemo<UnifiedThread[]>(() => {
    const items: UnifiedThread[] = [];

    for (const ct of communityThreads) {
      items.push({
        kind: 'community',
        threadKey: ct.threadKey,
        peerKind: ct.peerKind,
        peerId: ct.peerId,
        displayName: ct.peerName,
        displayNameAm: ct.peerNameAm,
        roleLabel: formatRoleLabel(ct.peerRole, lang),
        phone: ct.peerPhone,
        hasTelegram: ct.hasTelegram,
        lastMessageBody: ct.lastMessageBody,
        lastMessageFromSelf: ct.lastMessageFromSelf,
        lastMessageAt: ct.lastMessageAt,
        unreadCount: ct.unreadCount,
      });
    }

    for (const lt of legacyThreads) {
      items.push({
        kind: 'legacy',
        threadKey: `legacy:${lt.threadKey}`,
        memberId: lt.memberId,
        channel: lt.channel,
        displayName: lt.memberName,
        displayNameAm: lt.memberNameAm,
        roleLabel:
          lt.channel === 'priest'
            ? lang === 'am'
              ? 'ለመጋቤ አዕላፍ'
              : 'To Megabe Aelaf'
            : lang === 'am'
              ? 'ለአስተባባሪ'
              : 'To Organizer',
        phone: lt.memberPhone,
        hasTelegram: lt.hasTelegram,
        lastMessageBody: lt.lastMessageBody,
        lastMessageFromSelf: lt.lastMessageSender === 'staff',
        lastMessageAt: lt.lastMessageAt,
        unreadCount: lt.unreadCount,
      });
    }

    return items.sort(
      (a, b) => new Date(b.lastMessageAt).getTime() - new Date(a.lastMessageAt).getTime(),
    );
  }, [communityThreads, legacyThreads, lang]);

  const loadThreads = useCallback(async (preferredKey?: string) => {
    setLoadingThreads(true);
    setError(null);
    try {
      const [pmRes, legacyRes] = await Promise.all([
        authFetch('/api/community-messages/private/threads'),
        authFetch('/api/inbox/threads'),
      ]);
      const pmData = (await pmRes.json()) as {
        threads?: PrivateCommunityThreadRow[];
        directory?: MessageDirectoryPersonRow[];
        botStatus?: TelegramBotStatusInfo;
        error?: string;
      };
      const legacyData = (await legacyRes.json()) as {
        threads?: DirectMessageThreadRow[];
        botStatus?: TelegramBotStatusInfo;
        error?: string;
      };

      if (!pmRes.ok && !legacyRes.ok) {
        setError(pmData.error ?? legacyData.error ?? 'Could not load private conversations.');
        return;
      }

      const nextCommunity = pmData.threads ?? [];
      const nextLegacy = legacyData.threads ?? [];
      setCommunityThreads(nextCommunity);
      setLegacyThreads(nextLegacy);
      if (pmData.directory) setDirectory(pmData.directory);
      if (pmData.botStatus ?? legacyData.botStatus) {
        setBotStatus(pmData.botStatus ?? legacyData.botStatus ?? null);
      }

      const allKeys = [
        ...nextCommunity.map((t) => t.threadKey),
        ...nextLegacy.map((t) => `legacy:${t.threadKey}`),
      ];
      setSelectedThreadKey((prev) => {
        if (preferredKey && allKeys.includes(preferredKey)) return preferredKey;
        if (prev && allKeys.includes(prev)) return prev;
        return allKeys[0] ?? null;
      });
    } catch (err) {
      console.error('Failed to load inbox threads:', err);
      setError('Network error while loading private inbox.');
    } finally {
      setLoadingThreads(false);
    }
  }, []);

  useEffect(() => {
    void loadThreads();
  }, [loadThreads]);

  const activeThread =
    unifiedThreads.find((t) => t.threadKey === selectedThreadKey) ?? null;

  const loadActiveMessages = useCallback(async (thread: UnifiedThread) => {
    setLoadingMessages(true);
    setError(null);
    try {
      if (thread.kind === 'community') {
        const res = await authFetch(
          `/api/community-messages/private/${thread.peerKind}/${thread.peerId}`,
        );
        const data = (await res.json()) as {
          messages?: PrivateCommunityMessageItem[];
          error?: string;
        };
        if (!res.ok) {
          setError(data.error ?? 'Could not load conversation messages.');
          return;
        }
        setMessages(
          (data.messages ?? []).map((m) => ({
            id: `pm-${m.id}`,
            isFromSelf: m.isFromSelf,
            senderName: m.senderName,
            body: m.body,
            deliveredViaTelegram: m.deliveredViaTelegram,
            createdAt: m.createdAt,
          })),
        );
        setCommunityThreads((prev) =>
          prev.map((t) => (t.threadKey === thread.threadKey ? { ...t, unreadCount: 0 } : t)),
        );
      } else {
        const res = await authFetch(`/api/inbox/threads/${thread.channel}/${thread.memberId}`);
        const data = (await res.json()) as {
          messages?: DirectMessageItem[];
          error?: string;
        };
        if (!res.ok) {
          setError(data.error ?? 'Could not load conversation messages.');
          return;
        }
        setMessages(
          (data.messages ?? []).map((m) => ({
            id: `dm-${m.id}`,
            isFromSelf: m.senderType === 'staff',
            senderName: m.senderName,
            body: m.body,
            deliveredViaTelegram: m.deliveredViaTelegram,
            createdAt: m.createdAt,
          })),
        );
        setLegacyThreads((prev) =>
          prev.map((th) =>
            th.memberId === thread.memberId && th.channel === thread.channel
              ? { ...th, unreadCount: 0 }
              : th,
          ),
        );
      }
    } catch (err) {
      console.error('Failed to load thread messages:', err);
      setError('Network error while loading messages.');
    } finally {
      setLoadingMessages(false);
    }
  }, []);

  useEffect(() => {
    if (!activeThread) {
      setMessages([]);
      return;
    }
    void loadActiveMessages(activeThread);
  }, [activeThread?.threadKey, loadActiveMessages]);

  const filteredDirectory = useMemo(() => {
    return directory.filter((p) => {
      if (newCategory !== 'all' && p.category !== newCategory) return false;
      if (!newSearch.trim()) return true;
      return matchesSmartSearch(newSearch, {
        texts: [p.name, p.nameAm, p.telegramUsername],
        phones: [p.phone],
        keywords: [p.role, formatRoleLabel(p.role, lang)],
      });
    });
  }, [directory, newCategory, newSearch, lang]);

  const handleSendNewPrivate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTargetKey || !newBody.trim()) return;
    const [kind, idStr] = newTargetKey.split(':');
    const recipientId = Number(idStr);
    if ((kind !== 'member' && kind !== 'user') || !Number.isInteger(recipientId) || recipientId <= 0) {
      setError(lang === 'am' ? 'እባክዎ ተቀባይ ይምረጡ።' : 'Please select a recipient.');
      return;
    }

    setSendingNew(true);
    setError(null);
    setNotice(null);
    try {
      const res = await authFetch('/api/community-messages/private', {
        method: 'POST',
        body: JSON.stringify({
          recipientKind: kind,
          recipientId,
          body: newBody.trim(),
        }),
      });
      const data = (await res.json()) as {
        delivered?: boolean;
        deliveryError?: string;
        error?: string;
      };
      if (!res.ok) {
        setError(data.error ?? 'Could not send private message.');
        return;
      }

      const targetThreadKey = `pm:${kind}:${recipientId}`;
      setNewBody('');
      setNewTargetKey('');
      setShowNewComposer(false);
      setNotice(
        data.delivered
          ? lang === 'am'
            ? 'የግል መልእክቱ በቀጥታ ወደ Telegram ተልኳል።'
            : 'Private message delivered on Telegram.'
          : data.deliveryError ??
              (lang === 'am' ? 'የግል መልእክቱ ተልኳል።' : 'Private message sent.'),
      );
      await loadThreads(targetThreadKey);
    } catch (err) {
      console.error('Send new private message failed:', err);
      setError('Network error while sending private message.');
    } finally {
      setSendingNew(false);
    }
  };

  const handleSendReply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeThread || !replyText.trim()) return;
    setSending(true);
    setError(null);
    setNotice(null);
    try {
      let res: Response;
      if (activeThread.kind === 'community') {
        res = await authFetch('/api/community-messages/private', {
          method: 'POST',
          body: JSON.stringify({
            recipientKind: activeThread.peerKind,
            recipientId: activeThread.peerId,
            body: replyText.trim(),
          }),
        });
      } else {
        res = await authFetch(
          `/api/inbox/threads/${activeThread.channel}/${activeThread.memberId}/reply`,
          {
            method: 'POST',
            body: JSON.stringify({ body: replyText.trim() }),
          },
        );
      }

      const data = (await res.json()) as {
        delivered?: boolean;
        deliveryError?: string;
        error?: string;
      };
      if (!res.ok) {
        setError(data.error ?? 'Could not send reply.');
        return;
      }

      setReplyText('');
      if (data.delivered) {
        setNotice(
          lang === 'am'
            ? 'ምላሹ በቀጥታ ወደ Telegram ተልኳል።'
            : 'Reply delivered privately on Telegram.',
        );
      } else {
        setNotice(
          data.deliveryError ??
            (lang === 'am'
              ? 'ምላሹ ተቀምጧል።'
              : 'Reply saved in conversation history.'),
        );
      }
      await Promise.all([loadActiveMessages(activeThread), loadThreads(activeThread.threadKey)]);
    } catch (err) {
      console.error('Send reply failed:', err);
      setError('Network error while sending reply.');
    } finally {
      setSending(false);
    }
  };

  const roleScopeCopy =
    lang === 'am'
      ? `ከተመረጠ አባል፣ አስተባባሪ ወይም መጋቤ አዕላፍ ጋር የግል 1-ለ-1 መልእክቶችን ይላኩና ይመልሱ (${user.role === 'priest' ? 'መጋቤ አዕላፍ' : user.role === 'group_leader' ? 'አስተባባሪ' : 'አስተዳዳሪ'})።`
      : 'Send and reply to private 1-to-1 messages with any selected member, organizer, or priest.';

  return (
    <div className="space-y-6">
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <Lock className="h-4 w-4 text-[#166534] dark:text-emerald-400" aria-hidden="true" />
              <h2 className="text-lg font-bold text-slate-900 dark:text-slate-100">
                {lang === 'am' ? 'የግል መልእክቶች (1-ለ-1)' : 'Private Inbox (1-to-1)'}
              </h2>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-400">{roleScopeCopy}</p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setShowNewComposer((v) => !v)}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-[#166534] px-3.5 text-xs font-semibold text-white hover:bg-[#14532D] cursor-pointer shrink-0"
            >
              {showNewComposer ? (
                <X className="h-4 w-4" aria-hidden="true" />
              ) : (
                <Plus className="h-4 w-4" aria-hidden="true" />
              )}
              <span>
                {showNewComposer
                  ? lang === 'am'
                    ? 'ዝጋ'
                    : 'Close'
                  : lang === 'am'
                    ? 'አዲስ የግል መልእክት'
                    : 'New Private Message'}
              </span>
            </button>

            <button
              type="button"
              disabled={loadingThreads}
              onClick={() => void loadThreads()}
              className="inline-flex min-h-[40px] items-center gap-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3.5 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/70 cursor-pointer shrink-0"
            >
              <RefreshCw
                className={`h-4 w-4 ${loadingThreads ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              <span>{lang === 'am' ? 'አድስ' : 'Refresh'}</span>
            </button>
          </div>
        </div>

        {/* Inline New Private Message Composer */}
        {showNewComposer && (
          <form
            onSubmit={handleSendNewPrivate}
            className="mt-4 border-t border-slate-100 dark:border-slate-800/80 pt-4 space-y-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-bold text-slate-800 dark:text-slate-200">
                {lang === 'am'
                  ? 'ተቀባይ ይምረጡ (አባል፣ አስተባባሪ ወይም መጋቤ አዕላፍ)'
                  : 'Choose Recipient (Member, Organizer, or Priest)'}
              </span>
              <div className="inline-flex rounded-lg bg-slate-100 dark:bg-slate-800 p-0.5 text-xs">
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
                    onClick={() => setNewCategory(val)}
                    className={`min-h-[30px] rounded-md px-2.5 font-semibold cursor-pointer ${
                      newCategory === val ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs' : 'text-slate-600 dark:text-slate-400'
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
                  value={newSearch}
                  onChange={(e) => setNewSearch(e.target.value)}
                  placeholder={
                    lang === 'am'
                      ? 'በስም (አማርኛ/እንግሊዝኛ) ወይም ስልክ ፈልግ...'
                      : 'Search name (Amharic/English) or phone...'
                  }
                  className="min-h-[42px] w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 pl-9 pr-8 text-sm text-slate-900 dark:text-slate-100 focus:border-[#166534] focus:outline-none"
                />
                {newSearch && (
                  <button
                    type="button"
                    onClick={() => setNewSearch('')}
                    aria-label={lang === 'am' ? 'ፍለጋ አጽዳ' : 'Clear search'}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 dark:text-slate-500 hover:text-slate-700 cursor-pointer"
                  >
                    <X className="h-4 w-4" aria-hidden="true" />
                  </button>
                )}
              </div>

              <select
                required
                value={newTargetKey}
                onChange={(e) => setNewTargetKey(e.target.value)}
                className="min-h-[42px] w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3 text-sm text-slate-900 dark:text-slate-100"
              >
                <option value="">
                  {lang === 'am'
                    ? `ተቀባይ ይምረጡ (${filteredDirectory.length})`
                    : `Select person (${filteredDirectory.length})`}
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

            <textarea
              rows={2}
              required
              value={newBody}
              onChange={(e) => setNewBody(e.target.value)}
              placeholder={
                lang === 'am'
                  ? 'የግል መልእክትዎን እዚህ ይጻፉ...'
                  : 'Write your private message...'
              }
              className="w-full rounded-xl border border-slate-200 dark:border-slate-800 p-3 text-sm text-slate-900 dark:text-slate-100 focus:border-[#166534] focus:outline-none"
            />

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={sendingNew || !newTargetKey || !newBody.trim()}
                className="inline-flex min-h-[40px] items-center gap-2 rounded-lg bg-[#166534] px-4 text-xs font-semibold text-white hover:bg-[#14532D] disabled:opacity-50 cursor-pointer"
              >
                <Send className="h-3.5 w-3.5" aria-hidden="true" />
                <span>
                  {sendingNew
                    ? lang === 'am'
                      ? 'በመላክ ላይ...'
                      : 'Sending...'
                    : lang === 'am'
                      ? 'የግል መልእክት ላክ'
                      : 'Send Private Message'}
                </span>
              </button>
            </div>
          </form>
        )}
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

      {loadingThreads && unifiedThreads.length === 0 ? (
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-8 space-y-3">
          <div className="h-5 w-48 rounded bg-slate-200 dark:bg-slate-700 animate-pulse" />
          <div className="h-16 w-full rounded bg-slate-100 dark:bg-slate-800 animate-pulse" />
        </div>
      ) : unifiedThreads.length === 0 ? (
        <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-10 text-center space-y-3">
          <MessageCircle className="mx-auto h-8 w-8 text-slate-300" aria-hidden="true" />
          <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">
            {lang === 'am' ? 'እስካሁን የግል መልእክት የለም' : 'No Private Conversations Yet'}
          </h3>
          <p className="mx-auto max-w-md text-xs leading-relaxed text-slate-600 dark:text-slate-400">
            {lang === 'am'
              ? 'ከላይ "አዲስ የግል መልእክት" በመጫን ለማንኛውም አባል፣ አስተባባሪ ወይም መጋቤ አዕላፍ መልእክት መላክ ይችላሉ፤ ወይም አባላት በTelegram /private ሲልኩ እዚህ ይታያሉ።'
              : `Click "New Private Message" above to message any member, organizer, or priest, or receive messages when members use /private on Telegram${botStatus?.botUsername ? ` (@${botStatus.botUsername})` : ''}.`}
          </p>
        </section>
      ) : (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          {/* Left Thread List */}
          <aside className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden lg:col-span-4">
            <div className="border-b border-slate-100 dark:border-slate-800/80 px-4 py-3 text-xs font-bold text-slate-700 dark:text-slate-300">
              {lang === 'am'
                ? `ውይይቶች (${unifiedThreads.length})`
                : `Conversations (${unifiedThreads.length})`}
            </div>
            <ul className="divide-y divide-slate-100 dark:divide-slate-800 max-h-[560px] overflow-y-auto">
              {unifiedThreads.map((th) => {
                const isSelected = th.threadKey === activeThread?.threadKey;
                const displayName =
                  lang === 'am' && th.displayNameAm ? th.displayNameAm : th.displayName;

                return (
                  <li key={th.threadKey}>
                    <button
                      type="button"
                      onClick={() => setSelectedThreadKey(th.threadKey)}
                      className={`w-full text-left p-4 transition-colors cursor-pointer ${
                        isSelected ? 'bg-emerald-50/70 dark:bg-emerald-950/50' : 'hover:bg-slate-50 dark:hover:bg-slate-800/70'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="truncate text-sm font-bold text-slate-900 dark:text-slate-100">
                            {displayName}
                          </div>
                          <div className="text-[11px] font-medium text-[#166534] dark:text-emerald-400">
                            {th.roleLabel}
                          </div>
                        </div>
                        {th.unreadCount > 0 && (
                          <span className="shrink-0 rounded-md bg-[#166534] px-2 py-0.5 text-[11px] font-mono font-bold text-white tabular-nums">
                            {th.unreadCount}
                          </span>
                        )}
                      </div>
                      <p className="mt-1.5 line-clamp-2 text-xs text-slate-600 dark:text-slate-400">
                        {th.lastMessageFromSelf
                          ? `${lang === 'am' ? 'እርስዎ፦ ' : 'You: '}${th.lastMessageBody}`
                          : th.lastMessageBody}
                      </p>
                      <div className="mt-1.5 text-[11px] font-mono text-slate-400 dark:text-slate-500 tabular-nums">
                        {formatParishDate(new Date(th.lastMessageAt), calendar, lang)} ·{' '}
                        {formatEatTime(new Date(th.lastMessageAt), lang)}
                      </div>
                    </button>
                  </li>
                );
              })}
            </ul>
          </aside>

          {/* Right Conversation Pane */}
          <section className="flex flex-col rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden lg:col-span-8">
            {activeThread && (
              <>
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 dark:border-slate-800/80 px-5 py-4">
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300">
                      <UserRound className="h-5 w-5" aria-hidden="true" />
                    </div>
                    <div className="min-w-0">
                      <div className="truncate text-sm font-bold text-slate-900 dark:text-slate-100">
                        {lang === 'am' && activeThread.displayNameAm
                          ? activeThread.displayNameAm
                          : activeThread.displayName}
                      </div>
                      <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                        <span className="font-semibold text-[#166534] dark:text-emerald-400">
                          {activeThread.roleLabel}
                        </span>
                        {activeThread.phone && (
                          <>
                            <span>·</span>
                            <span className="font-mono">{activeThread.phone}</span>
                          </>
                        )}
                      </div>
                    </div>
                  </div>

                  {activeThread.phone && (
                    <a
                      href={`tel:${activeThread.phone}`}
                      className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-800 px-3 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/70"
                    >
                      <Phone className="h-3.5 w-3.5 text-[#166534] dark:text-emerald-400" aria-hidden="true" />
                      <span>{lang === 'am' ? 'ይደውሉ' : 'Call'}</span>
                    </a>
                  )}
                </div>

                {/* Messages Stream */}
                <div className="flex-1 space-y-3 bg-slate-50/60 dark:bg-slate-800/50 p-5 min-h-[320px] max-h-[440px] overflow-y-auto">
                  {loadingMessages ? (
                    <div className="space-y-3">
                      <div className="h-12 w-2/3 rounded-xl bg-slate-200/70 dark:bg-slate-800 animate-pulse" />
                      <div className="ml-auto h-12 w-2/3 rounded-xl bg-slate-200/70 dark:bg-slate-800 animate-pulse" />
                    </div>
                  ) : (
                    messages.map((msg) => {
                      const dt = new Date(msg.createdAt);
                      return (
                        <div
                          key={msg.id}
                          className={`flex flex-col ${msg.isFromSelf ? 'items-end' : 'items-start'}`}
                        >
                          <div
                            className={`max-w-[85%] rounded-2xl px-4 py-3 text-sm leading-relaxed whitespace-pre-wrap ${
                              msg.isFromSelf
                                ? 'bg-[#166534] text-white'
                                : 'border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100'
                            }`}
                          >
                            {msg.body}
                          </div>
                          <div className="mt-1 flex items-center gap-1.5 px-1 text-[11px] font-mono text-slate-400 dark:text-slate-500 tabular-nums">
                            {msg.isFromSelf && msg.senderName && (
                              <span className="font-sans">{msg.senderName} ·</span>
                            )}
                            <span>
                              {formatParishDate(dt, calendar, lang)} · {formatEatTime(dt, lang)}
                            </span>
                            {msg.isFromSelf && msg.deliveredViaTelegram && (
                              <CheckCircle2
                                className="h-3 w-3 text-[#166534] dark:text-emerald-400"
                                aria-label="Delivered via Telegram"
                              />
                            )}
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>

                {/* Reply Composer */}
                <form
                  onSubmit={handleSendReply}
                  className="border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-2.5"
                >
                  <textarea
                    rows={2}
                    required
                    value={replyText}
                    onChange={(e) => setReplyText(e.target.value)}
                    placeholder={
                      lang === 'am'
                        ? 'የግል ምላሽዎን እዚህ ይጻፉ...'
                        : 'Write a private reply...'
                    }
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-800 p-3 text-sm text-slate-900 dark:text-slate-100 focus:border-[#166534] focus:outline-none"
                  />
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-[11px] text-slate-500 dark:text-slate-400">
                      {lang === 'am'
                        ? 'ይህ መልእክት ለዚህ ሰው ብቻ በግል ይላካል።'
                        : 'Private 1-to-1 message — visible only between you and this recipient.'}
                    </span>
                    <button
                      type="submit"
                      disabled={sending || !replyText.trim()}
                      className="inline-flex min-h-[40px] items-center gap-2 rounded-lg bg-[#166534] px-4 text-xs font-semibold text-white hover:bg-[#14532D] disabled:opacity-50 cursor-pointer"
                    >
                      <Send className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>
                        {sending
                          ? lang === 'am'
                            ? 'በመላክ ላይ...'
                            : 'Sending...'
                          : lang === 'am'
                            ? 'መልስ ይላኩ'
                            : 'Send Reply'}
                      </span>
                    </button>
                  </div>
                </form>
              </>
            )}
          </section>
        </div>
      )}
    </div>
  );
};
