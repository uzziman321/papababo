import React, { useState } from 'react';
import {
  BellRing,
  CalendarDays,
  CheckCircle2,
  HeartHandshake,
  MapPin,
  Send,
  User,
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

export interface PendingEventApproval {
  id: number;
  titleEn: string;
  titleAm: string;
  description: string;
  location: string;
  startsAt: string;
  endsAt: string | null;
  createdAt: string;
  creatorName: string;
  creatorRole: string;
}

export interface PendingCampaignApproval {
  id: number;
  titleEn: string;
  titleAm: string;
  description: string;
  beneficiary: string;
  targetAmountEtb: number;
  startDate: string;
  endDate: string;
  paymentInstructions: string;
  createdAt: string;
  creatorName: string;
  creatorRole: string;
}

interface PendingApprovalModalProps {
  open: boolean;
  lang: AppLanguage;
  calendar: CalendarType;
  pendingEvents: PendingEventApproval[];
  pendingCampaigns: PendingCampaignApproval[];
  onClose: () => void;
  onResolved: (feedback?: { type: 'ok' | 'err'; text: string }) => Promise<void>;
}

type ApprovalQueueItem =
  | { kind: 'event'; item: PendingEventApproval }
  | { kind: 'campaign'; item: PendingCampaignApproval };

interface DispatchSummary {
  botConfigured?: boolean;
  eligibleRecipients?: number;
  recipientsDelivered?: number;
  lastError?: string;
}

export const PendingApprovalModal: React.FC<PendingApprovalModalProps> = ({
  open,
  lang,
  calendar,
  pendingEvents,
  pendingCampaigns,
  onClose,
  onResolved,
}) => {
  const [submitting, setSubmitting] = useState<'approve' | 'reject' | null>(null);
  const [inlineError, setInlineError] = useState<string | null>(null);

  if (!open) return null;

  const queue: ApprovalQueueItem[] = [
    ...pendingEvents.map((item) => ({ kind: 'event' as const, item })),
    ...pendingCampaigns.map((item) => ({ kind: 'campaign' as const, item })),
  ];

  if (queue.length === 0) return null;

  const current = queue[0];
  const isEvent = current.kind === 'event';

  const formatDeliveryFeedback = (
    kind: 'event' | 'campaign',
    dr: DispatchSummary | null | undefined,
  ): { type: 'ok' | 'err'; text: string } => {
    const delivered = dr?.recipientsDelivered ?? 0;
    const eligible = dr?.eligibleRecipients ?? 0;
    if (dr && dr.botConfigured && eligible === 0) {
      return {
        type: 'err',
        text:
          lang === 'am'
            ? `${kind === 'event' ? 'መርሐ ግብሩ' : 'የገቢ ማሰባሰቢያው'} ጸድቋል፣ ነገር ግን እስካሁን ስልካቸውን ከTelegram ቦት ጋር ያገናኙ ሰዎች የሉም።`
            : `${kind === 'event' ? 'Event' : 'Fundraising campaign'} approved, but 0 members/staff have linked their phone to the Telegram bot yet.`,
      };
    }
    if (dr && dr.botConfigured && delivered === 0) {
      return {
        type: 'err',
        text:
          lang === 'am'
            ? `${kind === 'event' ? 'መርሐ ግብሩ' : 'የገቢ ማሰባሰቢያው'} ጸድቋል፣ ነገር ግን ወደ Telegram መላክ አልተቻለም${dr.lastError ? ` (${dr.lastError})` : ''}።`
            : `${kind === 'event' ? 'Event' : 'Campaign'} approved, but Telegram delivery failed${dr.lastError ? ` (${dr.lastError})` : ''}.`,
      };
    }
    return {
      type: 'ok',
      text:
        lang === 'am'
          ? `${kind === 'event' ? 'መርሐ ግብሩ' : 'የገቢ ማሰባሰቢያው'} ጸድቆ በTelegram ለ${delivered} ሰዎች ተልኳል።`
          : `${kind === 'event' ? 'Event' : 'Fundraising campaign'} approved and sent on Telegram to ${delivered} recipient(s).`,
    };
  };

  const handleDecision = async (approve: boolean) => {
    setSubmitting(approve ? 'approve' : 'reject');
    setInlineError(null);
    try {
      if (current.kind === 'event') {
        const res = await authFetch(`/api/events/${current.item.id}/approval`, {
          method: 'PATCH',
          body: JSON.stringify({
            approvalStatus: approve ? 'approved' : 'rejected',
            publishToTelegram: approve,
          }),
        });
        const data = (await res.json().catch(() => ({}))) as {
          dispatchResult?: DispatchSummary | null;
          error?: string;
        };
        if (!res.ok) {
          setInlineError(data.error ?? 'Could not process event approval.');
          return;
        }
        const feedback = approve
          ? formatDeliveryFeedback('event', data.dispatchResult)
          : {
              type: 'ok' as const,
              text:
                lang === 'am'
                  ? 'መርሐ ግብሩ ውድቅ ተደርጓል (ወደ Telegram አልተላከም)።'
                  : 'Event rejected and not sent to Telegram.',
            };
        await onResolved(feedback);
      } else {
        const res = await authFetch(`/api/campaigns/${current.item.id}`, {
          method: 'PATCH',
          body: JSON.stringify({
            approvalStatus: approve ? 'approved' : 'closed',
            publishToTelegram: approve,
          }),
        });
        const data = (await res.json().catch(() => ({}))) as {
          dispatchResult?: DispatchSummary | null;
          error?: string;
        };
        if (!res.ok) {
          setInlineError(data.error ?? 'Could not process fundraising approval.');
          return;
        }
        const feedback = approve
          ? formatDeliveryFeedback('campaign', data.dispatchResult)
          : {
              type: 'ok' as const,
              text:
                lang === 'am'
                  ? 'የገቢ ማሰባሰቢያው ውድቅ ተደርጓል (ወደ Telegram አልተላከም)።'
                  : 'Fundraising campaign rejected and not sent to Telegram.',
            };
        await onResolved(feedback);
      }
    } catch (err) {
      console.error('Approval decision failed:', err);
      setInlineError(
        lang === 'am' ? 'የኔትወርክ ችግር ተከስቷል። እባክዎ እንደገና ይሞክሩ።' : 'Network error. Please try again.',
      );
    } finally {
      setSubmitting(null);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="priest-approval-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-[2px]"
    >
      <div className="w-full max-w-lg overflow-hidden rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-xl">
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/60 px-6 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#166534]/10 text-[#166534] dark:text-emerald-400">
              <BellRing className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <div className="flex items-center gap-2 text-xs font-semibold text-[#166534] dark:text-emerald-400">
                <span>
                  {lang === 'am' ? 'የመጋቤ አዕላፍ ማረጋገጫ' : 'Priest Confirmation Required'}
                </span>
                {queue.length > 1 && (
                  <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
                    · 1 / {queue.length}
                  </span>
                )}
              </div>
              <h2
                id="priest-approval-modal-title"
                className="text-base font-bold text-slate-900 dark:text-slate-100"
              >
                {isEvent
                  ? lang === 'am'
                    ? 'አዲስ መርሐ ግብር ለማጽደቅ'
                    : 'Confirm New Community Event'
                  : lang === 'am'
                    ? 'አዲስ የገቢ ማሰባሰቢያ ለማጽደቅ'
                    : 'Confirm New Fundraising Campaign'}
              </h2>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={submitting !== null}
            aria-label={lang === 'am' ? 'ዝጋ' : 'Close'}
            className="rounded-lg p-1.5 text-slate-500 dark:text-slate-400 hover:bg-slate-200/70 disabled:opacity-50 cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="max-h-[70vh] overflow-y-auto px-6 py-5 space-y-4">
          {inlineError && (
            <div
              role="alert"
              className="rounded-xl border border-red-200 dark:border-red-800/60 bg-red-50 dark:bg-red-950/40 px-4 py-3 text-xs text-red-800 dark:text-red-300"
            >
              {inlineError}
            </div>
          )}

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-800/50 p-4 space-y-3">
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-600 dark:text-slate-400">
              {isEvent ? (
                <CalendarDays className="h-4 w-4 text-[#166534] dark:text-emerald-400" aria-hidden="true" />
              ) : (
                <HeartHandshake className="h-4 w-4 text-[#166534] dark:text-emerald-400" aria-hidden="true" />
              )}
              <span>
                {isEvent
                  ? lang === 'am'
                    ? 'መርሐ ግብር'
                    : 'Community Event'
                  : lang === 'am'
                    ? 'የገቢ ማሰባሰቢያ'
                    : 'Fundraising Campaign'}
              </span>
            </div>

            <div className="text-lg font-bold text-slate-900 dark:text-slate-100">
              {lang === 'am' && current.item.titleAm
                ? current.item.titleAm
                : current.item.titleEn}
            </div>

            <div className="flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-400">
              <User className="h-3.5 w-3.5 text-slate-400 dark:text-slate-500" aria-hidden="true" />
              <span>
                {lang === 'am' ? 'ያቀረበው፦' : 'Submitted by:'}{' '}
                <strong className="font-semibold text-slate-800 dark:text-slate-200">
                  {current.item.creatorName}
                </strong>
              </span>
            </div>

            {current.kind === 'event' ? (
              <div className="space-y-1.5 border-t border-slate-200 dark:border-slate-800 pt-3 text-xs text-slate-700 dark:text-slate-300">
                <div className="flex items-center gap-2 font-mono tabular-nums">
                  <CalendarDays className="h-3.5 w-3.5 text-slate-400 dark:text-slate-500 shrink-0" aria-hidden="true" />
                  <span>
                    {formatParishDate(new Date(current.item.startsAt), calendar, lang, true)} ·{' '}
                    {formatEatTime(new Date(current.item.startsAt), lang)}
                  </span>
                </div>
                {current.item.location && (
                  <div className="flex items-center gap-2">
                    <MapPin className="h-3.5 w-3.5 text-slate-400 dark:text-slate-500 shrink-0" aria-hidden="true" />
                    <span>{current.item.location}</span>
                  </div>
                )}
                {current.item.description && (
                  <p className="whitespace-pre-line pt-1 text-sm leading-relaxed text-slate-800 dark:text-slate-200">
                    {current.item.description}
                  </p>
                )}
              </div>
            ) : (
              <div className="space-y-2 border-t border-slate-200 dark:border-slate-800 pt-3 text-xs text-slate-700 dark:text-slate-300">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span>
                    {lang === 'am' ? 'ተጠቃሚ / ዓላማ፦' : 'Beneficiary:'}{' '}
                    <strong className="text-slate-900 dark:text-slate-100">{current.item.beneficiary}</strong>
                  </span>
                  <span className="font-mono font-bold text-[#166534] dark:text-emerald-400 tabular-nums">
                    {current.item.targetAmountEtb.toLocaleString()} ETB
                  </span>
                </div>
                <div className="font-mono tabular-nums text-slate-600 dark:text-slate-400">
                  {formatParishDate(new Date(current.item.startDate), calendar, lang)} —{' '}
                  {formatParishDate(new Date(current.item.endDate), calendar, lang)}
                </div>
                {current.item.description && (
                  <p className="whitespace-pre-line text-sm leading-relaxed text-slate-800 dark:text-slate-200">
                    {current.item.description}
                  </p>
                )}
                {current.item.paymentInstructions && (
                  <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3 text-xs text-slate-700 dark:text-slate-300 whitespace-pre-line">
                    <div className="font-semibold text-slate-900 dark:text-slate-100 mb-1">
                      {lang === 'am' ? 'የክፍያ መመሪያ' : 'Payment Instructions'}
                    </div>
                    {current.item.paymentInstructions}
                  </div>
                )}
              </div>
            )}
          </div>

          <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-400">
            {lang === 'am'
              ? 'ካረጋገጡ እና ካጸደቁ በኋላ ብቻ ይህ መልእክት በTelegram ለሁሉም አባላት ይታተማል።'
              : 'Only after you confirm and approve will this post be sent to members on Telegram.'}
          </p>
        </div>

        {/* Footer Actions */}
        <div className="flex flex-col-reverse gap-2 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/60 px-6 py-4 sm:flex-row sm:items-center sm:justify-between">
          <button
            type="button"
            disabled={submitting !== null}
            onClick={onClose}
            className="min-h-[42px] rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 text-xs font-semibold text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 cursor-pointer whitespace-nowrap"
          >
            {lang === 'am' ? 'በኋላ እይ' : 'Review Later'}
          </button>

          <div className="flex flex-wrap items-center justify-end gap-2">
            <button
              type="button"
              disabled={submitting !== null}
              onClick={() => void handleDecision(false)}
              className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-lg border border-red-200 dark:border-red-800/60 bg-white dark:bg-slate-900 px-4 text-xs font-semibold text-red-700 dark:text-red-300 hover:bg-red-50 disabled:opacity-50 cursor-pointer whitespace-nowrap"
            >
              <XCircle className="h-4 w-4" aria-hidden="true" />
              <span>
                {submitting === 'reject'
                  ? '...'
                  : lang === 'am'
                    ? 'አትፍቀድ'
                    : 'Reject'}
              </span>
            </button>

            <button
              type="button"
              disabled={submitting !== null}
              onClick={() => void handleDecision(true)}
              className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-lg bg-[#166534] px-4 text-xs font-semibold text-white hover:bg-[#14532D] disabled:opacity-50 cursor-pointer whitespace-nowrap"
            >
              {submitting === 'approve' ? (
                <CheckCircle2 className="h-4 w-4 animate-pulse" aria-hidden="true" />
              ) : (
                <Send className="h-4 w-4" aria-hidden="true" />
              )}
              <span>
                {submitting === 'approve'
                  ? lang === 'am'
                    ? 'በመላክ ላይ...'
                    : 'Publishing...'
                  : lang === 'am'
                    ? 'አጽድቅና ወደ Telegram ላክ'
                    : 'Approve & Send to Telegram'}
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
