import React, { useEffect, useState } from 'react';
import { WifiOff } from 'lucide-react';
import type { AppLanguage } from '../lib/ethiopian-calendar.ts';
import { t } from '../lib/i18n.ts';

interface OfflineIndicatorProps {
  lang: AppLanguage;
}

export const OfflineIndicator: React.FC<OfflineIndicatorProps> = ({ lang }) => {
  const [isOnline, setIsOnline] = useState(
    typeof navigator !== 'undefined' ? navigator.onLine : true,
  );

  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  if (isOnline) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-20 left-4 z-50 flex items-center gap-2 rounded-lg border border-amber-700/20 bg-amber-600 px-3.5 py-2 text-xs font-medium text-white shadow-lg lg:bottom-4"
    >
      <WifiOff className="h-4 w-4 shrink-0" aria-hidden="true" />
      <span>{t(lang, 'offlineBanner')}</span>
    </div>
  );
};
