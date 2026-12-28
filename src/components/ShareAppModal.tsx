import React, { useEffect, useState } from 'react';
import { Check, Copy, ExternalLink, Send, Share2, X } from 'lucide-react';
import type { AppLanguage } from '../lib/ethiopian-calendar.ts';

interface ShareAppModalProps {
  open: boolean;
  lang: AppLanguage;
  telegramBotUsername?: string | null;
  onClose: () => void;
}

export function ShareAppModal({
  open,
  lang,
  telegramBotUsername,
  onClose,
}: ShareAppModalProps) {
  const [copiedKey, setCopiedKey] = useState<'app' | 'telegram' | 'invite' | null>(null);
  const [shareFeedback, setShareFeedback] = useState<string | null>(null);

  const appUrl =
    typeof window !== 'undefined' ? window.location.origin : '';
  const botHandle = (telegramBotUsername || 'Israeltco_bot').replace(/^@/, '');
  const telegramUrl = `https://t.me/${botHandle}`;

  const inviteText =
    lang === 'am'
      ? `መጋቤ አእላፍ — የደብር እና የንስሐ ልጆች ማስተባበሪያ መተግበሪያ\n\n• ለምእመናን (በTelegram)፦ ${telegramUrl}\n• ለአገልጋዮች (መተግበሪያ)፦ ${appUrl}`
      : `መጋቤ አእላፍ — Church Community & Pastoral Care\n\n• For Members (Telegram Bot): ${telegramUrl}\n• For Staff (Web / Mobile App): ${appUrl}`;

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const canNativeShare =
    typeof navigator !== 'undefined' && typeof navigator.share === 'function';

  const copyText = async (key: 'app' | 'telegram' | 'invite', value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      setShareFeedback(null);
      window.setTimeout(() => {
        setCopiedKey((prev) => (prev === key ? null : prev));
      }, 2200);
    } catch {
      setShareFeedback(
        lang === 'am'
          ? 'መቅዳት አልተቻለም — እባክዎ ሊንኩን መርጠው ይቅዱ።'
          : 'Could not copy automatically — please select and copy the link.',
      );
    }
  };

  const handleNativeShare = async () => {
    if (!canNativeShare) return;
    try {
      await navigator.share({
        title: 'መጋቤ አእላፍ',
        text: inviteText,
        url: appUrl,
      });
      setShareFeedback(
        lang === 'am' ? 'በተሳካ ሁኔታ ተጋርቷል።' : 'Shared successfully.',
      );
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') return;
      setShareFeedback(
        lang === 'am'
          ? 'ቀጥታ ማጋራት አልተቻለም — ከታች ያሉትን የቅጂ አዝራሮች ይጠቀሙ።'
          : 'Direct share unavailable — use the copy buttons below.',
      );
    }
  };

  const telegramShareHref = `https://t.me/share/url?url=${encodeURIComponent(appUrl)}&text=${encodeURIComponent(inviteText)}`;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="share-app-title"
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 shadow-xl"
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2
              id="share-app-title"
              className="text-base font-bold text-slate-900 dark:text-slate-100"
            >
              {lang === 'am' ? 'መተግበሪያውን ያጋሩ' : 'Share መጋቤ አእላፍ'}
            </h2>
            <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
              {lang === 'am'
                ? 'ለአገልጋዮች የመተግበሪያውን ሊንክ፣ ለምእመናን ደግሞ የTelegram ቦት ሊንኩን ያጋሩ።'
                : 'Share the app link with staff or the Telegram bot link with parish members.'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={lang === 'am' ? 'ዝጋ' : 'Close'}
            className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="mt-5 space-y-4">
          {/* Primary Action: Native Device Share or Telegram Share */}
          <div className="flex flex-wrap gap-2">
            {canNativeShare && (
              <button
                type="button"
                onClick={handleNativeShare}
                className="inline-flex min-h-[42px] flex-1 items-center justify-center gap-2 rounded-lg bg-[#166534] dark:bg-emerald-700 px-4 text-xs font-semibold text-white hover:bg-[#14532D] dark:hover:bg-emerald-600 transition-colors cursor-pointer"
              >
                <Share2 className="h-4 w-4" aria-hidden="true" />
                <span>{lang === 'am' ? 'በስልክ / መተግበሪያ አጋራ' : 'Share via Device'}</span>
              </button>
            )}
            <a
              href={telegramShareHref}
              target="_blank"
              rel="noopener noreferrer"
              className={`inline-flex min-h-[42px] items-center justify-center gap-2 rounded-lg border px-4 text-xs font-semibold transition-colors ${
                canNativeShare
                  ? 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-700'
                  : 'flex-1 border-transparent bg-[#166534] dark:bg-emerald-700 text-white hover:bg-[#14532D] dark:hover:bg-emerald-600'
              }`}
            >
              <Send className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{lang === 'am' ? 'በTelegram አጋራ' : 'Share on Telegram'}</span>
              <ExternalLink className="h-3 w-3 opacity-70" aria-hidden="true" />
            </a>
          </div>

          {/* Staff App URL */}
          <div className="border-t border-slate-100 dark:border-slate-800 pt-4">
            <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
              {lang === 'am' ? 'የመተግበሪያው ሊንክ (ለአገልጋዮች)' : 'App Link (Staff Web & Mobile)'}
            </div>
            <div className="mt-1.5 flex items-center gap-2">
              <input
                type="text"
                readOnly
                value={appUrl}
                onFocus={(e) => e.currentTarget.select()}
                className="min-h-[40px] w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 px-3 font-mono text-xs text-slate-800 dark:text-slate-200 focus:outline-none"
              />
              <button
                type="button"
                onClick={() => copyText('app', appUrl)}
                className="inline-flex min-h-[40px] shrink-0 items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 text-xs font-semibold text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-700 cursor-pointer"
              >
                {copiedKey === 'app' ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-[#166534] dark:text-emerald-400" aria-hidden="true" />
                    <span className="text-[#166534] dark:text-emerald-400">
                      {lang === 'am' ? 'ተቀድቷል' : 'Copied'}
                    </span>
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{lang === 'am' ? 'ቅዳ' : 'Copy'}</span>
                  </>
                )}
              </button>
            </div>
          </div>

          {/* Telegram Bot Link for Members */}
          <div>
            <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
              {lang === 'am' ? 'የTelegram ቦት ሊንክ (ለምእመናን)' : 'Telegram Bot Link (For Members)'}
            </div>
            <div className="mt-1.5 flex items-center gap-2">
              <input
                type="text"
                readOnly
                value={telegramUrl}
                onFocus={(e) => e.currentTarget.select()}
                className="min-h-[40px] w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 px-3 font-mono text-xs text-slate-800 dark:text-slate-200 focus:outline-none"
              />
              <button
                type="button"
                onClick={() => copyText('telegram', telegramUrl)}
                className="inline-flex min-h-[40px] shrink-0 items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 text-xs font-semibold text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-700 cursor-pointer"
              >
                {copiedKey === 'telegram' ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-[#166534] dark:text-emerald-400" aria-hidden="true" />
                    <span className="text-[#166534] dark:text-emerald-400">
                      {lang === 'am' ? 'ተቀድቷል' : 'Copied'}
                    </span>
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{lang === 'am' ? 'ቅዳ' : 'Copy'}</span>
                  </>
                )}
              </button>
            </div>
          </div>

          {/* Copy Full Invite Message */}
          <button
            type="button"
            onClick={() => copyText('invite', inviteText)}
            className="flex min-h-[40px] w-full items-center justify-center gap-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 px-3 text-xs font-semibold text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
          >
            {copiedKey === 'invite' ? (
              <>
                <Check className="h-3.5 w-3.5 text-[#166534] dark:text-emerald-400" aria-hidden="true" />
                <span className="text-[#166534] dark:text-emerald-400">
                  {lang === 'am' ? 'የግብዣ መልእክቱ ተቀድቷል' : 'Invitation message copied'}
                </span>
              </>
            ) : (
              <>
                <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                <span>
                  {lang === 'am'
                    ? 'ሙሉ የግብዣ መልእክት ቅዳ (መተግበሪያ + Telegram)'
                    : 'Copy Full Invite Message (App + Telegram)'}
                </span>
              </>
            )}
          </button>

          {shareFeedback && (
            <p className="text-xs text-slate-600 dark:text-slate-400">{shareFeedback}</p>
          )}
        </div>
      </div>
    </div>
  );
}
