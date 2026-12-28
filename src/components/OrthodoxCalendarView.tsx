import React, { useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, Search } from 'lucide-react';
import {
  ETHIOPIAN_MONTHS_AM,
  ETHIOPIAN_MONTHS_EN,
  WEEKDAYS_AM,
  WEEKDAYS_EN,
  daysInEthiopianMonth,
  type AppLanguage,
} from '../lib/ethiopian-calendar.ts';
import {
  MONTHLY_COMMEMORATIONS,
  formatEthiopianOnlyDate,
  getAllAnnualAndMovableFeastsForYear,
  getBahireHasabForYear,
  getOrthodoxDayDetails,
  getOrthodoxMonthGrid,
  getTodayEthiopianDate,
  type FeastCategory,
} from '../lib/eotc-calendar.ts';

interface OrthodoxCalendarViewProps {
  lang: AppLanguage;
}

type ViewMode = 'month' | 'year' | 'monthly';
type YearFilter = 'all' | 'lord_major' | 'lord_minor' | 'mary' | 'annual' | 'fast';

const SHORT_WEEKDAYS_AM = ['እሑድ', 'ሰኞ', 'ማክሰ', 'ረቡዕ', 'ሐሙስ', 'ዓርብ', 'ቅዳሜ'] as const;
const SHORT_WEEKDAYS_EN = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;

function getCategoryLabel(category: FeastCategory, lang: AppLanguage): string {
  if (lang === 'am') {
    switch (category) {
      case 'lord_major':
        return 'ዐቢይ የጌታ በዓል';
      case 'lord_minor':
        return 'ንኡስ የጌታ በዓል';
      case 'mary':
        return 'የእመቤታችን በዓል';
      case 'annual':
        return 'ዓመታዊ በዓል';
      case 'fast':
        return 'ጾም';
      case 'monthly':
        return 'ወርኃዊ በዓል';
    }
  }
  switch (category) {
    case 'lord_major':
      return 'Major Feast of the Lord';
    case 'lord_minor':
      return 'Minor Feast of the Lord';
    case 'mary':
      return 'Feast of St. Mary';
    case 'annual':
      return 'Annual Feast';
    case 'fast':
      return 'Fast';
    case 'monthly':
      return 'Monthly Commemoration';
  }
}

function getCategoryTextColor(category: FeastCategory): string {
  switch (category) {
    case 'lord_major':
      return 'text-[#166534] dark:text-emerald-400';
    case 'lord_minor':
      return 'text-emerald-800 dark:text-emerald-300';
    case 'mary':
      return 'text-sky-800 dark:text-sky-300';
    case 'fast':
      return 'text-amber-800 dark:text-amber-300';
    default:
      return 'text-slate-600 dark:text-slate-400';
  }
}

export function OrthodoxCalendarView({ lang }: OrthodoxCalendarViewProps) {
  const today = useMemo(() => getTodayEthiopianDate(new Date()), []);

  const [viewMode, setViewMode] = useState<ViewMode>('month');
  const [selectedYear, setSelectedYear] = useState<number>(today.year);
  const [selectedMonth, setSelectedMonth] = useState<number>(today.month);
  const [selectedDay, setSelectedDay] = useState<number>(today.day);

  const [yearFilter, setYearFilter] = useState<YearFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');

  const bahireHasab = useMemo(() => getBahireHasabForYear(selectedYear), [selectedYear]);
  const monthGrid = useMemo(
    () => getOrthodoxMonthGrid(selectedYear, selectedMonth),
    [selectedYear, selectedMonth],
  );
  const allYearFeasts = useMemo(
    () => getAllAnnualAndMovableFeastsForYear(selectedYear),
    [selectedYear],
  );

  const clampedSelectedDay = Math.min(selectedDay, daysInEthiopianMonth(selectedYear, selectedMonth));
  const selectedDayDetails = useMemo(
    () => getOrthodoxDayDetails(selectedYear, selectedMonth, clampedSelectedDay),
    [selectedYear, selectedMonth, clampedSelectedDay],
  );

  const currentMonthFeasts = useMemo(
    () => allYearFeasts.filter((f) => f.month === selectedMonth),
    [allYearFeasts, selectedMonth],
  );

  const filteredYearFeasts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return allYearFeasts.filter((f) => {
      if (yearFilter !== 'all' && f.category !== yearFilter) return false;
      if (!q) return true;
      const monthAm = ETHIOPIAN_MONTHS_AM[f.month - 1] ?? '';
      const monthEn = ETHIOPIAN_MONTHS_EN[f.month - 1] ?? '';
      const haystack = [
        f.nameAm,
        f.nameEn,
        f.detailAm ?? '',
        f.detailEn ?? '',
        monthAm,
        monthEn,
        `${monthAm} ${f.day}`,
        `${monthEn} ${f.day}`,
      ]
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [allYearFeasts, yearFilter, searchQuery]);

  const filteredMonthlyCommemorations = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return MONTHLY_COMMEMORATIONS;
    return MONTHLY_COMMEMORATIONS.filter((item) => {
      const haystack = `${item.day} ቀን ${item.day} ${item.nameAm} ${item.nameEn}`.toLowerCase();
      return haystack.includes(q);
    });
  }, [searchQuery]);

  const goToToday = () => {
    setSelectedYear(today.year);
    setSelectedMonth(today.month);
    setSelectedDay(today.day);
    setViewMode('month');
  };

  const stepMonth = (delta: number) => {
    let nextMonth = selectedMonth + delta;
    let nextYear = selectedYear;
    if (nextMonth > 13) {
      nextMonth = 1;
      nextYear += 1;
    } else if (nextMonth < 1) {
      nextMonth = 13;
      nextYear -= 1;
    }
    setSelectedYear(nextYear);
    setSelectedMonth(nextMonth);
    setSelectedDay((prev) => Math.min(prev, daysInEthiopianMonth(nextYear, nextMonth)));
  };

  const jumpToEthiopianDate = (month: number, day: number) => {
    setSelectedMonth(month);
    setSelectedDay(Math.min(day, daysInEthiopianMonth(selectedYear, month)));
    setViewMode('month');
  };

  const isSelectedToday =
    selectedYear === today.year &&
    selectedMonth === today.month &&
    clampedSelectedDay === today.day;

  const yearLabel = lang === 'am' ? `${selectedYear} ዓ.ም.` : `${selectedYear} E.C.`;
  const monthNames = lang === 'am' ? ETHIOPIAN_MONTHS_AM : ETHIOPIAN_MONTHS_EN;
  const weekdayHeaders = lang === 'am' ? SHORT_WEEKDAYS_AM : SHORT_WEEKDAYS_EN;
  const fullWeekdays = lang === 'am' ? WEEKDAYS_AM : WEEKDAYS_EN;

  return (
    <div className="space-y-6">
      {/* Header & Mode Switcher */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2 className="text-xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
            {lang === 'am'
              ? 'የኢትዮጵያ ኦርቶዶክስ ተዋሕዶ ቀን መቁጠሪያ'
              : 'Ethiopian Orthodox Calendar'}
          </h2>
          <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-600 dark:text-slate-400">
            <span className="font-mono tabular-nums font-medium text-slate-800 dark:text-slate-200">
              {yearLabel}
            </span>
            <span aria-hidden="true">·</span>
            <span>{lang === 'am' ? bahireHasab.evangelistAm : bahireHasab.evangelistEn}</span>
            <span aria-hidden="true">·</span>
            <span>
              {lang === 'am'
                ? `ጳጉሜ ${bahireHasab.isLeapYear ? 6 : 5} ቀን`
                : `Pagume ${bahireHasab.isLeapYear ? 6 : 5} days`}
            </span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums">
              {lang === 'am' ? `ዛሬ፦ ${formatEthiopianOnlyDate(today, 'am')}` : `Today: ${formatEthiopianOnlyDate(today, 'en')}`}
            </span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div
            role="tablist"
            aria-label={lang === 'am' ? 'የቀን መቁጠሪያ እይታ' : 'Calendar view'}
            className="inline-flex items-center gap-1 rounded-lg bg-slate-100 dark:bg-slate-800 p-1"
          >
            {(
              [
                { key: 'month', am: 'ወርኃዊ', en: 'Month' },
                { key: 'year', am: 'ዓመታዊ በዓላት', en: 'Annual Feasts' },
                { key: 'monthly', am: 'ወርኃዊ (1–30)', en: 'Days 1–30' },
              ] as const
            ).map((tab) => {
              const active = viewMode === tab.key;
              return (
                <button
                  key={tab.key}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setViewMode(tab.key)}
                  className={`min-h-[36px] rounded-md px-3 text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer ${
                    active
                      ? 'bg-white dark:bg-slate-900 text-[#166534] dark:text-emerald-400 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  {lang === 'am' ? tab.am : tab.en}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={goToToday}
            className="min-h-[40px] rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3.5 text-xs font-semibold text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800/70 whitespace-nowrap cursor-pointer"
          >
            {lang === 'am' ? 'ዛሬ' : 'Today'}
          </button>
        </div>
      </div>

      {/* MODE 1: MONTHLY ETHIOPIAN CALENDAR GRID + SELECTED DAY DETAILS */}
      {viewMode === 'month' && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 items-start">
          {/* Left Column: Month Navigator + 7-Column Ethiopian Calendar */}
          <section className="lg:col-span-7 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
            {/* Month & Year Controls */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 px-4 py-3.5 sm:px-5">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => stepMonth(-1)}
                  aria-label={lang === 'am' ? 'ያለፈው ወር' : 'Previous month'}
                  className="inline-flex h-10 w-10 items-center justify-center rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/70 cursor-pointer"
                >
                  <ChevronLeft className="h-4 w-4" aria-hidden="true" />
                </button>
                <div className="min-w-[150px] text-center">
                  <div className="text-base font-bold text-slate-900 dark:text-slate-100">
                    {lang === 'am' ? monthGrid.monthNameAm : monthGrid.monthNameEn}{' '}
                    <span className="font-mono tabular-nums">{yearLabel}</span>
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    {lang === 'am'
                      ? `${bahireHasab.evangelistAm} · ${monthGrid.daysCount} ቀናት`
                      : `${bahireHasab.evangelistEn} · ${monthGrid.daysCount} days`}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => stepMonth(1)}
                  aria-label={lang === 'am' ? 'ቀጣዩ ወር' : 'Next month'}
                  className="inline-flex h-10 w-10 items-center justify-center rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/70 cursor-pointer"
                >
                  <ChevronRight className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    const nextY = selectedYear - 1;
                    setSelectedYear(nextY);
                    setSelectedDay((d) => Math.min(d, daysInEthiopianMonth(nextY, selectedMonth)));
                  }}
                  aria-label={lang === 'am' ? 'ያለፈው ዓመት' : 'Previous year'}
                  className="min-h-[36px] rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-2.5 text-xs font-mono tabular-nums font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/70 cursor-pointer"
                >
                  {selectedYear - 1}
                </button>
                <span className="px-1.5 text-xs font-mono tabular-nums font-bold text-[#166534] dark:text-emerald-400">
                  {selectedYear}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    const nextY = selectedYear + 1;
                    setSelectedYear(nextY);
                    setSelectedDay((d) => Math.min(d, daysInEthiopianMonth(nextY, selectedMonth)));
                  }}
                  aria-label={lang === 'am' ? 'ቀጣዩ ዓመት' : 'Next year'}
                  className="min-h-[36px] rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-2.5 text-xs font-mono tabular-nums font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/70 cursor-pointer"
                >
                  {selectedYear + 1}
                </button>
              </div>
            </div>

            {/* 13 Ethiopian Months Quick Strip */}
            <div className="flex items-center gap-1 overflow-x-auto border-b border-slate-100 dark:border-slate-800/80 px-4 py-2.5 sm:px-5">
              {monthNames.map((mName, idx) => {
                const mNum = idx + 1;
                const active = mNum === selectedMonth;
                return (
                  <button
                    key={mNum}
                    type="button"
                    onClick={() => {
                      setSelectedMonth(mNum);
                      setSelectedDay((d) => Math.min(d, daysInEthiopianMonth(selectedYear, mNum)));
                    }}
                    className={`min-h-[32px] shrink-0 rounded-md px-2.5 text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer ${
                      active
                        ? 'bg-[#166534] text-white'
                        : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-slate-100'
                    }`}
                  >
                    {mName}
                  </button>
                );
              })}
            </div>

            {/* Weekday Header Row */}
            <div className="grid grid-cols-7 border-b border-slate-100 dark:border-slate-800/80 bg-slate-50/70 dark:bg-slate-800/60 px-3 py-2 text-center sm:px-4">
              {weekdayHeaders.map((label, idx) => (
                <div
                  key={label}
                  className={`text-[11px] font-semibold ${
                    idx === 0 ? 'text-[#166534] dark:text-emerald-400' : 'text-slate-500 dark:text-slate-400'
                  }`}
                >
                  {label}
                </div>
              ))}
            </div>

            {/* Strictly Ethiopian Day Cells */}
            <div className="grid grid-cols-7 gap-1 p-3 sm:gap-1.5 sm:p-4">
              {Array.from({ length: monthGrid.leadingEmptyCells }).map((_, idx) => (
                <div key={`empty-${idx}`} aria-hidden="true" className="min-h-[64px] sm:min-h-[76px]" />
              ))}

              {monthGrid.cells.map((cell) => {
                const isTodayCell =
                  selectedYear === today.year &&
                  selectedMonth === today.month &&
                  cell.day === today.day;
                const isSelectedCell = cell.day === clampedSelectedDay;
                const isSunday = cell.details.weekdayIndex === 0;
                const feastLabel =
                  lang === 'am' ? cell.primaryFeastLabelAm : cell.primaryFeastLabelEn;

                return (
                  <button
                    key={cell.day}
                    type="button"
                    onClick={() => setSelectedDay(cell.day)}
                    aria-label={`${formatEthiopianOnlyDate(
                      { year: selectedYear, month: selectedMonth, day: cell.day },
                      lang,
                      true,
                    )}${feastLabel ? ` - ${feastLabel}` : ''}`}
                    aria-pressed={isSelectedCell}
                    className={`group flex min-h-[64px] sm:min-h-[76px] flex-col justify-between rounded-lg border p-1.5 sm:p-2 text-left transition-colors cursor-pointer ${
                      isSelectedCell
                        ? 'border-[#166534] bg-[#166534] text-white'
                        : isTodayCell
                          ? 'border-[#166534] bg-emerald-50/60 dark:bg-emerald-950/50 text-slate-900 dark:text-slate-100'
                          : cell.hasMajorOrMarianFeast
                            ? 'border-emerald-200 dark:border-emerald-800/60 bg-emerald-50/35 dark:bg-emerald-950/35 text-slate-900 dark:text-slate-100 hover:bg-emerald-50/70 dark:hover:bg-emerald-950/70'
                            : 'border-slate-100 dark:border-slate-800/80 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 hover:border-slate-300 dark:hover:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800/70'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-1">
                      <span
                        className={`font-mono tabular-nums text-sm font-bold leading-none ${
                          isSelectedCell
                            ? 'text-white'
                            : isSunday || cell.hasMajorOrMarianFeast
                              ? 'text-[#166534] dark:text-emerald-400'
                              : 'text-slate-900 dark:text-slate-100'
                        }`}
                      >
                        {cell.day}
                      </span>
                      {cell.details.fastStatus.isFasting && (
                        <span
                          className={`text-[9px] font-semibold leading-none ${
                            isSelectedCell ? 'text-emerald-100' : 'text-amber-700 dark:text-amber-300'
                          }`}
                        >
                          {lang === 'am' ? 'ጾም' : 'Fast'}
                        </span>
                      )}
                    </div>

                    {feastLabel ? (
                      <div
                        className={`mt-1 line-clamp-2 text-[10px] leading-tight font-medium ${
                          isSelectedCell
                            ? 'text-emerald-50'
                            : cell.hasMajorOrMarianFeast
                              ? 'text-[#166534] dark:text-emerald-400'
                              : 'text-slate-700 dark:text-slate-300'
                        }`}
                      >
                        {feastLabel}
                      </div>
                    ) : (
                      <div
                        className={`mt-1 truncate text-[9px] leading-tight ${
                          isSelectedCell ? 'text-emerald-100/85' : 'text-slate-400 dark:text-slate-500'
                        }`}
                      >
                        {cell.details.monthlyCommemoration
                          ? lang === 'am'
                            ? cell.details.monthlyCommemoration.nameAm.split('፣')[0]
                            : cell.details.monthlyCommemoration.nameEn.split(',')[0]
                          : ''}
                      </div>
                    )}
                  </button>
                );
              })}
            </div>

            {/* Quiet Legend Footer */}
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-slate-100 dark:border-slate-800/80 px-4 py-2.5 text-[11px] text-slate-500 dark:text-slate-400 sm:px-5">
              <span>
                <strong className="font-semibold text-[#166534] dark:text-emerald-400">
                  {lang === 'am' ? 'አረንጓዴ ቀን' : 'Highlighted date'}
                </strong>{' '}
                — {lang === 'am' ? 'ዐቢይ / ንኡስ / የእመቤታችን በዓል' : 'Major / Minor / Marian Feast'}
              </span>
              <span aria-hidden="true">·</span>
              <span>
                <strong className="font-semibold text-amber-700 dark:text-amber-300">
                  {lang === 'am' ? 'ጾም' : 'Fast'}
                </strong>{' '}
                — {lang === 'am' ? 'የጾም ዕለት (ከ7ቱ አጽዋማት)' : 'Fasting day (7 EOTC Fasts)'}
              </span>
            </div>
          </section>

          {/* Right Column: Selected Day Detail & This Month's Feasts */}
          <aside className="lg:col-span-5 space-y-5">
            {/* Selected Ethiopian Day Details */}
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                    {fullWeekdays[selectedDayDetails.weekdayIndex]}
                    {isSelectedToday
                      ? lang === 'am'
                        ? ' · ዛሬ'
                        : ' · Today'
                      : ''}
                  </div>
                  <h3 className="mt-1 text-lg font-bold text-slate-900 dark:text-slate-100 font-mono tabular-nums">
                    {formatEthiopianOnlyDate(
                      { year: selectedYear, month: selectedMonth, day: clampedSelectedDay },
                      lang,
                      false,
                    )}
                  </h3>
                </div>
                <div className="text-right text-xs text-slate-500 dark:text-slate-400">
                  <div>{lang === 'am' ? bahireHasab.evangelistAm : bahireHasab.evangelistEn}</div>
                </div>
              </div>

              {/* Annual / Movable Feasts on Selected Day */}
              <div className="mt-5 border-t border-slate-100 dark:border-slate-800/80 pt-4">
                <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                  {lang === 'am' ? 'የዕለቱ ዓመታዊ / ተንቀሳቃሽ በዓላት' : 'Annual & Movable Feasts'}
                </div>
                {selectedDayDetails.feasts.length === 0 ? (
                  <p className="mt-1.5 text-sm text-slate-500 dark:text-slate-400">
                    {lang === 'am'
                      ? 'በዚህ ቀን የተለየ ዓመታዊ በዓል የለም፤ የዕለቱን ወርኃዊ መታሰቢያ ከታች ይመልከቱ።'
                      : 'No annual feast on this date. See the monthly commemoration below.'}
                  </p>
                ) : (
                  <ul className="mt-2.5 divide-y divide-slate-100 dark:divide-slate-800">
                    {selectedDayDetails.feasts.map((feast) => (
                      <li key={feast.id} className="py-2.5 first:pt-0 last:pb-0">
                        <div className="flex flex-wrap items-baseline justify-between gap-2">
                          <span className="text-sm font-bold text-slate-900 dark:text-slate-100">
                            {lang === 'am' ? feast.nameAm : feast.nameEn}
                          </span>
                          <span className={`text-[11px] font-semibold ${getCategoryTextColor(feast.category)}`}>
                            {getCategoryLabel(feast.category, lang)}
                          </span>
                        </div>
                        {(feast.detailAm || feast.detailEn) && (
                          <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400">
                            {lang === 'am' ? feast.detailAm : feast.detailEn}
                          </p>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              {/* Monthly Commemoration (Days 1..30) */}
              {selectedDayDetails.monthlyCommemoration && (
                <div className="mt-4 border-t border-slate-100 dark:border-slate-800/80 pt-4">
                  <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                    {lang === 'am'
                      ? `ወርኃዊ በዓል (ቀን ${clampedSelectedDay})`
                      : `Monthly Commemoration (Day ${clampedSelectedDay})`}
                  </div>
                  <p className="mt-1 text-sm font-medium text-slate-900 dark:text-slate-100">
                    {lang === 'am'
                      ? selectedDayDetails.monthlyCommemoration.nameAm
                      : selectedDayDetails.monthlyCommemoration.nameEn}
                  </p>
                </div>
              )}

              {/* Fasting Status */}
              <div className="mt-4 border-t border-slate-100 dark:border-slate-800/80 pt-4">
                <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                  {lang === 'am' ? 'የጾም ሁኔታ' : 'Fasting Status'}
                </div>
                {selectedDayDetails.fastStatus.isFasting ? (
                  <p className="mt-1 text-sm font-semibold text-amber-800 dark:text-amber-300">
                    {selectedDayDetails.fastStatus.fasts
                      .map((f) => (lang === 'am' ? f.nameAm : f.nameEn))
                      .join(lang === 'am' ? ' · ' : ' · ')}
                  </p>
                ) : (
                  <p className="mt-1 text-sm text-slate-700 dark:text-slate-300">
                    {lang === 'am'
                      ? 'የፍስክ ቀን (የጾም ቀን አይደለም)'
                      : 'Non-fasting day (Fisik)'}
                  </p>
                )}
              </div>
            </div>

            {/* Feasts in the Currently Selected Month */}
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                  {lang === 'am'
                    ? `በ${monthGrid.monthNameAm} ወር የሚከበሩ በዓላት`
                    : `Feasts & Fasts in ${monthGrid.monthNameEn}`}
                </h3>
                <span className="font-mono tabular-nums text-xs text-slate-500 dark:text-slate-400">
                  {currentMonthFeasts.length}
                </span>
              </div>

              {currentMonthFeasts.length === 0 ? (
                <p className="mt-3 text-xs text-slate-500 dark:text-slate-400">
                  {lang === 'am'
                    ? 'በዚህ ወር ዓመታዊ በዓል አልተመዘገበም።'
                    : 'No annual feasts listed in this month.'}
                </p>
              ) : (
                <ul className="mt-3 divide-y divide-slate-100 dark:divide-slate-800">
                  {currentMonthFeasts.map((feast) => {
                    const isCurrent = feast.day === clampedSelectedDay;
                    return (
                      <li key={feast.id}>
                        <button
                          type="button"
                          onClick={() => setSelectedDay(feast.day)}
                          className={`flex w-full items-start justify-between gap-3 py-2.5 text-left transition-colors cursor-pointer ${
                            isCurrent ? 'text-[#166534] dark:text-emerald-400' : 'hover:text-[#166534]'
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                              {lang === 'am' ? feast.nameAm : feast.nameEn}
                            </div>
                            <div className={`text-[11px] ${getCategoryTextColor(feast.category)}`}>
                              {getCategoryLabel(feast.category, lang)}
                            </div>
                          </div>
                          <span className="shrink-0 font-mono tabular-nums text-xs font-semibold text-slate-700 dark:text-slate-300">
                            {monthNames[feast.month - 1]} {feast.day}
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </aside>
        </div>
      )}

      {/* MODE 2: FULL YEAR FEASTS & BAHIRE HASAB DIRECTORY */}
      {viewMode === 'year' && (
        <div className="space-y-5">
          {/* Bahire Hasab Key Movable Dates Strip (Strictly Ethiopian Dates) */}
          <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                  {lang === 'am'
                    ? `የ${yearLabel} ባሕረ ሐሳብ ተንቀሳቃሽ በዓላትና አጽዋማት`
                    : `Bahire Hasab Movable Feasts & Fasts (${yearLabel})`}
                </h3>
                <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                  {lang === 'am'
                    ? `${bahireHasab.evangelistAm} · ዓመተ ዓለም ${bahireHasab.ameteAlem} · ወንበር ${bahireHasab.wenber} · አበቅቴ ${bahireHasab.abekte} · መጥቅዕ ${bahireHasab.metqi}`
                    : `${bahireHasab.evangelistEn} · Amete Alem ${bahireHasab.ameteAlem} · Wenber ${bahireHasab.wenber} · Abekte ${bahireHasab.abekte} · Metqi ${bahireHasab.metqi}`}
                </p>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setSelectedYear((y) => y - 1)}
                  className="min-h-[36px] rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3 text-xs font-mono tabular-nums font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/70 cursor-pointer"
                >
                  ← {selectedYear - 1}
                </button>
                <span className="px-2 text-xs font-mono tabular-nums font-bold text-[#166534] dark:text-emerald-400">
                  {yearLabel}
                </span>
                <button
                  type="button"
                  onClick={() => setSelectedYear((y) => y + 1)}
                  className="min-h-[36px] rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3 text-xs font-mono tabular-nums font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/70 cursor-pointer"
                >
                  {selectedYear + 1} →
                </button>
              </div>
            </div>

            <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-7">
              {[
                { am: 'ጾመ ነነዌ', en: 'Nineveh', date: bahireHasab.nineveh },
                { am: 'ዐቢይ ጾም', en: 'Great Lent', date: bahireHasab.abiyTsomStart },
                { am: 'ሆሣዕና', en: 'Hosanna', date: bahireHasab.hosanna },
                { am: 'ስቅለት', en: 'Good Friday', date: bahireHasab.siklet },
                { am: 'ትንሣኤ (ፋሲካ)', en: 'Easter', date: bahireHasab.tinsae },
                { am: 'ዕርገት', en: 'Ascension', date: bahireHasab.erget },
                { am: 'ጰራቅሊጦስ', en: 'Pentecost', date: bahireHasab.peraklitos },
              ].map((item) => (
                <button
                  key={item.en}
                  type="button"
                  onClick={() => jumpToEthiopianDate(item.date.month, item.date.day)}
                  className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-800/50 p-3 text-left transition-colors hover:border-[#166534] hover:bg-emerald-50/40 dark:hover:bg-emerald-950/50 cursor-pointer"
                >
                  <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                    {lang === 'am' ? item.am : item.en}
                  </div>
                  <div className="mt-1 font-mono tabular-nums text-sm font-bold text-slate-900 dark:text-slate-100">
                    {monthNames[item.date.month - 1]} {item.date.day}
                  </div>
                </button>
              ))}
            </div>
          </section>

          {/* Search & Category Filters + Full Year Chronological Table */}
          <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
            <div className="flex flex-col gap-3 border-b border-slate-200 dark:border-slate-800 p-4 sm:flex-row sm:items-center sm:justify-between sm:px-5">
              <div className="relative flex-1 max-w-md">
                <Search
                  className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400 dark:text-slate-500"
                  aria-hidden="true"
                />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder={
                    lang === 'am'
                      ? 'በዓል ወይም ወር ይፈልጉ (ምሳሌ፦ ሚካኤል፣ ጥምቀት፣ ማርያም)...'
                      : 'Search feast or Ethiopian month...'
                  }
                  className="min-h-[40px] w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 pl-9 pr-3 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:border-[#166534] focus:outline-none"
                />
              </div>

              <div className="flex flex-wrap items-center gap-1 rounded-lg bg-slate-100 dark:bg-slate-800 p-1">
                {(
                  [
                    { key: 'all', am: 'ሁሉም', en: 'All' },
                    { key: 'lord_major', am: 'ዐበይት የጌታ', en: 'Major Lord' },
                    { key: 'lord_minor', am: 'ንኡሳን የጌታ', en: 'Minor Lord' },
                    { key: 'mary', am: 'የእመቤታችን', en: 'St. Mary' },
                    { key: 'annual', am: 'ዓመታዊ', en: 'Annual' },
                    { key: 'fast', am: 'አጽዋማት', en: 'Fasts' },
                  ] as const
                ).map((flt) => {
                  const active = yearFilter === flt.key;
                  return (
                    <button
                      key={flt.key}
                      type="button"
                      onClick={() => setYearFilter(flt.key)}
                      className={`min-h-[32px] rounded-md px-2.5 text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer ${
                        active
                          ? 'bg-white dark:bg-slate-900 text-[#166534] dark:text-emerald-400 shadow-xs'
                          : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                      }`}
                    >
                      {lang === 'am' ? flt.am : flt.en}
                    </button>
                  );
                })}
              </div>
            </div>

            {filteredYearFeasts.length === 0 ? (
              <div className="px-5 py-10 text-center text-sm text-slate-500 dark:text-slate-400">
                {lang === 'am'
                  ? 'ከፍለጋዎ ጋር የሚዛመድ በዓል አልተገኘም።'
                  : 'No feasts matched your search.'}
              </div>
            ) : (
              <ul className="divide-y divide-slate-100 dark:divide-slate-800">
                {filteredYearFeasts.map((feast) => (
                  <li key={feast.id}>
                    <button
                      type="button"
                      onClick={() => jumpToEthiopianDate(feast.month, feast.day)}
                      className="flex w-full flex-col gap-1 px-4 py-3 text-left transition-colors hover:bg-slate-50 dark:hover:bg-slate-800/70 sm:flex-row sm:items-center sm:justify-between sm:px-5 cursor-pointer"
                    >
                      <div className="min-w-0">
                        <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                          {lang === 'am' ? feast.nameAm : feast.nameEn}
                        </div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-slate-500 dark:text-slate-400">
                          <span className={`font-medium ${getCategoryTextColor(feast.category)}`}>
                            {getCategoryLabel(feast.category, lang)}
                          </span>
                          {(feast.detailAm || feast.detailEn) && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span>{lang === 'am' ? feast.detailAm : feast.detailEn}</span>
                            </>
                          )}
                        </div>
                      </div>
                      <div className="shrink-0 font-mono tabular-nums text-xs font-bold text-slate-800 dark:text-slate-200 sm:text-right">
                        {formatEthiopianOnlyDate(
                          { year: selectedYear, month: feast.month, day: feast.day },
                          lang,
                          true,
                        )}
                      </div>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      )}

      {/* MODE 3: 30 MONTHLY COMMEMORATIONS (ወርኃዊ በዓላት 1–30) */}
      {viewMode === 'monthly' && (
        <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
          <div className="flex flex-col gap-3 border-b border-slate-200 dark:border-slate-800 p-4 sm:flex-row sm:items-center sm:justify-between sm:px-5">
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                {lang === 'am'
                  ? 'ሰላሳው ወርኃዊ በዓላት (በየወሩ ከቀን 1 እስከ 30)'
                  : 'Monthly Commemorations (Days 1–30)'}
              </h3>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                {lang === 'am'
                  ? `ዛሬ የወሩ ${today.day}ኛ ቀን ነው`
                  : `Today is day ${today.day} of the Ethiopian month`}
              </p>
            </div>
            <div className="relative w-full sm:w-72">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400 dark:text-slate-500"
                aria-hidden="true"
              />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={
                  lang === 'am' ? 'ቀን ወይም የቅዱስ ስም ይፈልጉ...' : 'Search day or saint...'
                }
                className="min-h-[40px] w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 pl-9 pr-3 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:border-[#166534] focus:outline-none"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 divide-y divide-slate-100 dark:divide-slate-800 md:grid-cols-2 md:divide-y-0">
            {filteredMonthlyCommemorations.map((item) => {
              const isTodayDay = item.day === today.day && today.month <= 12;
              return (
                <button
                  key={item.day}
                  type="button"
                  onClick={() => {
                    const targetMonth = selectedMonth <= 12 ? selectedMonth : 1;
                    jumpToEthiopianDate(targetMonth, item.day);
                  }}
                  className={`flex items-baseline gap-4 border-b border-slate-100 px-4 py-3 text-left transition-colors hover:bg-slate-50 sm:px-5 cursor-pointer ${
                    isTodayDay ? 'bg-emerald-50/50' : ''
                  }`}
                >
                  <span
                    className={`w-12 shrink-0 font-mono tabular-nums text-sm font-bold ${
                      isTodayDay ? 'text-[#166534] dark:text-emerald-400' : 'text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    {lang === 'am' ? `ቀን ${item.day}` : `Day ${item.day}`}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-medium text-slate-900 dark:text-slate-100">
                      {lang === 'am' ? item.nameAm : item.nameEn}
                    </div>
                    {isTodayDay && (
                      <div className="mt-0.5 text-[11px] font-semibold text-[#166534] dark:text-emerald-400">
                        {lang === 'am' ? 'የዛሬ ወርኃዊ በዓል' : "Today's monthly commemoration"}
                      </div>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
}
