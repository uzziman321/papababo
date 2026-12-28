import React, { useEffect, useState } from 'react';
import { ArrowLeft, CalendarDays, ExternalLink, MessageCircle, Send } from 'lucide-react';
import crossLogo from '../assets/images/ethiopian_orthodox_cross_logo_1797097667817.jpg';
import type { AppLanguage } from '../lib/ethiopian-calendar.ts';

interface TelegramPortalPageProps {
  lang: AppLanguage;
  onChangeLang: (lang: AppLanguage) => void;
  onBackToSignIn: () => void;
}

export const TelegramPortalPage: React.FC<TelegramPortalPageProps> = ({
  lang,
  onChangeLang,
  onBackToSignIn,
}) => {
  const [botUsername, setBotUsername] = useState<string | null>(null);
  const [botConfigured, setBotConfigured] = useState(false);

  useEffect(() => {
    let active = true;
    fetch('/api/auth/config')
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { telegramBotConfigured?: boolean; telegramBotUsername?: string | null } | null) => {
        if (!active || !data) return;
        setBotConfigured(Boolean(data.telegramBotConfigured));
        setBotUsername(data.telegramBotUsername ?? null);
      })
      .catch(() => {
        // Non-blocking
      });
    return () => {
      active = false;
    };
  }, []);

  const botUrl = botUsername ? `https://t.me/${botUsername}` : null;

  return (
    <div className="min-h-screen bg-[#F8FAFC] dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex flex-col">
      {/* Matching App Top Header */}
      <header className="sticky top-0 z-30 border-b border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-slate-900/95 backdrop-blur-sm">
        <div className="mx-auto flex h-14 max-w-6xl items-center justify-between gap-4 px-4 sm:px-6">
          <div className="flex min-w-0 items-center gap-2.5">
            <img
              src={crossLogo}
              alt="Ethiopian Orthodox Cross"
              referrerPolicy="no-referrer"
              className="h-9 w-9 rounded-lg object-cover shrink-0"
            />
            <span className="truncate text-base font-bold text-slate-900 dark:text-slate-100 whitespace-nowrap">
              መጋቤ አእላፍ
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => onChangeLang(lang === 'en' ? 'am' : 'en')}
              className="min-h-[40px] rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3 text-xs font-semibold text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800/70 whitespace-nowrap cursor-pointer"
            >
              {lang === 'en' ? 'አማርኛ' : 'English'}
            </button>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="mx-auto flex w-full max-w-6xl flex-1 items-center px-4 py-10 sm:px-6 sm:py-14">
        <div className="grid w-full grid-cols-1 gap-8 lg:grid-cols-12 lg:items-center lg:gap-12">
          <div className="lg:col-span-6 space-y-5">
            <h1 className="text-3xl font-extrabold tracking-tight text-slate-900 dark:text-slate-100 sm:text-4xl leading-snug">
              {lang === 'am' ? 'የንስሐ ልጆች Telegram አገልግሎት' : 'Spiritual Children Telegram Portal'}
            </h1>
            <p className="max-w-md text-sm leading-relaxed text-slate-600 dark:text-slate-400">
              {lang === 'am'
                ? 'ምእመናን ወደ መተግበሪያው መግባት ሳያስፈልጋቸው መርሐ ግብራትን ለማየት፣ ለመውደድ፣ አስተያየት ለመስጠት እና ከመጋቤ አእላፍ ወይም ከአስተባባሪ ጋር በግል ለመገናኘት በTelegram ቦት ይገለገላሉ።'
                : 'Members connect directly through Telegram—no app login needed—to view, like, and comment on event posts, confirm calls, and message Megabe Aelaf or an Organizer privately.'}
            </p>
            <div>
              <button
                type="button"
                onClick={onBackToSignIn}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 text-xs font-semibold text-[#166534] dark:text-emerald-400 hover:bg-slate-50 dark:hover:bg-slate-800/70 cursor-pointer"
              >
                <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                <span>
                  {lang === 'am' ? 'ወደ አገልጋዮች መግቢያ ተመለስ' : 'Back to Staff Sign In'}
                </span>
              </button>
            </div>
          </div>

          <div className="lg:col-span-6 lg:flex lg:justify-end">
            <div className="w-full max-w-[440px] rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-6 py-7 sm:px-8 sm:py-9 space-y-6">
              <div>
                <h2 className="text-xl font-bold text-slate-900 dark:text-slate-100">
                  {lang === 'am' ? 'በTelegram ይቀጥሉ' : 'Continue on Telegram'}
                </h2>
                <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-400">
                  {botUsername
                    ? lang === 'am'
                      ? `የደብሩን ቦት (@${botUsername}) ከፍተው /start ይጫኑ`
                      : `Open @${botUsername} on Telegram and tap /start`
                    : lang === 'am'
                      ? 'የደብሩ የTelegram ቦት ሲገናኝ እዚህ በቀጥታ ይከፈታል።'
                      : 'Once the parish Telegram bot is connected, tap below to open it directly.'}
                </p>
              </div>

              {botUrl ? (
                <a
                  href={botUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="relative flex min-h-[50px] w-full items-center justify-center rounded-xl bg-[#166534] px-5 py-3 text-sm font-semibold text-white transition-colors hover:bg-[#14532D]"
                >
                  <span className="absolute left-3.5 flex h-7 w-7 items-center justify-center rounded-full bg-white dark:bg-slate-900 text-[#166534] dark:text-emerald-400">
                    <Send className="h-3.5 w-3.5" aria-hidden="true" />
                  </span>
                  <span className="inline-flex items-center gap-1.5 pl-6">
                    <span>
                      {lang === 'am' ? 'በTelegram ይክፈቱ' : 'Open in Telegram'}
                    </span>
                    <ExternalLink className="h-3.5 w-3.5 opacity-80" aria-hidden="true" />
                  </span>
                </a>
              ) : (
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60 px-4 py-3 text-xs text-slate-600 dark:text-slate-400">
                  {botConfigured
                    ? lang === 'am'
                      ? 'ቦቱ እየተገናኘ ነው...'
                      : 'Bot is connecting...'
                    : lang === 'am'
                      ? 'አስተዳዳሪው TELEGRAM_BOT_TOKEN ሲያገናኝ የTelegram ቦት አዝራሩ እዚህ ይበራል።'
                      : 'Ask the Parish Admin to connect TELEGRAM_BOT_TOKEN to activate the direct bot button.'}
                </div>
              )}

              <div className="border-t border-slate-100 dark:border-slate-800/80 pt-5 space-y-2.5 text-xs text-slate-600 dark:text-slate-400">
                <div className="flex items-center gap-2.5">
                  <CalendarDays className="h-4 w-4 text-[#166534] dark:text-emerald-400 shrink-0" aria-hidden="true" />
                  <span>
                    {lang === 'am'
                      ? 'መርሐ ግብራትን ይመልከቱ፣ ይውደዱ (Like) እና አስተያየት ይስጡ'
                      : 'View event posts, like, comment, and RSVP'}
                  </span>
                </div>
                <div className="flex items-center gap-2.5">
                  <MessageCircle className="h-4 w-4 text-[#166534] dark:text-emerald-400 shrink-0" aria-hidden="true" />
                  <span>
                    {lang === 'am'
                      ? 'ከመጋቤ አእላፍ ወይም ከአስተባባሪ ጋር በግል ይነጋገሩ'
                      : 'Send private 1-to-1 messages to Megabe Aelaf or an Organizer'}
                  </span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </main>
    </div>
  );
};
