import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  KeyRound,
  Monitor,
  Moon,
  PlusSquare,
  Send,
  Share,
  Share2,
  Smartphone,
  Sun,
} from 'lucide-react';
import crossLogo from '../assets/images/ethiopian_orthodox_cross_logo_1797097667817.jpg';
import {
  formatEatTime,
  formatParishDate,
  type AppLanguage,
} from '../lib/ethiopian-calendar.ts';
import type { AppTheme } from '../lib/theme.ts';
import { usePWAInstall } from '../hooks/usePWAInstall.ts';
import { PWAInstallButton } from './PWAInstallButton.tsx';

const LOGIN_VIEW_STORAGE_KEY = 'megabe_aelaf_login_view_v1';

type LoginViewMode = 'mobile' | 'desktop';

function detectInitialLoginViewMode(): LoginViewMode {
  if (typeof window === 'undefined') return 'desktop';
  try {
    const saved = window.localStorage.getItem(LOGIN_VIEW_STORAGE_KEY);
    if (saved === 'mobile' || saved === 'desktop') return saved;
  } catch {
    // Ignore storage errors in private browsing
  }
  const ua = window.navigator.userAgent.toLowerCase();
  const isAppleTouch =
    /iphone|ipad|ipod/.test(ua) ||
    (window.navigator.platform === 'MacIntel' && (window.navigator.maxTouchPoints ?? 0) > 1);
  if (isAppleTouch || window.innerWidth < 768) {
    return 'mobile';
  }
  return 'desktop';
}

interface SignInScreenProps {
  lang: AppLanguage;
  theme?: AppTheme;
  onToggleTheme?: () => void;
  onOpenShare?: () => void;
  onChangeLang: (lang: AppLanguage) => void;
  onPhoneLoginSuccess: (sessionToken: string) => Promise<void>;
  onOpenTelegramPage?: () => void;
}

export const SignInScreen: React.FC<SignInScreenProps> = ({
  lang,
  theme = 'light',
  onToggleTheme,
  onOpenShare,
  onChangeLang,
  onPhoneLoginSuccess,
  onOpenTelegramPage,
}) => {
  const { isIOS, isInstalled } = usePWAInstall();
  const [viewMode, setViewMode] = useState<LoginViewMode>(() => detectInitialLoginViewMode());
  const [showAppleGuide, setShowAppleGuide] = useState<boolean>(() => isIOS && !isInstalled);
  const [botUsername, setBotUsername] = useState<string | null>(null);
  const [now, setNow] = useState<Date>(() => new Date());

  const [phoneInput, setPhoneInput] = useState('');
  const [canonicalPhone, setCanonicalPhone] = useState('');
  const [otpStep, setOtpStep] = useState<'enter_phone' | 'enter_code'>('enter_phone');
  const [otpCode, setOtpCode] = useState('');
  const [phoneLoading, setPhoneLoading] = useState(false);
  const [phoneError, setPhoneError] = useState<string | null>(null);
  const [phoneInfo, setPhoneInfo] = useState<string | null>(null);
  const [showTelegramLinkCta, setShowTelegramLinkCta] = useState(false);

  const isMobileView = viewMode === 'mobile';

  const toggleViewMode = () => {
    setViewMode((prev) => {
      const next: LoginViewMode = prev === 'mobile' ? 'desktop' : 'mobile';
      try {
        window.localStorage.setItem(LOGIN_VIEW_STORAGE_KEY, next);
      } catch {
        // Ignore storage errors in private browsing
      }
      return next;
    });
  };

  useEffect(() => {
    const tick = () => setNow(new Date());
    const intervalId = window.setInterval(tick, 30_000);
    return () => window.clearInterval(intervalId);
  }, []);

  useEffect(() => {
    if (isIOS && !isInstalled) {
      setShowAppleGuide(true);
    }
  }, [isIOS, isInstalled]);

  useEffect(() => {
    let active = true;
    fetch('/api/auth/config')
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { telegramBotUsername?: string | null } | null) => {
        if (active && data?.telegramBotUsername) {
          setBotUsername(data.telegramBotUsername);
        }
      })
      .catch(() => {
        // Non-blocking config lookup
      });
    return () => {
      active = false;
    };
  }, []);

  const handleRequestCode = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    setPhoneError(null);
    setPhoneInfo(null);
    setShowTelegramLinkCta(false);

    const targetPhone = phoneInput.trim();
    if (!targetPhone) {
      setPhoneError(
        lang === 'am'
          ? 'እባክዎ የተመዘገበ የሞባይል ስልክ ቁጥርዎን ያስገቡ (ለምሳሌ 0911223344)።'
          : 'Please enter your registered mobile phone number (e.g. 0911223344).',
      );
      return;
    }

    setPhoneLoading(true);
    try {
      const res = await fetch('/api/auth/phone/request-code', {
        method: 'POST',
        credentials: 'same-origin',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'fetch',
        },
        body: JSON.stringify({ phone: targetPhone }),
      });
      const rawText = await res.text();
      let data: {
        ok?: boolean;
        trustedDeviceLogin?: boolean;
        sessionToken?: string;
        canonicalPhone?: string;
        botUsername?: string | null;
        needsTelegramLink?: boolean;
        memberTelegramOnly?: boolean;
        error?: string;
      } = {};
      try {
        data = rawText ? (JSON.parse(rawText) as typeof data) : {};
      } catch {
        data = { error: rawText || `HTTP ${res.status} ${res.statusText}` };
      }
      if (data.botUsername) {
        setBotUsername(data.botUsername);
      }
      if (!res.ok) {
        if (data.memberTelegramOnly) {
          setPhoneError(
            lang === 'am'
              ? 'በአባላት ክፍል የተመዘገቡ ምእመናን የሚጠቀሙት የTelegram ቦቱን ብቻ ነው። ወደዚህ ገጽ መግባት የሚችሉት በአስተዳዳሪ ገጽ የተመዘገቡ አገልጋዮች ብቻ ናቸው።'
              : data.error ||
                  'Members in the Members section are restricted to Telegram only. Only staff registered on the Admin page can log in here.',
          );
          setShowTelegramLinkCta(true);
          return;
        }
        setPhoneError(data.error || `Request failed (HTTP ${res.status})`);
        if (data.needsTelegramLink) {
          setShowTelegramLinkCta(true);
        }
        return;
      }

      if (data.trustedDeviceLogin && data.sessionToken) {
        await onPhoneLoginSuccess(data.sessionToken);
        return;
      }

      setCanonicalPhone(data.canonicalPhone ?? targetPhone);
      setOtpCode('');
      setOtpStep('enter_code');
      setPhoneInfo(
        lang === 'am'
          ? 'ባለ 6 አሃዝ የመግቢያ ኮድ ወደ Telegram መልእክትዎ ተልኳል (በዚህ ስልክ ለመጀመሪያ ጊዜ ብቻ)።'
          : 'A 6-digit login code was sent to your Telegram chat (only needed the first time on this device).',
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setPhoneError(msg);
    } finally {
      setPhoneLoading(false);
    }
  };

  const handleVerifyCode = async (e: React.FormEvent) => {
    e.preventDefault();
    setPhoneError(null);
    const cleaned = otpCode.replace(/\D/g, '');
    if (cleaned.length !== 6) {
      setPhoneError(
        lang === 'am'
          ? 'እባክዎ በTelegram የደረሰዎትን ባለ 6 አሃዝ ኮድ ያስገቡ።'
          : 'Please enter the 6-digit code sent to your Telegram.',
      );
      return;
    }

    setPhoneLoading(true);
    try {
      const res = await fetch('/api/auth/phone/verify-code', {
        method: 'POST',
        credentials: 'same-origin',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'fetch',
        },
        body: JSON.stringify({
          phone: canonicalPhone || phoneInput.trim(),
          code: cleaned,
        }),
      });
      const rawText = await res.text();
      let data: {
        sessionToken?: string;
        error?: string;
      } = {};
      try {
        data = rawText ? (JSON.parse(rawText) as typeof data) : {};
      } catch {
        data = { error: rawText || `HTTP ${res.status} ${res.statusText}` };
      }
      if (!res.ok || !data.sessionToken) {
        setPhoneError(data.error ?? 'Invalid or expired login code.');
        return;
      }

      await onPhoneLoginSuccess(data.sessionToken);
    } catch {
      setPhoneError(
        lang === 'am'
          ? 'የኔትወርክ ችግር ተከስቷል። እባክዎ እንደገና ይሞክሩ።'
          : 'Network error while verifying code. Please try again.',
      );
    } finally {
      setPhoneLoading(false);
    }
  };

  const telegramBotUrl = botUsername ? `https://t.me/${botUsername}` : null;

  const signInCard = (
    <div
      className={`w-full rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 ${
        isMobileView ? 'max-w-[420px] px-5 py-6 shadow-sm' : 'max-w-[440px] px-6 py-7 sm:px-8 sm:py-9'
      }`}
    >
      <h2 className="text-xl font-bold text-slate-900 dark:text-slate-100">
        {lang === 'am' ? 'ይግቡ' : 'Sign In'}
      </h2>
      <p className="mt-1.5 text-sm leading-relaxed text-slate-600 dark:text-slate-400">
        {lang === 'am'
          ? 'በአስተዳዳሪ ገጽ የተመዘገቡ አገልጋዮች ብቻ በስልክ ቁጥራቸው ይገባሉ። አባላት Telegram ብቻ ይጠቀማሉ።'
          : 'For staff registered on the Admin page only. Members use Telegram exclusively.'}
      </p>

      <div className="mt-5 space-y-4">
        {phoneError && (
          <div
            role="alert"
            className="rounded-xl border border-red-200 dark:border-red-800/60 bg-red-50 dark:bg-red-950/40 px-4 py-3 text-xs leading-relaxed text-red-800 dark:text-red-300 space-y-2"
          >
            <p>{phoneError}</p>
            {showTelegramLinkCta && telegramBotUrl && (
              <a
                href={telegramBotUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 font-semibold text-[#166534] dark:text-emerald-400 hover:underline touch-manipulation"
              >
                <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                <span>
                  {lang === 'am'
                    ? `የTelegram ቦቱን ይክፈቱ (@${botUsername})`
                    : `Open Telegram Bot (@${botUsername})`}
                </span>
              </a>
            )}
          </div>
        )}

        {phoneInfo && (
          <div className="rounded-xl border border-emerald-200 dark:border-emerald-800/60 bg-emerald-50 dark:bg-emerald-950/50 px-4 py-3 text-xs leading-relaxed text-emerald-900 dark:text-emerald-200">
            {phoneInfo}
          </div>
        )}

        {otpStep === 'enter_phone' ? (
          <form onSubmit={handleRequestCode} className="space-y-4">
            <div>
              <label
                htmlFor="staff-phone-input"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                {lang === 'am' ? 'የሞባይል ስልክ ቁጥር' : 'Mobile Phone Number'}
              </label>
              <input
                id="staff-phone-input"
                type="tel"
                inputMode="tel"
                autoComplete="tel"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                enterKeyHint="go"
                required
                value={phoneInput}
                onChange={(e) => setPhoneInput(e.target.value)}
                placeholder="0911 22 33 44"
                className="mt-1.5 min-h-[50px] w-full appearance-none rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 font-mono text-base text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:border-[#166534] dark:focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-[#166534]/15"
              />
            </div>

            <button
              type="submit"
              disabled={phoneLoading}
              className="relative flex min-h-[52px] w-full items-center justify-center rounded-xl bg-[#166534] px-5 py-3 text-[15px] font-semibold text-white transition-colors hover:bg-[#14532D] active:scale-[0.99] disabled:opacity-60 cursor-pointer touch-manipulation"
            >
              <span className="absolute left-3.5 flex h-7 w-7 items-center justify-center rounded-full bg-white dark:bg-slate-900 text-[#166534] dark:text-emerald-400">
                <Smartphone className="h-3.5 w-3.5" aria-hidden="true" />
              </span>
              <span className="pl-7">
                {phoneLoading
                  ? lang === 'am'
                    ? 'በመግባት ላይ...'
                    : 'Signing in...'
                  : lang === 'am'
                    ? 'ይግቡ'
                    : 'Sign In'}
              </span>
            </button>

            <p className="text-center text-xs leading-relaxed text-slate-500 dark:text-slate-400">
              {lang === 'am'
                ? 'ባለ 6 አሃዝ የTelegram ኮድ የሚጠየቀው በዚህ መሣሪያ ለመጀመሪያ ጊዜ ሲገቡ ብቻ ነው።'
                : 'A 6-digit Telegram code is only required the first time you sign in on this device.'}
            </p>

            {telegramBotUrl && (
              <div className="pt-0.5 text-center">
                <a
                  href={telegramBotUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-lg px-2 text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-[#166534] dark:hover:text-emerald-400 hover:underline touch-manipulation"
                >
                  <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>
                    {lang === 'am'
                      ? `መጀመሪያ ስልክዎን በ@${botUsername} ያገናኙ`
                      : `First time? Link your phone on @${botUsername}`}
                  </span>
                </a>
              </div>
            )}
          </form>
        ) : (
          <form onSubmit={handleVerifyCode} className="space-y-4">
            <div className="flex items-center justify-between text-xs text-slate-600 dark:text-slate-400">
              <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                {canonicalPhone || phoneInput}
              </span>
              <button
                type="button"
                onClick={() => {
                  setOtpStep('enter_phone');
                  setPhoneError(null);
                  setPhoneInfo(null);
                }}
                className="inline-flex min-h-[36px] items-center gap-1 font-semibold text-[#166534] dark:text-emerald-400 hover:underline cursor-pointer touch-manipulation"
              >
                <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{lang === 'am' ? 'ቁጥር ቀይር' : 'Change'}</span>
              </button>
            </div>

            <div>
              <label
                htmlFor="staff-otp-input"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                {lang === 'am' ? 'ባለ 6 አሃዝ የTelegram ኮድ' : '6-Digit Telegram Code'}
              </label>
              <input
                id="staff-otp-input"
                type="text"
                inputMode="numeric"
                pattern="[0-9]*"
                autoComplete="one-time-code"
                enterKeyHint="done"
                maxLength={6}
                required
                value={otpCode}
                onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                placeholder="000000"
                className="mt-1.5 min-h-[54px] w-full appearance-none rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-4 text-center font-mono text-2xl font-bold tracking-[0.35em] text-slate-900 dark:text-slate-100 placeholder:text-slate-300 dark:placeholder:text-slate-600 focus:border-[#166534] dark:focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-[#166534]/15"
              />
            </div>

            <button
              type="submit"
              disabled={phoneLoading || otpCode.length !== 6}
              className="relative flex min-h-[52px] w-full items-center justify-center rounded-xl bg-[#166534] px-5 py-3 text-[15px] font-semibold text-white transition-colors hover:bg-[#14532D] active:scale-[0.99] disabled:opacity-60 cursor-pointer touch-manipulation"
            >
              <span className="absolute left-3.5 flex h-7 w-7 items-center justify-center rounded-full bg-white dark:bg-slate-900 text-[#166534] dark:text-emerald-400">
                <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
              </span>
              <span className="pl-7">
                {phoneLoading
                  ? lang === 'am'
                    ? 'በማረጋገጥ ላይ...'
                    : 'Verifying...'
                  : lang === 'am'
                    ? 'አረጋግጠው ይግቡ'
                    : 'Verify & Sign In'}
              </span>
            </button>

            <div className="text-center">
              <button
                type="button"
                disabled={phoneLoading}
                onClick={() => void handleRequestCode()}
                className="min-h-[40px] px-3 text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-[#166534] dark:hover:text-emerald-400 hover:underline disabled:opacity-50 cursor-pointer touch-manipulation"
              >
                {lang === 'am' ? 'ኮዱን እንደገና ይላኩ' : 'Resend code'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );

  return (
    <div className="min-h-[100dvh] bg-[#F8FAFC] dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex flex-col overflow-x-clip">
      {/* Matching App Top Header (Safe-Area Aware for iPhone / iPad) */}
      <header className="sticky top-0 z-30 pt-safe border-b border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-slate-900/95 backdrop-blur-sm">
        <div className="mx-auto flex h-14 max-w-6xl items-center justify-between gap-2 px-3 sm:px-6 px-safe">
          <div className="flex min-w-0 items-center gap-2">
            <img
              src={crossLogo}
              alt="Ethiopian Orthodox Cross"
              referrerPolicy="no-referrer"
              className="h-8 w-8 sm:h-9 sm:w-9 rounded-lg object-cover shrink-0"
            />
            <span className="truncate text-sm sm:text-base font-bold text-slate-900 dark:text-slate-100 whitespace-nowrap">
              መጋቤ አእላፍ
            </span>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <div className="hidden sm:block">
              <PWAInstallButton lang={lang} />
            </div>
            <button
              type="button"
              onClick={toggleViewMode}
              aria-pressed={isMobileView}
              aria-label={
                isMobileView
                  ? lang === 'am'
                    ? 'የኮምፒውተር እይታ'
                    : 'Desktop View'
                  : lang === 'am'
                    ? 'የሞባይል እይታ'
                    : 'Mobile View'
              }
              title={
                isMobileView
                  ? lang === 'am'
                    ? 'የኮምፒውተር እይታ'
                    : 'Switch to Desktop View'
                  : lang === 'am'
                    ? 'የሞባይል እይታ'
                    : 'Switch to Mobile View'
              }
              className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border px-2.5 sm:px-3 text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer touch-manipulation ${
                isMobileView
                  ? 'border-[#166534]/40 dark:border-emerald-500/50 bg-emerald-50 dark:bg-emerald-950/60 text-[#166534] dark:text-emerald-300'
                  : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-700'
              }`}
            >
              {isMobileView ? (
                <>
                  <Monitor className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span className="hidden sm:inline">
                    {lang === 'am' ? 'ዴስክቶፕ' : 'Desktop View'}
                  </span>
                </>
              ) : (
                <>
                  <Smartphone className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>{lang === 'am' ? 'ሞባይል' : 'Mobile View'}</span>
                </>
              )}
            </button>
            {onOpenShare && (
              <button
                type="button"
                onClick={onOpenShare}
                aria-label={lang === 'am' ? 'አጋራ' : 'Share'}
                title={lang === 'am' ? 'አጋራ' : 'Share'}
                className="inline-flex min-h-[40px] min-w-[40px] items-center justify-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 sm:px-3 text-xs font-semibold text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-700 whitespace-nowrap cursor-pointer touch-manipulation"
              >
                <Share2 className="h-4 w-4" aria-hidden="true" />
                <span className="hidden md:inline">{lang === 'am' ? 'አጋራ' : 'Share'}</span>
              </button>
            )}
            {onToggleTheme && (
              <button
                type="button"
                onClick={onToggleTheme}
                aria-label={
                  theme === 'dark'
                    ? lang === 'am'
                      ? 'ብሩህ ሁነታ'
                      : 'Light Mode'
                    : lang === 'am'
                      ? 'ጨለማ ሁነታ'
                      : 'Dark Mode'
                }
                className="inline-flex h-10 w-10 items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-amber-300 hover:bg-slate-50 dark:hover:bg-slate-700 cursor-pointer shrink-0 touch-manipulation"
              >
                {theme === 'dark' ? (
                  <Sun className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <Moon className="h-4 w-4" aria-hidden="true" />
                )}
              </button>
            )}
            <button
              type="button"
              onClick={() => onChangeLang(lang === 'en' ? 'am' : 'en')}
              className="min-h-[40px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 sm:px-3 text-xs font-semibold text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-700 whitespace-nowrap cursor-pointer touch-manipulation"
            >
              {lang === 'en' ? 'አማርኛ' : 'EN'}
            </button>
          </div>
        </div>
      </header>

      {/* Ethiopian Date & Time Bar (Desktop View only — Mobile View keeps it inline with the compact hero) */}
      {!isMobileView && (
        <div className="border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
          <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-2.5 sm:px-6">
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600 dark:text-slate-400 font-mono tabular-nums">
              <span className="font-semibold text-slate-900 dark:text-slate-100">
                {formatParishDate(now, 'ethiopian', lang, true)}
              </span>
              <span aria-hidden="true">·</span>
              <span>{formatEatTime(now, lang)}</span>
            </div>
          </div>
        </div>
      )}

      {/* Main Content */}
      {isMobileView ? (
        <main className="mx-auto flex w-full max-w-[460px] flex-1 flex-col items-center justify-center px-4 py-6 pb-safe px-safe gap-4">
          {/* Compact Mobile Identity Header */}
          <div className="w-full max-w-[420px] text-center space-y-2">
            <div className="flex flex-col items-center gap-2">
              <img
                src={crossLogo}
                alt="Ethiopian Orthodox Cross"
                referrerPolicy="no-referrer"
                className="h-14 w-14 rounded-2xl object-cover border border-slate-200 dark:border-slate-800 shadow-xs"
              />
              <div>
                <h1 className="text-xl font-extrabold tracking-tight text-slate-900 dark:text-slate-100">
                  መጋቤ አእላፍ
                </h1>
                <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                  {lang === 'am' ? 'የንስሐ ልጆች ማስተባበሪያ' : 'Spiritual Children Coordination'}
                </p>
              </div>
            </div>

            <div className="inline-flex flex-wrap items-center justify-center gap-1.5 rounded-full border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3 py-1 text-[11px] font-mono tabular-nums text-slate-600 dark:text-slate-400">
              <span className="font-semibold text-slate-900 dark:text-slate-100">
                {formatParishDate(now, 'ethiopian', lang, true)}
              </span>
              <span aria-hidden="true">·</span>
              <span>{formatEatTime(now, lang)}</span>
            </div>
          </div>

          {/* Focused Phone Sign-In Card */}
          {signInCard}

          {/* Mobile Action: Member Telegram Portal */}
          {onOpenTelegramPage && (
            <button
              type="button"
              onClick={onOpenTelegramPage}
              className="flex min-h-[48px] w-full max-w-[420px] items-center justify-center gap-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 text-xs font-semibold text-[#166534] dark:text-emerald-400 hover:bg-slate-50 dark:hover:bg-slate-800/70 transition-colors cursor-pointer touch-manipulation"
            >
              <Send className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>
                {lang === 'am'
                  ? 'የምእመናን Telegram ገጽ ይክፈቱ'
                  : 'Open Member Telegram Page'}
              </span>
            </button>
          )}

          {/* Apple iPhone / iPad Safari Tip Card */}
          {!isInstalled && (
            <div className="w-full max-w-[420px] rounded-2xl border border-slate-200 dark:border-slate-800 bg-white/90 dark:bg-slate-900/90 overflow-hidden">
              <button
                type="button"
                onClick={() => setShowAppleGuide((prev) => !prev)}
                aria-expanded={showAppleGuide}
                className="flex min-h-[46px] w-full items-center justify-between gap-2 px-4 py-2.5 text-left text-xs font-semibold text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800/60 cursor-pointer touch-manipulation"
              >
                <span className="inline-flex items-center gap-2">
                  <Smartphone className="h-4 w-4 text-[#166534] dark:text-emerald-400 shrink-0" aria-hidden="true" />
                  <span>
                    {lang === 'am'
                      ? 'ለiPhone / iPad (Safari) መመሪያ'
                      : 'iPhone / iPad (Safari) Home Screen'}
                  </span>
                </span>
                {showAppleGuide ? (
                  <ChevronUp className="h-4 w-4 text-slate-400 shrink-0" aria-hidden="true" />
                ) : (
                  <ChevronDown className="h-4 w-4 text-slate-400 shrink-0" aria-hidden="true" />
                )}
              </button>

              {showAppleGuide && (
                <div className="border-t border-slate-100 dark:border-slate-800 px-4 py-3 text-xs leading-relaxed text-slate-600 dark:text-slate-400 space-y-2.5">
                  <div className="flex items-start gap-2.5">
                    <Share
                      className="mt-0.5 h-4 w-4 text-[#166534] dark:text-emerald-400 shrink-0"
                      aria-hidden="true"
                    />
                    <span>
                      {lang === 'am' ? (
                        <>
                          1. በSafari ታችኛው አሞሌ ላይ ያለውን <strong>Share</strong> አዝራር ይጫኑ።
                        </>
                      ) : (
                        <>
                          1. Tap the <strong>Share</strong> button in Safari&apos;s toolbar.
                        </>
                      )}
                    </span>
                  </div>
                  <div className="flex items-start gap-2.5">
                    <PlusSquare
                      className="mt-0.5 h-4 w-4 text-[#166534] dark:text-emerald-400 shrink-0"
                      aria-hidden="true"
                    />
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
                  </div>
                  <p className="pt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                    {lang === 'am'
                      ? 'ከዚያ እንደ መተግበሪያ ከHome Screen በአንድ ንኪ መክፈት ይችላሉ።'
                      : 'It opens cleanly in full screen right from your iPhone or iPad Home Screen.'}
                  </p>
                </div>
              )}
            </div>
          )}

          {/* Subtle Install Button (Android / Desktop browsers that support native install) */}
          <div className="sm:hidden">
            <PWAInstallButton lang={lang} />
          </div>
        </main>
      ) : (
        <main className="mx-auto flex w-full max-w-6xl flex-1 items-center px-4 py-10 pb-safe sm:px-6 sm:py-14">
          <div className="grid w-full grid-cols-1 gap-8 lg:grid-cols-12 lg:items-center lg:gap-12">
            {/* Left Identity */}
            <div className="lg:col-span-6 space-y-5">
              <div className="flex items-center gap-3.5">
                <img
                  src={crossLogo}
                  alt="Ethiopian Orthodox Cross"
                  referrerPolicy="no-referrer"
                  className="h-14 w-14 rounded-xl object-cover border border-slate-200 dark:border-slate-800 shrink-0"
                />
                <div>
                  <div className="text-lg font-bold text-slate-900 dark:text-slate-100">
                    መጋቤ አእላፍ
                  </div>
                  <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                    {lang === 'am' ? 'የንስሐ ልጆች አገልግሎት' : 'Spiritual Children Care'}
                  </div>
                </div>
              </div>

              <h1 className="text-3xl font-extrabold tracking-tight text-slate-900 dark:text-slate-100 sm:text-4xl leading-snug">
                {lang === 'am' ? 'የንስሐ ልጆች ማስተባበሪያ' : 'Spiritual Children Coordination'}
              </h1>

              <div className="flex flex-wrap items-center gap-2.5">
                {onOpenTelegramPage && (
                  <button
                    type="button"
                    onClick={onOpenTelegramPage}
                    className="inline-flex min-h-[42px] items-center gap-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 text-xs font-semibold text-[#166534] dark:text-emerald-400 hover:bg-slate-50 dark:hover:bg-slate-800/70 whitespace-nowrap cursor-pointer touch-manipulation"
                  >
                    <Send className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>
                      {lang === 'am'
                        ? 'የምእመናን Telegram ገጽ ይክፈቱ'
                        : 'Open Member Telegram Page'}
                    </span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={toggleViewMode}
                  className="inline-flex min-h-[42px] items-center gap-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800/70 whitespace-nowrap cursor-pointer touch-manipulation"
                >
                  <Smartphone className="h-3.5 w-3.5 text-[#166534] dark:text-emerald-400" aria-hidden="true" />
                  <span>{lang === 'am' ? 'የሞባይል እይታ (ለiPhone)' : 'Mobile View (iPhone / Phone)'}</span>
                </button>
              </div>
            </div>

            {/* Right Sign-In Card (same card style as the app) */}
            <div className="lg:col-span-6 lg:flex lg:justify-end">{signInCard}</div>
          </div>
        </main>
      )}
    </div>
  );
};
