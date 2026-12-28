import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Bell,
  Check,
  Download,
  Eye,
  Search,
  X,
} from 'lucide-react';
import writeXlsxFile from 'write-excel-file/browser';
import {
  ETHIOPIAN_MONTHS_AM,
  ETHIOPIAN_MONTHS_EN,
  formatEtb,
  formatParishDate,
  getEatDateParts,
  gregorianToEthiopian,
  type AppLanguage,
  type CalendarType,
} from '../lib/ethiopian-calendar.ts';
import { authFetch } from '../lib/firebase.ts';
import { matchesSmartSearch } from '../lib/smart-search.ts';
import { isSafeImageSource } from '../lib/image-compress.ts';
import type {
  ContributionMemberStatus,
  ContributionRow,
  ContributionsWorkspaceData,
} from '../types/app.ts';

interface ContributionsViewProps {
  lang: AppLanguage;
  calendar: CalendarType;
}

type SimpleFilter = 'all' | 'unpaid' | 'pending_verification' | 'verified';

export const ContributionsView: React.FC<ContributionsViewProps> = ({ lang }) => {
  const initialEth = useMemo(() => {
    const eat = getEatDateParts(new Date());
    return gregorianToEthiopian(eat.year, eat.month, eat.day);
  }, []);

  const [periodYear, setPeriodYear] = useState<number>(initialEth.year);
  const [periodMonth, setPeriodMonth] = useState<number>(initialEth.month);
  const [filter, setFilter] = useState<SimpleFilter>('all');
  const [search, setSearch] = useState('');

  const [workspace, setWorkspace] = useState<ContributionsWorkspaceData | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Quick inline Mark Paid state for a single member
  const [payingMemberId, setPayingMemberId] = useState<number | null>(null);
  const [payAmount, setPayAmount] = useState('');
  const [payMethod, setPayMethod] = useState<'telebirr' | 'bank' | 'cash'>('telebirr');
  const [savingPayment, setSavingPayment] = useState(false);

  // Pending receipt verification & preview
  const [viewingReceipt, setViewingReceipt] = useState<ContributionRow | null>(null);
  const [verifyingId, setVerifyingId] = useState<number | null>(null);

  // Simple unpaid reminder box
  const [showRemindBox, setShowRemindBox] = useState(false);
  const [reminderMessage, setReminderMessage] = useState('');
  const [sendingReminders, setSendingReminders] = useState(false);

  const suggestedMonthlyEtb = workspace?.suggestedMonthlyEtb ?? 200;

  const ethMonthName = useCallback(
    (m: number) =>
      lang === 'am'
        ? ETHIOPIAN_MONTHS_AM[m - 1] ?? String(m)
        : ETHIOPIAN_MONTHS_EN[m - 1] ?? String(m),
    [lang],
  );

  const loadWorkspace = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await authFetch(
        `/api/contributions?year=${periodYear}&month=${periodMonth}`,
      );
      const data = (await res.json()) as ContributionsWorkspaceData & { error?: string };
      if (!res.ok) {
        setError(data.error ?? 'Could not load contributions.');
        return;
      }
      setWorkspace(data);
    } catch (err) {
      console.error('Failed to load contributions:', err);
      setError(
        lang === 'am'
          ? 'የወርኃዊ መዋጮ መረጃ መጫን አልተቻለም።'
          : 'Could not connect to load contributions.',
      );
    } finally {
      setLoading(false);
    }
  }, [periodYear, periodMonth, lang]);

  useEffect(() => {
    void loadWorkspace();
  }, [loadWorkspace]);

  const startMarkPaid = (member: ContributionMemberStatus) => {
    setPayingMemberId(member.id);
    setPayAmount(String(suggestedMonthlyEtb > 0 ? suggestedMonthlyEtb : 200));
    setPayMethod('telebirr');
    setError(null);
    setNotice(null);
  };

  const handleSavePayment = async (member: ContributionMemberStatus) => {
    const amountNum = Number(payAmount);
    if (!Number.isFinite(amountNum) || amountNum < 1) {
      setError(lang === 'am' ? 'እባክዎ ትክክለኛ የብር መጠን ያስገቡ።' : 'Please enter a valid ETB amount.');
      return;
    }

    setSavingPayment(true);
    setError(null);
    setNotice(null);
    try {
      const res = await authFetch('/api/contributions', {
        method: 'POST',
        body: JSON.stringify({
          memberId: member.id,
          periodYear,
          periodMonth,
          amountEtb: Math.round(amountNum),
          paymentMethod: payMethod,
          transactionReference: '',
          receiptImageUrl: null,
          markVerifiedImmediately: true,
        }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        setError(data.error ?? 'Could not save payment.');
        return;
      }
      setPayingMemberId(null);
      const memberLabel = lang === 'am' && member.fullNameAm ? member.fullNameAm : member.fullName;
      setNotice(
        lang === 'am'
          ? `የ${memberLabel} ክፍያ (${Math.round(amountNum)} ብር) ተመዝግቧል።`
          : `Recorded ${Math.round(amountNum)} ETB for ${memberLabel}.`,
      );
      await loadWorkspace();
    } catch (err) {
      console.error('Save payment failed:', err);
      setError(lang === 'am' ? 'ክፍያውን ማስቀመጥ አልተቻለም።' : 'Network error while saving payment.');
    } finally {
      setSavingPayment(false);
    }
  };

  const handleVerifyAction = async (contributionId: number, status: 'verified' | 'rejected') => {
    setVerifyingId(contributionId);
    setError(null);
    setNotice(null);
    try {
      const res = await authFetch(`/api/contributions/${contributionId}/verify`, {
        method: 'PATCH',
        body: JSON.stringify({
          status,
          details: status === 'verified' ? 'Confirmed by organizer.' : 'Receipt rejected.',
        }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        setError(data.error ?? 'Could not update status.');
        return;
      }
      setViewingReceipt(null);
      setNotice(
        status === 'verified'
          ? lang === 'am'
            ? 'ክፍያው ተረጋግጧል።'
            : 'Payment confirmed.'
          : lang === 'am'
            ? 'ደረሰኙ ተመልሷል።'
            : 'Receipt rejected.',
      );
      await loadWorkspace();
    } catch (err) {
      console.error('Verify action failed:', err);
      setError(lang === 'am' ? 'ሁኔታውን ማዘመን አልተቻለም።' : 'Network error while updating status.');
    } finally {
      setVerifyingId(null);
    }
  };

  const openRemindBox = () => {
    const monthStr = ethMonthName(periodMonth);
    const defaultMsg =
      lang === 'am'
        ? `ሰላም ለእርስዎ ይሁን! የ${monthStr} ${periodYear} ዓ.ም. ወርኃዊ መዋጮ${suggestedMonthlyEtb > 0 ? ` (${suggestedMonthlyEtb} ብር)` : ''} ማስታወሻ ነው። ከከፈሉ በኋላ ደረሰኙን እዚህ ይላኩ።`
        : `Peace be with you! Friendly reminder for the ${monthStr} ${periodYear} E.C. monthly contribution${suggestedMonthlyEtb > 0 ? ` (${suggestedMonthlyEtb} ETB)` : ''}. Please send your receipt here after paying.`;
    setReminderMessage(defaultMsg);
    setShowRemindBox(true);
    setError(null);
    setNotice(null);
  };

  const handleSendReminders = async (e: React.FormEvent) => {
    e.preventDefault();
    if (reminderMessage.trim().length < 5) return;
    setSendingReminders(true);
    setError(null);
    setNotice(null);
    try {
      const res = await authFetch('/api/contributions/remind-pending', {
        method: 'POST',
        body: JSON.stringify({
          periodYear,
          periodMonth,
          customMessage: reminderMessage.trim(),
        }),
      });
      const data = (await res.json()) as {
        queuedCount?: number;
        dispatchResult?: { botConfigured?: boolean; recipientsDelivered?: number } | null;
        error?: string;
      };
      if (!res.ok) {
        setError(data.error ?? 'Could not send reminders.');
        return;
      }
      setShowRemindBox(false);
      const count = data.dispatchResult?.botConfigured
        ? data.dispatchResult.recipientsDelivered ?? 0
        : data.queuedCount ?? 0;
      setNotice(
        lang === 'am'
          ? `ለ${count} ያልከፈሉ አባላት የTelegram ማስታወሻ ተልኳል።`
          : `Sent Telegram reminder to ${count} unpaid member(s).`,
      );
    } catch (err) {
      console.error('Send reminders failed:', err);
      setError(lang === 'am' ? 'ማስታወሻ መላክ አልተቻለም።' : 'Network error while sending reminders.');
    } finally {
      setSendingReminders(false);
    }
  };

  const handleExportExcel = async () => {
    if (!workspace) return;
    const monthLabel = ETHIOPIAN_MONTHS_EN[periodMonth - 1] ?? String(periodMonth);
    const rows = [
      [
        { value: 'Member', fontWeight: 'bold' as const },
        { value: 'Phone', fontWeight: 'bold' as const },
        { value: 'Status', fontWeight: 'bold' as const },
        { value: 'Amount (ETB)', fontWeight: 'bold' as const },
        { value: 'Method', fontWeight: 'bold' as const },
        { value: 'Date', fontWeight: 'bold' as const },
      ],
      ...workspace.memberStatuses.map((m) => [
        { value: lang === 'am' && m.fullNameAm ? m.fullNameAm : m.fullName },
        { value: m.phone },
        { value: m.paymentState === 'verified' ? 'Paid' : m.paymentState === 'pending_verification' ? 'Pending' : 'Unpaid' },
        { value: m.contribution?.amountEtb ?? 0, type: Number },
        { value: m.contribution?.paymentMethod ?? '' },
        {
          value: m.contribution?.paymentDate
            ? formatParishDate(new Date(m.contribution.paymentDate), 'ethiopian', lang)
            : '',
        },
      ]),
    ];

    await writeXlsxFile(rows, { sheet: `${monthLabel}-${periodYear}` }).toFile(
      `contributions-${periodYear}-${String(periodMonth).padStart(2, '0')}.xlsx`,
    );
  };

  const filteredMembers = useMemo(() => {
    if (!workspace) return [];
    return workspace.memberStatuses.filter((m) => {
      if (filter !== 'all' && m.paymentState !== filter) return false;
      if (!search.trim()) return true;
      const stateKeywords =
        m.paymentState === 'verified'
          ? 'paid verified ከፍሏል ተረጋግጧል'
          : m.paymentState === 'pending_verification'
            ? 'pending receipt በመጠባበቅ ደረሰኝ'
            : m.paymentState === 'opted_out'
              ? 'exempt opted-out ነጻ'
              : 'unpaid ያልከፈለ';
      const methodKeywords =
        m.contribution?.paymentMethod === 'telebirr'
          ? 'telebirr ቴሌብር'
          : m.contribution?.paymentMethod === 'bank'
            ? 'bank cbe ባንክ'
            : m.contribution?.paymentMethod === 'cash'
              ? 'cash ጥሬ-ገንዘብ'
              : '';
      return matchesSmartSearch(search, {
        texts: [
          m.fullName,
          m.fullNameAm,
          m.contribution?.transactionReference,
        ],
        phones: [m.phone],
        keywords: [
          stateKeywords,
          methodKeywords,
          m.contribution?.amountEtb,
          m.hasTelegram ? 'telegram ቴሌግራም' : '',
        ],
      });
    });
  }, [workspace, filter, search]);

  const yearOptions = [initialEth.year - 1, initialEth.year, initialEth.year + 1];
  const pendingCount = workspace?.summary.pendingVerificationCount ?? 0;
  const unpaidCount = workspace?.summary.unpaidCount ?? 0;
  const paidCount = workspace?.summary.paidCount ?? 0;
  const totalMembers = workspace?.summary.totalMembers ?? 0;
  const totalCollectedEtb = workspace?.summary.totalVerifiedMonthEtb ?? 0;

  return (
    <div className="space-y-5">
      {/* Simple Top Bar: Month/Year + Remind Unpaid */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-2">
            <select
              aria-label={lang === 'am' ? 'ወር' : 'Month'}
              value={periodMonth}
              onChange={(e) => {
                setPeriodMonth(Number(e.target.value));
                setPayingMemberId(null);
              }}
              className="min-h-[42px] rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3 text-sm font-semibold text-slate-900 dark:text-slate-100 focus:border-[#166534] focus:outline-none"
            >
              {ETHIOPIAN_MONTHS_EN.map((mEn, idx) => (
                <option key={mEn} value={idx + 1}>
                  {lang === 'am' ? ETHIOPIAN_MONTHS_AM[idx] : mEn}
                </option>
              ))}
            </select>

            <select
              aria-label={lang === 'am' ? 'ዓመተ ምሕረት' : 'Year'}
              value={periodYear}
              onChange={(e) => {
                setPeriodYear(Number(e.target.value));
                setPayingMemberId(null);
              }}
              className="min-h-[42px] rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3 text-sm font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100 focus:border-[#166534] focus:outline-none"
            >
              {yearOptions.map((yr) => (
                <option key={yr} value={yr}>
                  {yr} {lang === 'am' ? 'ዓ.ም.' : 'E.C.'}
                </option>
              ))}
            </select>
          </div>

          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={openRemindBox}
              disabled={!workspace || unpaidCount === 0}
              className="inline-flex min-h-[42px] items-center gap-2 rounded-lg bg-[#166534] px-4 text-sm font-semibold text-white hover:bg-[#14532D] disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Bell className="h-4 w-4" aria-hidden="true" />
              <span>
                {lang === 'am'
                  ? `ያልከፈሉን አስታውስ (${unpaidCount})`
                  : `Remind Unpaid (${unpaidCount})`}
              </span>
            </button>

            <button
              type="button"
              onClick={() => void handleExportExcel()}
              disabled={!workspace}
              className="inline-flex min-h-[42px] items-center gap-1.5 px-2 text-xs font-semibold text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 disabled:opacity-40 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Excel</span>
            </button>
          </div>
        </div>

        {/* Quiet Single-Line Summary */}
        {workspace && (
          <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-slate-100 dark:border-slate-800/80 pt-3 text-xs text-slate-600 dark:text-slate-400 font-mono tabular-nums">
            <span>
              {lang === 'am' ? 'የከፈሉ' : 'Paid'}:{' '}
              <strong className="text-[#166534] dark:text-emerald-400">
                {paidCount}/{totalMembers}
              </strong>
            </span>
            <span aria-hidden="true">·</span>
            <span>
              {lang === 'am' ? 'ያልከፈሉ' : 'Unpaid'}:{' '}
              <strong className="text-slate-900 dark:text-slate-100">{unpaidCount}</strong>
            </span>
            {pendingCount > 0 && (
              <>
                <span aria-hidden="true">·</span>
                <span>
                  {lang === 'am' ? 'ማረጋገጫ የሚጠብቁ' : 'Pending'}:{' '}
                  <strong className="text-amber-700 dark:text-amber-300">{pendingCount}</strong>
                </span>
              </>
            )}
            <span aria-hidden="true">·</span>
            <span>
              {lang === 'am' ? 'ጠቅላላ' : 'Collected'}:{' '}
              <strong className="text-slate-900 dark:text-slate-100">{formatEtb(totalCollectedEtb, lang)}</strong>
            </span>
          </div>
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

      {/* Compact Unpaid Reminder Composer */}
      {showRemindBox && workspace && (
        <form
          onSubmit={handleSendReminders}
          className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3"
        >
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
              {lang === 'am'
                ? `ለ${unpaidCount} ያልከፈሉ አባላት መልእክት`
                : `Message ${unpaidCount} Unpaid Member(s)`}
            </h3>
            <button
              type="button"
              onClick={() => setShowRemindBox(false)}
              className="rounded-lg p-1.5 text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              aria-label="Close"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <textarea
            rows={3}
            required
            value={reminderMessage}
            onChange={(e) => setReminderMessage(e.target.value)}
            className="w-full rounded-lg border border-slate-200 dark:border-slate-800 p-3 text-sm text-slate-900 dark:text-slate-100 focus:border-[#166534] focus:outline-none"
          />

          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowRemindBox(false)}
              className="min-h-[40px] rounded-lg border border-slate-200 dark:border-slate-800 px-4 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/70 cursor-pointer"
            >
              {lang === 'am' ? 'ሰርዝ' : 'Cancel'}
            </button>
            <button
              type="submit"
              disabled={sendingReminders}
              className="min-h-[40px] rounded-lg bg-[#166534] px-4 text-xs font-semibold text-white hover:bg-[#14532D] disabled:opacity-50 cursor-pointer"
            >
              {sendingReminders
                ? lang === 'am'
                  ? 'በመላክ ላይ...'
                  : 'Sending...'
                : lang === 'am'
                  ? 'በTelegram ላክ'
                  : 'Send via Telegram'}
            </button>
          </div>
        </form>
      )}

      {/* Filter + Search Row */}
      <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
        <div className="inline-flex items-center gap-1 rounded-lg bg-slate-100 dark:bg-slate-800 p-1 self-start">
          {(
            [
              { key: 'all', label: lang === 'am' ? 'ሁሉም' : 'All' },
              { key: 'unpaid', label: lang === 'am' ? 'ያልከፈሉ' : 'Unpaid' },
              ...(pendingCount > 0
                ? [
                    {
                      key: 'pending_verification' as const,
                      label: lang === 'am' ? `ማረጋገጫ (${pendingCount})` : `Pending (${pendingCount})`,
                    },
                  ]
                : []),
              { key: 'verified', label: lang === 'am' ? 'የከፈሉ' : 'Paid' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.key}
              type="button"
              onClick={() => setFilter(tab.key)}
              className={`min-h-[34px] rounded-md px-3 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                filter === tab.key
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="relative w-full sm:w-72">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400 dark:text-slate-500"
            aria-hidden="true"
          />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={
              lang === 'am'
                ? 'በአማርኛ/እንግሊዝኛ ስም፣ ስልክ፣ መጠን ወይም ማጣቀሻ ፈልግ...'
                : 'Search name (Am/En), phone, amount, ref, status...'
            }
            className="min-h-[38px] w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 pl-8 pr-3 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:border-[#166534] focus:outline-none"
          />
        </div>
      </div>

      {/* Loading Skeleton */}
      {loading && !workspace && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3">
          <div className="h-10 w-full rounded-lg bg-slate-100 dark:bg-slate-800 animate-pulse" />
          <div className="h-10 w-full rounded-lg bg-slate-100 dark:bg-slate-800 animate-pulse" />
          <div className="h-10 w-full rounded-lg bg-slate-100 dark:bg-slate-800 animate-pulse" />
        </div>
      )}

      {/* Simple Member Checklist */}
      {workspace && (
        <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
          {filteredMembers.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
              {workspace.memberStatuses.length === 0
                ? lang === 'am'
                  ? 'እስካሁን የተመዘገቡ አባላት የሉም።'
                  : 'No members registered yet.'
                : lang === 'am'
                  ? 'ምንም አባል አልተገኘም።'
                  : 'No members match this view.'}
            </div>
          ) : (
            <ul className="divide-y divide-slate-100 dark:divide-slate-800">
              {filteredMembers.map((member) => {
                const c = member.contribution;
                const displayName =
                  lang === 'am' && member.fullNameAm ? member.fullNameAm : member.fullName;
                const isPaying = payingMemberId === member.id;

                return (
                  <li key={member.id} className="p-4">
                    <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                          <span className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                            {displayName}
                          </span>
                          <span className="text-xs font-mono text-slate-500 dark:text-slate-400">{member.phone}</span>
                        </div>

                        <div className="mt-0.5 text-xs font-mono tabular-nums">
                          {member.paymentState === 'verified' && c && (
                            <span className="font-semibold text-[#166534] dark:text-emerald-400">
                              {lang === 'am' ? 'ከፍለዋል' : 'Paid'} · {formatEtb(c.amountEtb, lang)}
                            </span>
                          )}
                          {member.paymentState === 'pending_verification' && c && (
                            <span className="font-semibold text-amber-700 dark:text-amber-300">
                              {lang === 'am' ? 'ደረሰኝ ልከዋል' : 'Receipt sent'} ·{' '}
                              {formatEtb(c.amountEtb, lang)}
                            </span>
                          )}
                          {(member.paymentState === 'unpaid' || member.paymentState === 'opted_out') && (
                            <span className="text-slate-500 dark:text-slate-400">
                              {lang === 'am' ? 'አልከፈሉም' : 'Unpaid'}
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        {c?.receiptImageUrl && isSafeImageSource(c.receiptImageUrl) && (
                          <button
                            type="button"
                            onClick={() => setViewingReceipt(c)}
                            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-800 px-3 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/70 whitespace-nowrap cursor-pointer"
                          >
                            <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>{lang === 'am' ? 'ደረሰኝ' : 'Receipt'}</span>
                          </button>
                        )}

                        {member.paymentState === 'pending_verification' && c && (
                          <>
                            <button
                              type="button"
                              disabled={verifyingId === c.id}
                              onClick={() => void handleVerifyAction(c.id, 'verified')}
                              className="inline-flex min-h-[38px] items-center gap-1 rounded-lg bg-[#166534] px-3 text-xs font-semibold text-white hover:bg-[#14532D] disabled:opacity-50 whitespace-nowrap cursor-pointer"
                            >
                              <Check className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>{lang === 'am' ? 'አረጋግጥ' : 'Confirm'}</span>
                            </button>
                            <button
                              type="button"
                              disabled={verifyingId === c.id}
                              onClick={() => void handleVerifyAction(c.id, 'rejected')}
                              className="inline-flex min-h-[38px] items-center rounded-lg border border-red-200 dark:border-red-800/60 px-3 text-xs font-semibold text-red-700 dark:text-red-300 hover:bg-red-50 disabled:opacity-50 whitespace-nowrap cursor-pointer"
                            >
                              {lang === 'am' ? 'መልስ' : 'Reject'}
                            </button>
                          </>
                        )}

                        {(member.paymentState === 'unpaid' || member.paymentState === 'opted_out') &&
                          !isPaying && (
                            <button
                              type="button"
                              onClick={() => startMarkPaid(member)}
                              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3.5 text-xs font-semibold text-slate-800 dark:text-slate-200 hover:border-[#166534] hover:text-[#166534] whitespace-nowrap cursor-pointer"
                            >
                              <Check className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>{lang === 'am' ? 'ከፈሉ' : 'Mark Paid'}</span>
                            </button>
                          )}
                      </div>
                    </div>

                    {/* Fast 1-line inline payment confirmation */}
                    {isPaying && (
                      <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-slate-100 dark:border-slate-800/80 pt-3">
                        <input
                          type="number"
                          min={1}
                          step={1}
                          aria-label={lang === 'am' ? 'መጠን (ብር)' : 'Amount (ETB)'}
                          value={payAmount}
                          onChange={(e) => setPayAmount(e.target.value)}
                          className="min-h-[38px] w-28 rounded-lg border border-slate-200 dark:border-slate-800 px-3 text-xs font-mono tabular-nums text-slate-900 dark:text-slate-100 focus:border-[#166534] focus:outline-none"
                        />
                        <select
                          aria-label={lang === 'am' ? 'የክፍያ ዘዴ' : 'Method'}
                          value={payMethod}
                          onChange={(e) =>
                            setPayMethod(e.target.value as 'telebirr' | 'bank' | 'cash')
                          }
                          className="min-h-[38px] rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-2.5 text-xs text-slate-900 dark:text-slate-100 focus:border-[#166534] focus:outline-none"
                        >
                          <option value="telebirr">Telebirr</option>
                          <option value="bank">{lang === 'am' ? 'ባንክ' : 'Bank'}</option>
                          <option value="cash">{lang === 'am' ? 'ጥሬ ገንዘብ' : 'Cash'}</option>
                        </select>
                        <button
                          type="button"
                          disabled={savingPayment}
                          onClick={() => void handleSavePayment(member)}
                          className="min-h-[38px] rounded-lg bg-[#166534] px-3.5 text-xs font-semibold text-white hover:bg-[#14532D] disabled:opacity-50 whitespace-nowrap cursor-pointer"
                        >
                          {savingPayment
                            ? lang === 'am'
                              ? 'በማስቀመጥ ላይ...'
                              : 'Saving...'
                            : lang === 'am'
                              ? 'አስቀምጥ'
                              : 'Save'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setPayingMemberId(null)}
                          className="min-h-[38px] rounded-lg px-2.5 text-xs font-medium text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                        >
                          {lang === 'am' ? 'ሰርዝ' : 'Cancel'}
                        </button>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      )}

      {/* Simple Receipt Preview Modal */}
      {viewingReceipt && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
            <div className="flex items-center justify-between">
              <div className="text-sm font-bold text-slate-900 dark:text-slate-100 font-mono tabular-nums">
                {formatEtb(viewingReceipt.amountEtb, lang)} ·{' '}
                {viewingReceipt.paymentMethod.toUpperCase()}
              </div>
              <button
                type="button"
                onClick={() => setViewingReceipt(null)}
                className="rounded-lg p-1.5 text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                aria-label="Close"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {viewingReceipt.receiptImageUrl && isSafeImageSource(viewingReceipt.receiptImageUrl) && (
              <img
                src={viewingReceipt.receiptImageUrl}
                alt="Payment receipt"
                referrerPolicy="no-referrer"
                className="max-h-[65vh] w-full rounded-lg border border-slate-200 dark:border-slate-800 object-contain bg-slate-50 dark:bg-slate-800/60"
              />
            )}

            {viewingReceipt.status === 'pending' && (
              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  disabled={verifyingId === viewingReceipt.id}
                  onClick={() => void handleVerifyAction(viewingReceipt.id, 'rejected')}
                  className="min-h-[40px] rounded-lg border border-red-200 dark:border-red-800/60 px-4 text-xs font-semibold text-red-700 dark:text-red-300 hover:bg-red-50 disabled:opacity-50 cursor-pointer"
                >
                  {lang === 'am' ? 'መልስ' : 'Reject'}
                </button>
                <button
                  type="button"
                  disabled={verifyingId === viewingReceipt.id}
                  onClick={() => void handleVerifyAction(viewingReceipt.id, 'verified')}
                  className="min-h-[40px] rounded-lg bg-[#166534] px-4 text-xs font-semibold text-white hover:bg-[#14532D] disabled:opacity-50 cursor-pointer"
                >
                  {lang === 'am' ? 'አረጋግጥ' : 'Confirm'}
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
