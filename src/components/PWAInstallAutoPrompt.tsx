import React, { useEffect, useState } from 'react';
import { Download, Share, Smartphone, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall.ts';
import type { AppLanguage } from '../lib/ethiopian-calendar.ts';

interface PWAInstallAutoPromptProps {
  lang: AppLanguage;
}

const SESSION_DISMISS_KEY = 'megabe_pwa_prompt_dismissed_v1';

export const PWAInstallAutoPrompt: React.FC<PWAInstallAutoPromptProps> = ({ lang }) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [dismissed, setDismissed] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    try {
      return window.sessionStorage.getItem(SESSION_DISMISS_KEY) === '1';
    } catch {
      return false;
    }
  });
  const [readyToShowFallback, setReadyToShowFallback] = useState(false);
  const [installing, setInstalling] = useState(false);

  // Brief grace window so Chromium's beforeinstallprompt can arrive first before showing fallback guide
  useEffect(() => {
    if (isInstalled || dismissed || isInstallable || isIOS) return;
    const timer = window.setTimeout(() => {
      setReadyToShowFallback(true);
    }, 600);
    return () => window.clearTimeout(timer);
  }, [isInstalled, dismissed, isInstallable, isIOS]);

  const handleDismiss = () => {
    setDismissed(true);
    try {
      window.sessionStorage.setItem(SESSION_DISMISS_KEY, '1');
    } catch {
      // Ignore storage errors in private browsing
    }
  };

  const handleInstallClick = async () => {
    setInstalling(true);
    try {
      const outcome = await install();
      if (outcome === 'accepted' || outcome === 'dismissed') {
        handleDismiss();
      }
    } finally {
      setInstalling(false);
    }
  };

  if (isInstalled || dismissed) {
    return null;
  }

  const shouldOpen = isInstallable || isIOS || readyToShowFallback;
  if (!shouldOpen) {
    return null;
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="pwa-auto-install-title"
      className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/55 p-4 backdrop-blur-xs sm:items-center"
    >
      <div className="w-full max-w-md rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 shadow-2xl space-y-5">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3.5">
            <img
              src="/pwa-192x192.png"
              alt="መጋቤ አእላፍ"
              className="h-12 w-12 rounded-xl border border-slate-200 dark:border-slate-800 object-cover shrink-0"
            />
            <div>
              <h2 id="pwa-auto-install-title" className="text-base font-bold text-slate-900 dark:text-slate-100">
                {lang === 'am' ? 'መጋቤ አእላፍን ይጫኑ' : 'Install መጋቤ አእላፍ App'}
              </h2>
              <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400">
                {lang === 'am'
                  ? 'በስልክዎ ወይም ኮምፒውተርዎ ላይ በቀጥታ ለመጠቀም መተግበሪያውን ይጫኑ።'
                  : 'Install the app on your phone or computer for fast, one-tap access.'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={handleDismiss}
            aria-label={lang === 'am' ? 'ዝጋ' : 'Close'}
            className="rounded-lg p-1.5 text-slate-400 dark:text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-700 cursor-pointer"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {isInstallable ? (
          <div className="flex flex-col gap-2.5 sm:flex-row">
            <button
              type="button"
              disabled={installing}
              onClick={() => void handleInstallClick()}
              className="inline-flex min-h-[46px] flex-1 items-center justify-center gap-2 rounded-xl bg-[#166534] px-4 text-sm font-semibold text-white transition-colors hover:bg-[#14532D] disabled:opacity-60 cursor-pointer"
            >
              <Download className="h-4 w-4" aria-hidden="true" />
              <span>
                {installing
                  ? lang === 'am'
                    ? 'በመጫን ላይ...'
                    : 'Installing...'
                  : lang === 'am'
                    ? 'መተግበሪያውን አሁን ይጫኑ'
                    : 'Install App Now'}
              </span>
            </button>
            <button
              type="button"
              onClick={handleDismiss}
              className="min-h-[46px] rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 text-sm font-semibold text-slate-700 dark:text-slate-300 transition-colors hover:bg-slate-50 dark:hover:bg-slate-800/70 cursor-pointer"
            >
              {lang === 'am' ? 'በኋላ' : 'Not Now'}
            </button>
          </div>
        ) : isIOS ? (
          <div className="space-y-4">
            <ol className="space-y-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60 p-3.5 text-xs leading-relaxed text-slate-700 dark:text-slate-300">
              <li className="flex items-start gap-2">
                <Share className="mt-0.5 h-4 w-4 shrink-0 text-[#166534] dark:text-emerald-400" aria-hidden="true" />
                <span>
                  {lang === 'am' ? (
                    <>
                      1. በSafari ታችኛው አሞሌ ላይ <strong>Share</strong> የሚለውን ይጫኑ።
                    </>
                  ) : (
                    <>
                      1. Tap the <strong>Share</strong> button in your Safari toolbar.
                    </>
                  )}
                </span>
              </li>
              <li className="flex items-start gap-2">
                <Smartphone className="mt-0.5 h-4 w-4 shrink-0 text-[#166534] dark:text-emerald-400" aria-hidden="true" />
                <span>
                  {lang === 'am' ? (
                    <>
                      2. ወደ ታች ይውረዱና <strong>Add to Home Screen</strong> የሚለውን ይምረጡ።
                    </>
                  ) : (
                    <>
                      2. Scroll down and tap <strong>Add to Home Screen</strong>.
                    </>
                  )}
                </span>
              </li>
            </ol>
            <button
              type="button"
              onClick={handleDismiss}
              className="min-h-[44px] w-full rounded-xl bg-[#166534] text-sm font-semibold text-white transition-colors hover:bg-[#14532D] cursor-pointer"
            >
              {lang === 'am' ? 'እሺ፣ ቀጥል' : 'Got It'}
            </button>
          </div>
        ) : (
          <div className="space-y-4">
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60 p-3.5 text-xs leading-relaxed text-slate-700 dark:text-slate-300">
              {lang === 'am' ? (
                <>
                  በብራውዘርዎ የአድራሻ አሞሌ ወይም ሜኑ (⋮) ውስጥ <strong>Install App</strong> ወይም{' '}
                  <strong>Add to Home Screen</strong> የሚለውን ይጫኑ።
                </>
              ) : (
                <>
                  Open your browser menu (⋮) or address bar install icon and choose{' '}
                  <strong>Install App</strong> or <strong>Add to Home Screen</strong>.
                </>
              )}
            </div>
            <button
              type="button"
              onClick={handleDismiss}
              className="min-h-[44px] w-full rounded-xl bg-[#166534] text-sm font-semibold text-white transition-colors hover:bg-[#14532D] cursor-pointer"
            >
              {lang === 'am' ? 'እሺ፣ ቀጥል' : 'Continue to App'}
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
