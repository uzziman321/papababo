import { useEffect, useState } from 'react';

export interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

interface PWAInstallSnapshot {
  deferredPrompt: BeforeInstallPromptEvent | null;
  isInstalled: boolean;
  isIOS: boolean;
  isInIframe: boolean;
}

function detectStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    window.matchMedia('(display-mode: fullscreen)').matches ||
    (window.navigator as unknown as { standalone?: boolean }).standalone === true
  );
}

function detectIOS(): boolean {
  if (typeof window === 'undefined') return false;
  const ua = window.navigator.userAgent.toLowerCase();
  const isAppleTouch = /iphone|ipad|ipod/.test(ua);
  const isIPadOS =
    window.navigator.platform === 'MacIntel' && (window.navigator.maxTouchPoints ?? 0) > 1;
  return isAppleTouch || isIPadOS;
}

function detectIframe(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

let snapshot: PWAInstallSnapshot = {
  deferredPrompt: null,
  isInstalled: detectStandalone(),
  isIOS: detectIOS(),
  isInIframe: detectIframe(),
};

const listeners = new Set<() => void>();

function notifyListeners() {
  for (const listener of listeners) {
    listener();
  }
}

// Attach listeners eagerly at module load so beforeinstallprompt is never missed before React mounts
if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (e: Event) => {
    e.preventDefault();
    snapshot = {
      ...snapshot,
      deferredPrompt: e as BeforeInstallPromptEvent,
    };
    notifyListeners();
  });

  window.addEventListener('appinstalled', () => {
    snapshot = {
      ...snapshot,
      isInstalled: true,
      deferredPrompt: null,
    };
    notifyListeners();
  });

  const standaloneMql = window.matchMedia('(display-mode: standalone)');
  if (typeof standaloneMql.addEventListener === 'function') {
    standaloneMql.addEventListener('change', (ev) => {
      snapshot = {
        ...snapshot,
        isInstalled: ev.matches || detectStandalone(),
      };
      notifyListeners();
    });
  }
}

export function usePWAInstall() {
  const [state, setState] = useState<PWAInstallSnapshot>(snapshot);

  useEffect(() => {
    const sync = () => setState(snapshot);
    listeners.add(sync);
    sync();
    return () => {
      listeners.delete(sync);
    };
  }, []);

  const install = async (): Promise<'accepted' | 'dismissed' | 'unavailable'> => {
    const promptEvent = snapshot.deferredPrompt;
    if (!promptEvent) return 'unavailable';
    await promptEvent.prompt();
    const { outcome } = await promptEvent.userChoice;
    if (outcome === 'accepted') {
      snapshot = {
        ...snapshot,
        isInstalled: true,
        deferredPrompt: null,
      };
      notifyListeners();
      return 'accepted';
    }
    snapshot = {
      ...snapshot,
      deferredPrompt: null,
    };
    notifyListeners();
    return 'dismissed';
  };

  return {
    isInstallable: Boolean(state.deferredPrompt),
    isInstalled: state.isInstalled,
    isIOS: state.isIOS,
    isInIframe: state.isInIframe,
    install,
  };
}
