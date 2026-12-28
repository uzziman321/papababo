import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  Bell,
  BellRing,
  Calendar,
  CalendarClock,
  CalendarDays,
  HandCoins,
  HeartHandshake,
  LogOut,
  Mail,
  MessageSquare,
  Moon,
  PhoneCall,
  RefreshCw,
  Settings,
  Share2,
  Sun,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { AdminSystemHealthView } from './components/AdminSystemHealthView.tsx';
import { AutoSchedulerView } from './components/AutoSchedulerView.tsx';
import { ContributionsView } from './components/ContributionsView.tsx';
import { EventsView } from './components/EventsView.tsx';
import { FundraisingView } from './components/FundraisingView.tsx';
import { MembersDirectoryView } from './components/MembersDirectoryView.tsx';
import { MessagingHubView } from './components/MessagingHubView.tsx';
import { OfflineIndicator } from './components/OfflineIndicator.tsx';
import { OrthodoxCalendarView } from './components/OrthodoxCalendarView.tsx';
import {
  PendingApprovalModal,
  type PendingCampaignApproval,
  type PendingEventApproval,
} from './components/PendingApprovalModal.tsx';
import { PriestDailyDashboardView } from './components/PriestDailyDashboardView.tsx';
import { PrivateInboxView } from './components/PrivateInboxView.tsx';
import { PWAInstallAutoPrompt } from './components/PWAInstallAutoPrompt.tsx';
import { PWAInstallButton } from './components/PWAInstallButton.tsx';
import { SettingsAndCalendarView } from './components/SettingsAndCalendarView.tsx';
import { ShareAppModal } from './components/ShareAppModal.tsx';
import { SignInScreen } from './components/SignInScreen.tsx';
import { StaffAlertsPanel } from './components/StaffAlertsPanel.tsx';
import { TelegramPortalPage } from './components/TelegramPortalPage.tsx';
import {
  formatEatTime,
  formatParishDate,
  type AppLanguage,
  type CalendarType,
} from './lib/ethiopian-calendar.ts';
import { getOrthodoxDayDetails, getTodayEthiopianDate } from './lib/eotc-calendar.ts';
import { applyThemeToDocument, getInitialTheme, type AppTheme } from './lib/theme.ts';
import {
  authFetch,
  clearLegacyGoogleSession,
  logOut,
  setPhoneSessionToken,
} from './lib/firebase.ts';
import crossLogo from './assets/images/ethiopian_orthodox_cross_logo_1797097667817.jpg';
import { t, type TranslationKey } from './lib/i18n.ts';
import type { MeResponse, StaffAlertItem, StaffAlertsResponse } from './types/app.ts';

type TabKey =
  | 'system'
  | 'daily'
  | 'members'
  | 'scheduler'
  | 'inbox'
  | 'contributions'
  | 'events'
  | 'calendar'
  | 'fundraising'
  | 'messaging'
  | 'settings';

interface NavItem {
  key: TabKey;
  labelKey: TranslationKey;
  icon: React.ComponentType<{ className?: string }>;
}

// ROLE 1: System Administrator — Full oversight, user roles, approvals & Telegram dispatch
const ADMIN_NAV: NavItem[] = [
  { key: 'system', labelKey: 'navSystem', icon: Activity },
  { key: 'daily', labelKey: 'navDaily', icon: PhoneCall },
  { key: 'members', labelKey: 'navMembers', icon: Users },
  { key: 'scheduler', labelKey: 'navScheduler', icon: CalendarClock },
  { key: 'inbox', labelKey: 'navInbox', icon: Mail },
  { key: 'contributions', labelKey: 'navContributions', icon: HandCoins },
  { key: 'events', labelKey: 'navEvents', icon: CalendarDays },
  { key: 'calendar', labelKey: 'navCalendar', icon: Calendar },
  { key: 'fundraising', labelKey: 'navFundraising', icon: HeartHandshake },
  { key: 'messaging', labelKey: 'navMessaging', icon: MessageSquare },
  { key: 'settings', labelKey: 'navSettings', icon: Settings },
];

// ROLE 2: Priest (Megabe Aelaf) — Daily calls, members, approve events & fundraising, private inbox
const PRIEST_NAV: NavItem[] = [
  { key: 'daily', labelKey: 'navDaily', icon: PhoneCall },
  { key: 'members', labelKey: 'navMembers', icon: Users },
  { key: 'events', labelKey: 'navEvents', icon: CalendarDays },
  { key: 'calendar', labelKey: 'navCalendar', icon: Calendar },
  { key: 'fundraising', labelKey: 'navFundraising', icon: HeartHandshake },
  { key: 'messaging', labelKey: 'navMessaging', icon: MessageSquare },
  { key: 'inbox', labelKey: 'navInbox', icon: Mail },
  { key: 'scheduler', labelKey: 'navScheduler', icon: CalendarClock },
  { key: 'settings', labelKey: 'navSettings', icon: Settings },
];

// ROLE 3: Organizers — Monthly contributions & unpaid reminders, propose events & fundraising, community messages
const LEADER_NAV: NavItem[] = [
  { key: 'contributions', labelKey: 'navContributions', icon: HandCoins },
  { key: 'events', labelKey: 'navEvents', icon: CalendarDays },
  { key: 'calendar', labelKey: 'navCalendar', icon: Calendar },
  { key: 'fundraising', labelKey: 'navFundraising', icon: HeartHandshake },
  { key: 'messaging', labelKey: 'navMessaging', icon: MessageSquare },
  { key: 'inbox', labelKey: 'navInbox', icon: Mail },
  { key: 'settings', labelKey: 'navSettings', icon: Settings },
];

export default function App() {
  const [phoneSignedIn, setPhoneSignedIn] = useState(false);
  const [authReady, setAuthReady] = useState(false);

  const [meData, setMeData] = useState<MeResponse | null>(null);
  const [loadingMe, setLoadingMe] = useState(false);
  const [meError, setMeError] = useState<string | null>(null);

  const [lang, setLang] = useState<AppLanguage>('am');
  const [calendar, setCalendar] = useState<CalendarType>('ethiopian');
  const [theme, setTheme] = useState<AppTheme>(() => getInitialTheme());
  const [shareModalOpen, setShareModalOpen] = useState(false);
  const [telegramBotUsername, setTelegramBotUsername] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<TabKey | null>(null);
  const [prefillFundraisingEventId, setPrefillFundraisingEventId] = useState<number | null>(null);
  const [showTelegramPortal, setShowTelegramPortal] = useState(
    () => typeof window !== 'undefined' && window.location.pathname === '/telegram',
  );
  const [now, setNow] = useState<Date>(() => new Date());
  const [pendingEvents, setPendingEvents] = useState<PendingEventApproval[]>([]);
  const [pendingCampaigns, setPendingCampaigns] = useState<PendingCampaignApproval[]>([]);
  const [approvalModalOpen, setApprovalModalOpen] = useState(false);
  const [approvalBanner, setApprovalBanner] = useState<{ type: 'ok' | 'err'; text: string } | null>(
    null,
  );
  const [approvalRefreshKey, setApprovalRefreshKey] = useState(0);
  const seenPendingKeysRef = useRef<Set<string>>(new Set());

  const [staffAlerts, setStaffAlerts] = useState<StaffAlertItem[]>([]);
  const [unreadAlertCount, setUnreadAlertCount] = useState(0);
  const [alertsPanelOpen, setAlertsPanelOpen] = useState(false);

  const canReviewApprovals =
    meData?.user.role === 'priest' || meData?.user.role === 'admin';
  const isActiveStaff = Boolean(meData && meData.user.role !== 'pending');

  const fetchPendingApprovals = useCallback(
    async (forceOpen = false) => {
      if (!canReviewApprovals) return;
      try {
        const res = await authFetch('/api/approvals/pending');
        if (!res.ok) return;
        const data = (await res.json()) as {
          events?: PendingEventApproval[];
          campaigns?: PendingCampaignApproval[];
        };
        const evs = data.events ?? [];
        const camps = data.campaigns ?? [];
        setPendingEvents(evs);
        setPendingCampaigns(camps);

        const currentKeys = [
          ...evs.map((e) => `ev:${e.id}`),
          ...camps.map((c) => `camp:${c.id}`),
        ];
        const hasNewItem = currentKeys.some((k) => !seenPendingKeysRef.current.has(k));
        for (const k of currentKeys) {
          seenPendingKeysRef.current.add(k);
        }

        if (currentKeys.length === 0) {
          setApprovalModalOpen(false);
        } else if (forceOpen || hasNewItem) {
          setApprovalModalOpen(true);
        }
      } catch (err) {
        console.warn('Pending approvals check notice:', err);
      }
    },
    [canReviewApprovals],
  );

  const fetchStaffAlerts = useCallback(async () => {
    if (!isActiveStaff) return;
    try {
      const res = await authFetch('/api/alerts');
      if (!res.ok) return;
      const data = (await res.json()) as StaffAlertsResponse;
      setStaffAlerts(data.alerts ?? []);
      setUnreadAlertCount(data.unreadCount ?? 0);
    } catch (err) {
      console.warn('Staff alerts check notice:', err);
    }
  }, [isActiveStaff]);

  const markAlertRead = useCallback(async (alertId: number) => {
    setStaffAlerts((prev) => {
      const target = prev.find((a) => a.id === alertId);
      if (!target || target.isRead) return prev;
      setUnreadAlertCount((c) => Math.max(0, c - 1));
      return prev.map((a) => (a.id === alertId ? { ...a, isRead: true } : a));
    });
    try {
      await authFetch(`/api/alerts/${alertId}/read`, { method: 'POST' });
    } catch (err) {
      console.warn('Mark alert read warning:', err);
    }
  }, []);

  const markAllAlertsRead = useCallback(async () => {
    setStaffAlerts((prev) => prev.map((a) => ({ ...a, isRead: true })));
    setUnreadAlertCount(0);
    try {
      await authFetch('/api/alerts/read-all', { method: 'POST' });
    } catch (err) {
      console.warn('Mark all alerts read warning:', err);
    }
  }, []);

  useEffect(() => {
    applyThemeToDocument(theme, true);
  }, [theme]);

  useEffect(() => {
    let active = true;
    fetch('/api/auth/config')
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { telegramBotUsername?: string | null } | null) => {
        if (active && data?.telegramBotUsername) {
          setTelegramBotUsername(data.telegramBotUsername);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const toggleTheme = useCallback(() => {
    setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'));
  }, []);

  useEffect(() => {
    const tick = () => setNow(new Date());
    const intervalId = window.setInterval(tick, 30_000);
    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        tick();
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', tick);
    return () => {
      window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', tick);
    };
  }, []);

  useEffect(() => {
    if (!canReviewApprovals) {
      setPendingEvents([]);
      setPendingCampaigns([]);
      setApprovalModalOpen(false);
      seenPendingKeysRef.current.clear();
      return;
    }
    void fetchPendingApprovals(false);
    const pollId = window.setInterval(() => {
      void fetchPendingApprovals(false);
    }, 20_000);
    const onFocus = () => {
      if (document.visibilityState === 'visible') {
        void fetchPendingApprovals(false);
      }
    };
    document.addEventListener('visibilitychange', onFocus);
    window.addEventListener('focus', onFocus);
    return () => {
      window.clearInterval(pollId);
      document.removeEventListener('visibilitychange', onFocus);
      window.removeEventListener('focus', onFocus);
    };
  }, [canReviewApprovals, fetchPendingApprovals]);

  useEffect(() => {
    if (!isActiveStaff) {
      setStaffAlerts([]);
      setUnreadAlertCount(0);
      setAlertsPanelOpen(false);
      return;
    }
    void fetchStaffAlerts();
    const pollId = window.setInterval(() => {
      void fetchStaffAlerts();
    }, 20_000);
    const onFocus = () => {
      if (document.visibilityState === 'visible') {
        void fetchStaffAlerts();
      }
    };
    document.addEventListener('visibilitychange', onFocus);
    window.addEventListener('focus', onFocus);
    return () => {
      window.clearInterval(pollId);
      document.removeEventListener('visibilitychange', onFocus);
      window.removeEventListener('focus', onFocus);
    };
  }, [isActiveStaff, fetchStaffAlerts]);

  const fetchMe = useCallback(async (silentIfUnauthorized = false): Promise<boolean> => {
    setLoadingMe(true);
    setMeError(null);
    try {
      const res = await authFetch('/api/me');
      if (res.status === 401 && silentIfUnauthorized) {
        setMeData(null);
        setPhoneSignedIn(false);
        return false;
      }
      const data = (await res.json()) as MeResponse & { error?: string };
      if (!res.ok) {
        if (res.status === 401) {
          setPhoneSignedIn(false);
          setMeData(null);
          return false;
        }
        setMeError(data.error ?? 'Could not load your account.');
        return false;
      }
      setMeData(data);
      setLang(data.user.preferredLanguage);
      setCalendar(data.user.preferredCalendar);
      setActiveTab(
        (prev) =>
          prev ??
          (data.user.role === 'admin'
            ? 'system'
            : data.user.role === 'priest'
              ? 'daily'
              : 'contributions'),
      );
      return true;
    } catch (err) {
      console.error('Failed to load /api/me:', err);
      if (!silentIfUnauthorized) {
        setMeError('Could not connect to the parish server. Please retry.');
      }
      return false;
    } finally {
      setLoadingMe(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    void clearLegacyGoogleSession();
    // Attempt silent restoration of an HttpOnly phone session cookie across reloads
    void fetchMe(true).then((restored) => {
      if (!active) return;
      setPhoneSignedIn(restored);
      if (!restored) {
        setMeData(null);
        setActiveTab(null);
      }
      setAuthReady(true);
    });
    return () => {
      active = false;
    };
  }, [fetchMe]);

  const handlePhoneLoginSuccess = async (sessionToken: string) => {
    setPhoneSessionToken(sessionToken);
    setPhoneSignedIn(true);
    await fetchMe(false);
  };

  const handleSignOut = async () => {
    await logOut();
    setPhoneSignedIn(false);
    setMeData(null);
    setMeError(null);
    setActiveTab(null);
  };

  const handleChangePreferences = async (nextLang: AppLanguage, nextCal: CalendarType) => {
    setLang(nextLang);
    setCalendar(nextCal);
    if (!meData) return;
    try {
      await authFetch('/api/me/preferences', {
        method: 'PATCH',
        body: JSON.stringify({
          preferredLanguage: nextLang,
          preferredCalendar: nextCal,
        }),
      });
    } catch (err) {
      console.error('Preference save failed:', err);
    }
  };

  if (!authReady) {
    return (
      <div className="min-h-screen bg-[#F8FAFC] dark:bg-slate-950 flex items-center justify-center p-6">
        <div className="h-8 w-8 rounded-full border-2 border-slate-200 dark:border-slate-800 border-t-[#166534] dark:border-t-emerald-400 animate-spin" />
      </div>
    );
  }

  if (showTelegramPortal) {
    return (
      <>
        <TelegramPortalPage
          lang={lang}
          onChangeLang={setLang}
          onBackToSignIn={() => {
            setShowTelegramPortal(false);
            if (typeof window !== 'undefined' && window.location.pathname === '/telegram') {
              window.history.replaceState(null, '', '/');
            }
          }}
        />
        <PWAInstallAutoPrompt lang={lang} />
        <OfflineIndicator lang={lang} />
      </>
    );
  }

  if (!phoneSignedIn) {
    return (
      <>
        <SignInScreen
          lang={lang}
          theme={theme}
          onToggleTheme={toggleTheme}
          onOpenShare={() => setShareModalOpen(true)}
          onChangeLang={setLang}
          onPhoneLoginSuccess={handlePhoneLoginSuccess}
          onOpenTelegramPage={() => setShowTelegramPortal(true)}
        />
        <ShareAppModal
          open={shareModalOpen}
          lang={lang}
          telegramBotUsername={telegramBotUsername}
          onClose={() => setShareModalOpen(false)}
        />
        <PWAInstallAutoPrompt lang={lang} />
        <OfflineIndicator lang={lang} />
      </>
    );
  }

  if (loadingMe && !meData) {
    return (
      <div className="min-h-screen bg-[#F8FAFC] dark:bg-slate-950 flex items-center justify-center p-6">
        <div className="w-full max-w-md space-y-4">
          <div className="h-8 w-48 rounded-lg bg-slate-200 dark:bg-slate-700 animate-pulse" />
          <div className="h-32 w-full rounded-2xl bg-slate-200 dark:bg-slate-700 animate-pulse" />
        </div>
      </div>
    );
  }

  if (meError || !meData) {
    return (
      <div className="min-h-screen bg-[#F8FAFC] dark:bg-slate-950 flex items-center justify-center p-6">
        <div className="w-full max-w-md rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4">
          <h2 className="text-lg font-bold text-slate-900 dark:text-slate-100">
            {lang === 'am' ? 'መረጃ መጫን አልተቻለም' : 'Unable to Load Workspace'}
          </h2>
          <p className="text-sm text-slate-600 dark:text-slate-400">{meError ?? 'Unexpected error.'}</p>
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => void fetchMe()}
              className="min-h-[42px] rounded-lg bg-[#166534] px-4 text-sm font-semibold text-white hover:bg-[#14532D] cursor-pointer"
            >
              {lang === 'am' ? 'እንደገና ይሞክሩ' : 'Retry'}
            </button>
            <button
              type="button"
              onClick={handleSignOut}
              className="min-h-[42px] rounded-lg border border-slate-200 dark:border-slate-800 px-4 text-sm font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/70 cursor-pointer"
            >
              {t(lang, 'signOut')}
            </button>
          </div>
        </div>
      </div>
    );
  }

  const { user, parish, groups } = meData;

  if (user.role === 'pending') {
    return (
      <div className="min-h-screen bg-[#F8FAFC] dark:bg-slate-950 flex items-center justify-center p-6">
        <div className="w-full max-w-lg rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-8 space-y-5">
          <div className="flex items-center justify-between">
            <span className="text-sm font-bold text-slate-900 dark:text-slate-100">
              {lang === 'am' ? parish.parishNameAm || parish.parishNameEn : parish.parishNameEn}
            </span>
            <button
              type="button"
              onClick={() => handleChangePreferences(lang === 'en' ? 'am' : 'en', calendar)}
              className="text-xs font-semibold text-[#166534] dark:text-emerald-400 hover:underline cursor-pointer"
            >
              {lang === 'en' ? 'አማርኛ' : 'English'}
            </button>
          </div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-100">{t(lang, 'pendingTitle')}</h1>
          <p className="text-sm leading-relaxed text-slate-600 dark:text-slate-400">{t(lang, 'pendingBody')}</p>
          <div className="border-t border-slate-100 dark:border-slate-800/80 pt-4 text-xs text-slate-500 dark:text-slate-400 font-mono">
            {t(lang, 'signedInAs')}: {user.phone || user.displayName}
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => void fetchMe()}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-lg bg-[#166534] px-4 text-sm font-semibold text-white hover:bg-[#14532D] cursor-pointer"
            >
              <RefreshCw className="h-4 w-4" aria-hidden="true" />
              <span>{t(lang, 'refreshStatus')}</span>
            </button>
            <button
              type="button"
              onClick={handleSignOut}
              className="min-h-[44px] rounded-lg border border-slate-200 dark:border-slate-800 px-4 text-sm font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/70 cursor-pointer"
            >
              {t(lang, 'signOut')}
            </button>
          </div>
        </div>
        <PWAInstallAutoPrompt lang={lang} />
        <OfflineIndicator lang={lang} />
      </div>
    );
  }

  const navItems =
    user.role === 'admin' ? ADMIN_NAV : user.role === 'priest' ? PRIEST_NAV : LEADER_NAV;
  const currentTab: TabKey = activeTab ?? navItems[0].key;
  const currentNav = navItems.find((n) => n.key === currentTab) ?? navItems[0];
  const mobileNavItems = navItems.slice(0, 4);
  const parishDisplayName =
    lang === 'am' && parish.parishNameAm ? parish.parishNameAm : parish.parishNameEn;

  return (
    <div className="min-h-screen bg-[#F8FAFC] dark:bg-slate-950 flex flex-col lg:flex-row">
      {/* Desktop Sidebar (260px) */}
      <aside className="hidden lg:sticky lg:top-0 lg:flex lg:h-screen lg:w-[260px] lg:flex-col lg:border-r lg:border-slate-200 dark:lg:border-slate-800 lg:bg-white dark:lg:bg-slate-900 lg:shrink-0">
        <div className="flex items-center gap-3 border-b border-slate-200 dark:border-slate-800 px-6 py-4">
          <img
            src={crossLogo}
            alt="Ethiopian Orthodox Cross"
            referrerPolicy="no-referrer"
            className="h-9 w-9 rounded-lg object-cover shrink-0"
          />
          <div className="min-w-0">
            <div className="truncate text-sm font-bold text-slate-900 dark:text-slate-100">{parishDisplayName}</div>
          </div>
        </div>

        <nav className="flex-1 overflow-y-auto space-y-1 p-4" aria-label="Primary navigation">
          {navItems.map((item) => {
            const Icon = item.icon;
            const isActive = currentNav.key === item.key;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => setActiveTab(item.key)}
                className={`flex min-h-[44px] w-full items-center justify-between rounded-xl px-3.5 text-sm font-medium transition-colors cursor-pointer ${
                  isActive
                    ? 'bg-[#166534] text-white'
                    : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                <span className="flex items-center gap-3 truncate">
                  <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span className="truncate">{t(lang, item.labelKey)}</span>
                </span>
              </button>
            );
          })}
        </nav>

        <div className="border-t border-slate-200 dark:border-slate-800 p-4 space-y-3">
          <div className="truncate text-xs text-slate-500 dark:text-slate-400 font-mono">
            {user.phone || user.displayName}
          </div>
          <button
            type="button"
            onClick={handleSignOut}
            className="flex min-h-[40px] w-full items-center gap-2 rounded-lg border border-slate-200 dark:border-slate-800 px-3 text-xs font-semibold text-slate-700 dark:text-slate-300 transition-colors hover:bg-slate-50 dark:hover:bg-slate-800/70 cursor-pointer"
          >
            <LogOut className="h-4 w-4" aria-hidden="true" />
            <span>{t(lang, 'signOut')}</span>
          </button>
        </div>
      </aside>

      {/* Main Column */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 border-b border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-slate-900/95 backdrop-blur-sm">
          <div className="mx-auto flex h-14 max-w-6xl items-center justify-between gap-4 px-4 sm:px-6">
            <div className="flex min-w-0 items-center gap-2.5">
              <img
                src={crossLogo}
                alt="Ethiopian Orthodox Cross"
                referrerPolicy="no-referrer"
                className="h-8 w-8 rounded-lg object-cover lg:hidden shrink-0"
              />
              <h1 className="truncate text-base font-bold text-slate-900 dark:text-slate-100">
                {t(lang, currentNav.labelKey)}
              </h1>
            </div>

            <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
              {canReviewApprovals && pendingEvents.length + pendingCampaigns.length > 0 && (
                <button
                  type="button"
                  onClick={() => setApprovalModalOpen(true)}
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-amber-300 dark:border-amber-800/70 bg-amber-50 dark:bg-amber-950/50 px-3 text-xs font-semibold text-amber-900 dark:text-amber-200 hover:bg-amber-100 dark:hover:bg-amber-950/80 whitespace-nowrap cursor-pointer"
                >
                  <BellRing className="h-3.5 w-3.5 text-amber-700 dark:text-amber-300" aria-hidden="true" />
                  <span className="font-mono tabular-nums">
                    {pendingEvents.length + pendingCampaigns.length}
                  </span>
                  <span className="hidden sm:inline">
                    {lang === 'am' ? 'ፈቃድ ይጠብቃል' : 'Pending Approval'}
                  </span>
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setAlertsPanelOpen(true);
                  void fetchStaffAlerts();
                }}
                aria-label={lang === 'am' ? 'ማሳወቂያዎች' : 'Alerts'}
                title={lang === 'am' ? 'ማሳወቂያዎች' : 'Alerts'}
                className={`relative inline-flex h-10 w-10 items-center justify-center rounded-lg border cursor-pointer shrink-0 transition-colors ${
                  unreadAlertCount > 0
                    ? 'border-[#166534]/40 dark:border-emerald-700 bg-emerald-50 dark:bg-emerald-950/50 text-[#166534] dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-950/80'
                    : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-700'
                }`}
              >
                <Bell className="h-4 w-4" aria-hidden="true" />
                {unreadAlertCount > 0 && (
                  <span className="absolute -top-1 -right-1 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-[#166534] dark:bg-emerald-500 px-1 text-[10px] font-bold text-white font-mono tabular-nums">
                    {unreadAlertCount > 9 ? '9+' : unreadAlertCount}
                  </span>
                )}
              </button>
              <PWAInstallButton lang={lang} />
              <button
                type="button"
                onClick={() => setShareModalOpen(true)}
                aria-label={t(lang, 'shareApp')}
                title={t(lang, 'shareApp')}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 sm:px-3 text-xs font-semibold text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-700 whitespace-nowrap cursor-pointer"
              >
                <Share2 className="h-4 w-4" aria-hidden="true" />
                <span className="hidden sm:inline">{t(lang, 'shareApp')}</span>
              </button>
              <button
                type="button"
                onClick={toggleTheme}
                aria-label={theme === 'dark' ? t(lang, 'lightMode') : t(lang, 'darkMode')}
                title={theme === 'dark' ? t(lang, 'lightMode') : t(lang, 'darkMode')}
                className="inline-flex h-10 w-10 items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-amber-300 hover:bg-slate-50 dark:hover:bg-slate-700 cursor-pointer shrink-0"
              >
                {theme === 'dark' ? (
                  <Sun className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <Moon className="h-4 w-4" aria-hidden="true" />
                )}
              </button>
              <button
                type="button"
                onClick={() => handleChangePreferences(lang === 'en' ? 'am' : 'en', calendar)}
                className="min-h-[40px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 text-xs font-semibold text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-700 whitespace-nowrap cursor-pointer"
              >
                {lang === 'en' ? 'አማርኛ' : 'English'}
              </button>
              <button
                type="button"
                onClick={handleSignOut}
                aria-label={t(lang, 'signOut')}
                title={t(lang, 'signOut')}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 sm:px-3 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 whitespace-nowrap cursor-pointer"
              >
                <LogOut className="h-4 w-4" aria-hidden="true" />
                <span className="hidden md:inline">{t(lang, 'signOut')}</span>
              </button>
            </div>
          </div>
        </header>

        {/* Workspace Date & Time Bar (Ethiopian Calendar & Orthodox Feast) */}
        {(() => {
          const todayEth = getTodayEthiopianDate(now);
          const todayOrthodox = getOrthodoxDayDetails(todayEth.year, todayEth.month, todayEth.day);
          const todayFeastText =
            todayOrthodox.feasts.length > 0
              ? todayOrthodox.feasts
                  .map((f) => (lang === 'am' ? f.nameAm : f.nameEn))
                  .join(' · ')
              : todayOrthodox.monthlyCommemoration
                ? lang === 'am'
                  ? todayOrthodox.monthlyCommemoration.nameAm.split('፣')[0]
                  : todayOrthodox.monthlyCommemoration.nameEn.split(',')[0]
                : null;
          return (
            <div className="border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
              <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-2.5 sm:px-6">
                <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600 dark:text-slate-400 font-mono tabular-nums">
                  <span className="font-semibold text-slate-900 dark:text-slate-100">
                    {formatParishDate(now, 'ethiopian', lang, true)}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>{formatEatTime(now, lang)}</span>
                </div>
                {todayFeastText && (
                  <button
                    type="button"
                    onClick={() => setActiveTab('calendar')}
                    className="text-xs font-medium text-[#166534] dark:text-emerald-400 hover:underline truncate max-w-full cursor-pointer"
                  >
                    {todayFeastText}
                    {todayOrthodox.fastStatus.isFasting
                      ? lang === 'am'
                        ? ' · ጾም'
                        : ' · Fasting'
                      : ''}
                  </button>
                )}
              </div>
            </div>
          );
        })()}

        {/* Mobile Horizontal Section Bar so all tabs stay 1-tap accessible on phones */}
        <div className="border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 lg:hidden">
          <div className="flex items-center gap-1.5 overflow-x-auto px-4 py-2">
            {navItems.map((item) => {
              const isActive = currentNav.key === item.key;
              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => setActiveTab(item.key)}
                  className={`min-h-[36px] shrink-0 rounded-lg px-3 text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer ${
                    isActive
                      ? 'bg-[#166534] text-white'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                  }`}
                >
                  {t(lang, item.labelKey)}
                </button>
              );
            })}
          </div>
        </div>

        {/* Main Viewport */}
        <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 pb-24 sm:px-6 lg:pb-10">
          {approvalBanner && (
            <div
              role={approvalBanner.type === 'err' ? 'alert' : 'status'}
              className={`mb-5 flex items-center justify-between gap-3 rounded-xl border px-4 py-3 text-sm ${
                approvalBanner.type === 'err'
                  ? 'border-amber-200 dark:border-amber-800/60 bg-amber-50 dark:bg-amber-950/40 text-amber-900 dark:text-amber-200'
                  : 'border-emerald-200 dark:border-emerald-800/60 bg-emerald-50 dark:bg-emerald-950/50 text-emerald-900 dark:text-emerald-200'
              }`}
            >
              <span>{approvalBanner.text}</span>
              <button
                type="button"
                onClick={() => setApprovalBanner(null)}
                aria-label={lang === 'am' ? 'ዝጋ' : 'Dismiss'}
                className="rounded-lg p-1 hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer shrink-0"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          )}

          {(() => {
            const latestUnreadAlert = staffAlerts.find((a) => !a.isRead);
            if (!latestUnreadAlert) return null;
            return (
              <div
                role="alert"
                className="mb-5 flex flex-col gap-3 rounded-xl border border-emerald-200 dark:border-emerald-800/70 bg-emerald-50 dark:bg-emerald-950/40 px-4 py-3.5 text-sm sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="flex items-start gap-3 min-w-0">
                  <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#166534] text-white">
                    <UserPlus className="h-4 w-4" aria-hidden="true" />
                  </div>
                  <div className="min-w-0 space-y-0.5">
                    <div className="text-sm font-bold text-emerald-950 dark:text-emerald-100">
                      {lang === 'am' ? latestUnreadAlert.titleAm : latestUnreadAlert.titleEn}
                    </div>
                    <div className="text-xs text-emerald-900/90 dark:text-emerald-200/90">
                      {lang === 'am' ? latestUnreadAlert.bodyAm : latestUnreadAlert.bodyEn}
                    </div>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2 shrink-0 pl-11 sm:pl-0">
                  <button
                    type="button"
                    onClick={async () => {
                      await markAlertRead(latestUnreadAlert.id);
                      setActiveTab(canReviewApprovals ? 'members' : 'inbox');
                    }}
                    className="min-h-[36px] rounded-lg bg-[#166534] px-3 text-xs font-semibold text-white hover:bg-[#14532D] cursor-pointer whitespace-nowrap"
                  >
                    {canReviewApprovals
                      ? lang === 'am'
                        ? 'አባላትን እይ'
                        : 'View Members'
                      : lang === 'am'
                        ? 'መልእክት ሳጥን'
                        : 'Private Messages'}
                  </button>
                  {unreadAlertCount > 1 && (
                    <button
                      type="button"
                      onClick={() => setAlertsPanelOpen(true)}
                      className="min-h-[36px] rounded-lg border border-emerald-300 dark:border-emerald-700 bg-white dark:bg-slate-900 px-3 text-xs font-semibold text-emerald-900 dark:text-emerald-200 hover:bg-emerald-100/70 dark:hover:bg-emerald-950 cursor-pointer whitespace-nowrap"
                    >
                      {lang === 'am'
                        ? `ሁሉንም (${unreadAlertCount})`
                        : `View All (${unreadAlertCount})`}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => void markAlertRead(latestUnreadAlert.id)}
                    aria-label={lang === 'am' ? 'ዝጋ' : 'Dismiss'}
                    className="rounded-lg p-1.5 text-emerald-800 dark:text-emerald-300 hover:bg-emerald-200/60 dark:hover:bg-emerald-900/50 cursor-pointer"
                  >
                    <X className="h-4 w-4" aria-hidden="true" />
                  </button>
                </div>
              </div>
            );
          })()}

          {user.role === 'admin' && currentNav.key === 'system' && (
            <AdminSystemHealthView
              user={user}
              groups={groups}
              lang={lang}
              calendar={calendar}
              onRefresh={async () => {
                await fetchMe(false);
              }}
              onNavigateTab={(tab) => setActiveTab(tab)}
            />
          )}

          {(user.role === 'admin' || user.role === 'priest') && currentNav.key === 'daily' && (
            <PriestDailyDashboardView
              lang={lang}
              calendar={calendar}
              isAdmin={user.role === 'admin'}
              onGoToScheduler={() => setActiveTab('scheduler')}
            />
          )}

          {(user.role === 'admin' || user.role === 'priest') && currentNav.key === 'members' && (
            <MembersDirectoryView groups={groups} lang={lang} calendar={calendar} />
          )}

          {(user.role === 'admin' || user.role === 'priest') && currentNav.key === 'scheduler' && (
            <AutoSchedulerView
              lang={lang}
              calendar={calendar}
              isAdmin={user.role === 'admin'}
              maxDailyCalls={parish.maxDailyCalls ?? 8}
              onGoToSettings={() => setActiveTab('settings')}
            />
          )}

          {currentNav.key === 'inbox' && (
            <PrivateInboxView user={user} lang={lang} calendar={calendar} />
          )}

          {(user.role === 'admin' || user.role === 'group_leader') &&
            currentNav.key === 'contributions' && (
              <ContributionsView lang={lang} calendar={calendar} />
            )}

          {currentNav.key === 'fundraising' && (
            <FundraisingView
              user={user}
              lang={lang}
              calendar={calendar}
              refreshKey={approvalRefreshKey}
              onPendingApprovalsChanged={(openModal) => {
                void fetchPendingApprovals(Boolean(openModal));
              }}
              initialEventId={prefillFundraisingEventId}
              onClearInitialEvent={() => setPrefillFundraisingEventId(null)}
            />
          )}

          {currentNav.key === 'events' && (
            <EventsView
              user={user}
              lang={lang}
              calendar={calendar}
              refreshKey={approvalRefreshKey}
              onPendingApprovalsChanged={(openModal) => {
                void fetchPendingApprovals(Boolean(openModal));
              }}
              onRaiseFundsForEvent={(eventId) => {
                setPrefillFundraisingEventId(eventId);
                setActiveTab('fundraising');
              }}
            />
          )}

          {currentNav.key === 'calendar' && <OrthodoxCalendarView lang={lang} />}

          {currentNav.key === 'settings' && (
            <SettingsAndCalendarView
              user={user}
              parish={parish}
              lang={lang}
              calendar={calendar}
              theme={theme}
              onToggleTheme={toggleTheme}
              onOpenShare={() => setShareModalOpen(true)}
              onChangePreferences={handleChangePreferences}
              onRefresh={async () => {
                await fetchMe(false);
              }}
              onSignOut={handleSignOut}
            />
          )}

          {currentNav.key === 'messaging' && (
            <MessagingHubView user={user} lang={lang} calendar={calendar} />
          )}
        </main>
      </div>

      {/* Mobile Bottom Tab Bar */}
      <nav
        aria-label="Mobile navigation"
        className="fixed bottom-0 left-0 right-0 z-40 grid grid-cols-4 border-t border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md pb-safe lg:hidden"
      >
        {mobileNavItems.map((item) => {
          const Icon = item.icon;
          const isActive = currentNav.key === item.key;
          return (
            <button
              key={item.key}
              type="button"
              onClick={() => setActiveTab(item.key)}
              className={`flex min-h-[56px] flex-col items-center justify-center gap-1 px-1 transition-colors cursor-pointer ${
                isActive ? 'text-[#166534] dark:text-emerald-400 font-semibold' : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              <Icon className="h-5 w-5" aria-hidden="true" />
              <span className="max-w-full truncate text-[10px] leading-tight">
                {t(lang, item.labelKey)}
              </span>
            </button>
          );
        })}
      </nav>

      {canReviewApprovals && (
        <PendingApprovalModal
          open={approvalModalOpen}
          lang={lang}
          calendar={calendar}
          pendingEvents={pendingEvents}
          pendingCampaigns={pendingCampaigns}
          onClose={() => setApprovalModalOpen(false)}
          onResolved={async (feedback) => {
            if (feedback) {
              setApprovalBanner(feedback);
            }
            setApprovalRefreshKey((k) => k + 1);
            await fetchPendingApprovals(false);
          }}
        />
      )}

      <StaffAlertsPanel
        open={alertsPanelOpen}
        lang={lang}
        calendar={calendar}
        alerts={staffAlerts}
        unreadCount={unreadAlertCount}
        canViewMembers={canReviewApprovals}
        onClose={() => setAlertsPanelOpen(false)}
        onMarkRead={markAlertRead}
        onMarkAllRead={markAllAlertsRead}
        onOpenMembers={async (alertId) => {
          await markAlertRead(alertId);
          setAlertsPanelOpen(false);
          setActiveTab('members');
        }}
        onOpenInbox={async (alertId) => {
          await markAlertRead(alertId);
          setAlertsPanelOpen(false);
          setActiveTab('inbox');
        }}
      />

      <ShareAppModal
        open={shareModalOpen}
        lang={lang}
        telegramBotUsername={telegramBotUsername}
        onClose={() => setShareModalOpen(false)}
      />

      <PWAInstallAutoPrompt lang={lang} />
      <OfflineIndicator lang={lang} />
    </div>
  );
}
