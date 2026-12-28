import React from 'react';
import {
  ETHIOPIAN_MONTHS_AM,
  ETHIOPIAN_MONTHS_EN,
  daysInEthiopianMonth,
  ethiopianToGregorian,
  getEatDateParts,
  getEthiopianHourParts,
  gregorianToEthiopian,
  type AppLanguage,
} from '../lib/ethiopian-calendar.ts';

interface EthiopianDateInputProps {
  /** Underlying YYYY-MM-DD (Gregorian EAT) string used by APIs and state */
  value: string;
  onChange: (gregorianIsoDate: string) => void;
  lang: AppLanguage;
  disabled?: boolean;
  ariaLabel?: string;
  compact?: boolean;
}

function parseIsoToEthiopian(value: string): { year: number; month: number; day: number } {
  const parts = value.split('-').map(Number);
  if (parts.length === 3 && parts.every((n) => Number.isFinite(n) && n > 0)) {
    return gregorianToEthiopian(parts[0], parts[1], parts[2]);
  }
  const eat = getEatDateParts(new Date());
  return gregorianToEthiopian(eat.year, eat.month, eat.day);
}

function toIsoGregorian(ethYear: number, ethMonth: number, ethDay: number): string {
  const maxDay = daysInEthiopianMonth(ethYear, ethMonth);
  const clampedDay = Math.min(Math.max(1, ethDay), maxDay);
  const g = ethiopianToGregorian(ethYear, ethMonth, clampedDay);
  return `${g.year}-${String(g.month).padStart(2, '0')}-${String(g.day).padStart(2, '0')}`;
}

export const EthiopianDateInput: React.FC<EthiopianDateInputProps> = ({
  value,
  onChange,
  lang,
  disabled = false,
  ariaLabel,
  compact = false,
}) => {
  const eth = parseIsoToEthiopian(value);
  const nowEat = getEatDateParts(new Date());
  const currentEthYear = gregorianToEthiopian(nowEat.year, nowEat.month, nowEat.day).year;

  const minYear = Math.min(currentEthYear - 2, eth.year);
  const maxYear = Math.max(currentEthYear + 5, eth.year);
  const years: number[] = [];
  for (let y = minYear; y <= maxYear; y++) years.push(y);

  const maxDay = daysInEthiopianMonth(eth.year, eth.month);
  const days = Array.from({ length: maxDay }, (_, i) => i + 1);
  const months = lang === 'am' ? ETHIOPIAN_MONTHS_AM : ETHIOPIAN_MONTHS_EN;

  const heightCls = compact ? 'min-h-[38px] text-xs' : 'min-h-[42px] text-sm';

  return (
    <div
      role="group"
      aria-label={ariaLabel ?? (lang === 'am' ? 'የኢትዮጵያ ቀን' : 'Ethiopian Date')}
      className="grid grid-cols-12 gap-1.5"
    >
      <select
        disabled={disabled}
        aria-label={lang === 'am' ? 'ወር' : 'Month'}
        value={eth.month}
        onChange={(e) => onChange(toIsoGregorian(eth.year, Number(e.target.value), eth.day))}
        className={`col-span-5 ${heightCls} rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-2 text-slate-900 dark:text-slate-100 focus:border-[#166534] focus:outline-none disabled:bg-slate-50`}
      >
        {months.map((label, idx) => (
          <option key={label} value={idx + 1}>
            {label}
          </option>
        ))}
      </select>

      <select
        disabled={disabled}
        aria-label={lang === 'am' ? 'ቀን' : 'Day'}
        value={eth.day}
        onChange={(e) => onChange(toIsoGregorian(eth.year, eth.month, Number(e.target.value)))}
        className={`col-span-3 ${heightCls} rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-2 font-mono tabular-nums text-slate-900 dark:text-slate-100 focus:border-[#166534] focus:outline-none disabled:bg-slate-50`}
      >
        {days.map((d) => (
          <option key={d} value={d}>
            {d}
          </option>
        ))}
      </select>

      <select
        disabled={disabled}
        aria-label={lang === 'am' ? 'ዓመት' : 'Year'}
        value={eth.year}
        onChange={(e) => onChange(toIsoGregorian(Number(e.target.value), eth.month, eth.day))}
        className={`col-span-4 ${heightCls} rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-2 font-mono tabular-nums text-slate-900 dark:text-slate-100 focus:border-[#166534] focus:outline-none disabled:bg-slate-50`}
      >
        {years.map((y) => (
          <option key={y} value={y}>
            {lang === 'am' ? `${y} ዓ.ም.` : `${y} E.C.`}
          </option>
        ))}
      </select>
    </div>
  );
};

interface EthiopianTimeInputProps {
  /** Underlying 24-hour EAT "HH:MM" string used by APIs and scheduler */
  value: string;
  onChange: (eat24h: string) => void;
  lang: AppLanguage;
  disabled?: boolean;
  ariaLabel?: string;
  compact?: boolean;
}

// Natural Ethiopian day order starting at dawn (6:00 AM EAT = ጠዋት 12) through night
const ETHIOPIAN_DAY_ORDER_HOURS_24 = [
  6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 0, 1, 2, 3, 4, 5,
];

const MINUTE_STEPS = [0, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55];

export const EthiopianTimeInput: React.FC<EthiopianTimeInputProps> = ({
  value,
  onChange,
  lang,
  disabled = false,
  ariaLabel,
  compact = false,
}) => {
  const [rawH, rawM] = (value || '09:00').split(':').map(Number);
  const hour24 = Number.isFinite(rawH) ? ((rawH % 24) + 24) % 24 : 9;
  const minute = Number.isFinite(rawM) ? Math.min(59, Math.max(0, rawM)) : 0;

  const minuteOptions = MINUTE_STEPS.includes(minute)
    ? MINUTE_STEPS
    : [...MINUTE_STEPS, minute].sort((a, b) => a - b);

  const emit = (nextHour24: number, nextMinute: number) => {
    onChange(`${String(nextHour24).padStart(2, '0')}:${String(nextMinute).padStart(2, '0')}`);
  };

  const heightCls = compact ? 'min-h-[38px] text-xs' : 'min-h-[42px] text-sm';

  return (
    <div
      role="group"
      aria-label={ariaLabel ?? (lang === 'am' ? 'የኢትዮጵያ ሰዓት' : 'Ethiopian Time')}
      className="flex items-center gap-1.5"
    >
      <select
        disabled={disabled}
        aria-label={lang === 'am' ? 'ሰዓት' : 'Hour'}
        value={hour24}
        onChange={(e) => emit(Number(e.target.value), minute)}
        className={`flex-1 min-w-0 ${heightCls} rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-2 text-slate-900 dark:text-slate-100 focus:border-[#166534] focus:outline-none disabled:bg-slate-50`}
      >
        {ETHIOPIAN_DAY_ORDER_HOURS_24.map((h24) => {
          const { ethHour, periodAm, periodEn } = getEthiopianHourParts(h24);
          return (
            <option key={h24} value={h24}>
              {lang === 'am' ? `${periodAm} ${ethHour} ሰዓት` : `${periodEn} ${ethHour}`}
            </option>
          );
        })}
      </select>

      <select
        disabled={disabled}
        aria-label={lang === 'am' ? 'ደቂቃ' : 'Minute'}
        value={minute}
        onChange={(e) => emit(hour24, Number(e.target.value))}
        className={`w-[72px] shrink-0 ${heightCls} rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-2 font-mono tabular-nums text-slate-900 dark:text-slate-100 focus:border-[#166534] focus:outline-none disabled:bg-slate-50`}
      >
        {minuteOptions.map((m) => (
          <option key={m} value={m}>
            :{String(m).padStart(2, '0')}
          </option>
        ))}
      </select>
    </div>
  );
};
