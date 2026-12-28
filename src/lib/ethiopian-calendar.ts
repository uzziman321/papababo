export type CalendarType = 'ethiopian' | 'gregorian';
export type AppLanguage = 'am' | 'en';

export interface EthiopianDate {
  year: number;
  month: number; // 1..13
  day: number; // 1..30 (or 1..5/6 in Pagume)
}

export const ETHIOPIAN_MONTHS_EN = [
  'Meskerem',
  'Tikimt',
  'Hidar',
  'Tahsas',
  'Tir',
  'Yekatit',
  'Megabit',
  'Miazia',
  'Ginbot',
  'Sene',
  'Hamle',
  'Nehase',
  'Pagume',
] as const;

export const ETHIOPIAN_MONTHS_AM = [
  'መስከረም',
  'ጥቅምት',
  'ኅዳር',
  'ታኅሣሥ',
  'ጥር',
  'የካቲት',
  'መጋቢት',
  'ሚያዝያ',
  'ግንቦት',
  'ሰኔ',
  'ሐምሌ',
  'ነሐሴ',
  'ጳጉሜ',
] as const;

export const GREGORIAN_MONTHS_EN = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
] as const;

export const GREGORIAN_MONTHS_AM = [
  'ጃንዋሪ',
  'ፌብሩዋሪ',
  'ማርች',
  'ኤፕሪል',
  'ሜይ',
  'ጁን',
  'ጁላይ',
  'ኦገስት',
  'ሴፕቴምበር',
  'ኦክቶበር',
  'ኖቬምበር',
  'ዲሴምበር',
] as const;

export const WEEKDAYS_EN = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
] as const;

export const WEEKDAYS_AM = [
  'እሑድ',
  'ሰኞ',
  'ማክሰኞ',
  'ረቡዕ',
  'ሐሙስ',
  'ዓርብ',
  'ቅዳሜ',
] as const;

// Julian Day Number offset for the Ethiopian calendar epoch (Aug 29, 8 CE Julian)
const JD_EPOCH_OFFSET_AMETE_MIHRET = 1723856;

function gregorianToJdn(year: number, month: number, day: number): number {
  const a = Math.floor((14 - month) / 12);
  const y = year + 4800 - a;
  const m = month + 12 * a - 3;
  return (
    day +
    Math.floor((153 * m + 2) / 5) +
    365 * y +
    Math.floor(y / 4) -
    Math.floor(y / 100) +
    Math.floor(y / 400) -
    32045
  );
}

function jdnToGregorian(jdn: number): { year: number; month: number; day: number } {
  const a = jdn + 32044;
  const b = Math.floor((4 * a + 3) / 146097);
  const c = a - Math.floor((146097 * b) / 4);
  const d = Math.floor((4 * c + 3) / 1461);
  const e = c - Math.floor((1461 * d) / 4);
  const m = Math.floor((5 * e + 2) / 153);
  const day = e - Math.floor((153 * m + 2) / 5) + 1;
  const month = m + 3 - 12 * Math.floor(m / 10);
  const year = 100 * b + d - 4800 + Math.floor(m / 10);
  return { year, month, day };
}

export function isEthiopianLeapYear(ethiopianYear: number): boolean {
  return (ethiopianYear + 1) % 4 === 0;
}

export function daysInEthiopianMonth(ethiopianYear: number, month: number): number {
  if (month < 1 || month > 13) return 30;
  if (month === 13) return isEthiopianLeapYear(ethiopianYear) ? 6 : 5;
  return 30;
}

export function gregorianToEthiopian(year: number, month: number, day: number): EthiopianDate {
  const jdn = gregorianToJdn(year, month, day);
  const r = (jdn - JD_EPOCH_OFFSET_AMETE_MIHRET) % 1461;
  const n = (r % 365) + 365 * Math.floor(r / 1460);
  const ethYear =
    4 * Math.floor((jdn - JD_EPOCH_OFFSET_AMETE_MIHRET) / 1461) +
    Math.floor(r / 365) -
    Math.floor(r / 1460);
  const ethMonth = Math.floor(n / 30) + 1;
  const ethDay = (n % 30) + 1;
  return { year: ethYear, month: ethMonth, day: ethDay };
}

export function ethiopianToGregorian(
  ethYear: number,
  ethMonth: number,
  ethDay: number,
): { year: number; month: number; day: number } {
  const jdn =
    JD_EPOCH_OFFSET_AMETE_MIHRET +
    365 +
    365 * (ethYear - 1) +
    Math.floor(ethYear / 4) +
    30 * ethMonth +
    ethDay -
    31;
  return jdnToGregorian(jdn);
}

// Extracts date/time components strictly in East Africa Time (Africa/Addis_Ababa, UTC+3)
export function getEatDateParts(date: Date = new Date()): {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  weekdayIndex: number;
} {
  const eatMs = date.getTime() + 3 * 60 * 60 * 1000;
  const shifted = new Date(eatMs);
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
    hour: shifted.getUTCHours(),
    minute: shifted.getUTCMinutes(),
    weekdayIndex: shifted.getUTCDay(),
  };
}

export function formatParishDate(
  date: Date,
  _calendar: CalendarType,
  lang: AppLanguage,
  includeWeekday = false,
): string {
  const eat = getEatDateParts(date);
  const weekday = lang === 'am' ? WEEKDAYS_AM[eat.weekdayIndex] : WEEKDAYS_EN[eat.weekdayIndex];
  const ec = gregorianToEthiopian(eat.year, eat.month, eat.day);
  const monthName =
    lang === 'am' ? ETHIOPIAN_MONTHS_AM[ec.month - 1] : ETHIOPIAN_MONTHS_EN[ec.month - 1];

  if (lang === 'am') {
    const formattedAm = `${monthName} ${ec.day} ቀን ${ec.year} ዓ.ም.`;
    return includeWeekday ? `${weekday}፣ ${formattedAm}` : formattedAm;
  }
  const formattedEn = `${monthName} ${ec.day}, ${ec.year} E.C.`;
  return includeWeekday ? `${weekday}, ${formattedEn}` : formattedEn;
}

export function getEthiopianHourParts(hour24: number): {
  ethHour: number;
  periodAm: string;
  periodEn: string;
} {
  const normalized = ((Math.floor(hour24) % 24) + 24) % 24;
  const ethHour = ((normalized + 6) % 12) || 12;
  if (normalized >= 6 && normalized < 12) {
    return { ethHour, periodAm: 'ጠዋት', periodEn: 'Morning' };
  }
  if (normalized === 12) {
    return { ethHour, periodAm: 'ቀን', periodEn: 'Noon' };
  }
  if (normalized > 12 && normalized < 18) {
    return { ethHour, periodAm: 'ከሰዓት', periodEn: 'Afternoon' };
  }
  if (normalized >= 18) {
    return { ethHour, periodAm: 'ምሽት', periodEn: 'Evening' };
  }
  return { ethHour, periodAm: 'ሌሊት', periodEn: 'Night' };
}

export function formatEatTime(date: Date, lang: AppLanguage): string {
  const eat = getEatDateParts(date);
  const mm = String(eat.minute).padStart(2, '0');
  const { ethHour, periodAm, periodEn } = getEthiopianHourParts(eat.hour);

  if (lang === 'am') {
    return `${periodAm} ${ethHour}:${mm} ሰዓት`;
  }
  return `${periodEn} ${ethHour}:${mm} (Eth.)`;
}

export function formatEatDateStringToEthiopian(yyyyMmDd: string, lang: AppLanguage): string {
  const parts = yyyyMmDd.split('-').map(Number);
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) {
    return yyyyMmDd;
  }
  const ec = gregorianToEthiopian(parts[0], parts[1], parts[2]);
  const monthName =
    lang === 'am' ? ETHIOPIAN_MONTHS_AM[ec.month - 1] : ETHIOPIAN_MONTHS_EN[ec.month - 1];
  return lang === 'am'
    ? `${monthName} ${ec.day} ቀን ${ec.year} ዓ.ም.`
    : `${monthName} ${ec.day}, ${ec.year} E.C.`;
}

export function formatEtb(amount: number, lang: AppLanguage): string {
  const formatted = new Intl.NumberFormat('en-US', {
    maximumFractionDigits: 0,
  }).format(amount);
  return lang === 'am' ? `${formatted} ብር` : `${formatted} ETB`;
}
