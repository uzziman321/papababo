import {
  ETHIOPIAN_MONTHS_AM,
  ETHIOPIAN_MONTHS_EN,
  WEEKDAYS_AM,
  WEEKDAYS_EN,
  daysInEthiopianMonth,
  getEatDateParts,
  gregorianToEthiopian,
  isEthiopianLeapYear,
  type AppLanguage,
  type EthiopianDate,
} from './ethiopian-calendar.ts';

export type FeastCategory =
  | 'lord_major'
  | 'lord_minor'
  | 'mary'
  | 'annual'
  | 'fast'
  | 'monthly';

export interface OrthodoxFeastEntry {
  id: string;
  category: FeastCategory;
  nameAm: string;
  nameEn: string;
  detailAm?: string;
  detailEn?: string;
  month: number; // 1..13
  day: number; // 1..30
  isMovable?: boolean;
}

export interface FastStatusInfo {
  isFasting: boolean;
  fasts: Array<{ nameAm: string; nameEn: string }>;
}

export interface OrthodoxDayDetails {
  year: number;
  month: number;
  day: number;
  weekdayIndex: number; // 0 = Sunday .. 6 = Saturday
  weekdayAm: string;
  weekdayEn: string;
  feasts: OrthodoxFeastEntry[]; // annual, major, minor, Marian, movable
  monthlyCommemoration: {
    day: number;
    nameAm: string;
    nameEn: string;
  } | null;
  fastStatus: FastStatusInfo;
}

export interface BahireHasabResult {
  year: number;
  ameteAlem: number;
  evangelistAm: string;
  evangelistEn: string;
  isYohannesYear: boolean;
  isLeapYear: boolean;
  medeb: number;
  wenber: number;
  abekte: number;
  metqi: number;
  metqiMonth: number;
  tewsak: number;
  mebajaHamer: number;
  nineveh: EthiopianDate;
  abiyTsomStart: EthiopianDate;
  debreZeyit: EthiopianDate;
  hosanna: EthiopianDate;
  tseloteHamus: EthiopianDate;
  siklet: EthiopianDate;
  qedamSiur: EthiopianDate;
  tinsae: EthiopianDate;
  rikbeKahinat: EthiopianDate;
  erget: EthiopianDate;
  peraklitos: EthiopianDate;
  hawaryatFastStart: EthiopianDate;
}

// Julian Day Number offset for Ethiopian epoch (Meskerem 1, 1 E.C.)
const JD_EPOCH_OFFSET_AMETE_MIHRET = 1723856;

export function ethiopianDateToJdn(year: number, month: number, day: number): number {
  return (
    JD_EPOCH_OFFSET_AMETE_MIHRET +
    365 +
    365 * (year - 1) +
    Math.floor(year / 4) +
    30 * month +
    day -
    31
  );
}

/** 0 = Sunday (እሑድ) .. 6 = Saturday (ቅዳሜ) */
export function getEthiopianWeekdayIndex(year: number, month: number, day: number): number {
  const jdn = ethiopianDateToJdn(year, month, day);
  return (((jdn + 1) % 7) + 7) % 7;
}

export function getTodayEthiopianDate(now: Date = new Date()): EthiopianDate {
  const eat = getEatDateParts(now);
  return gregorianToEthiopian(eat.year, eat.month, eat.day);
}

/** Converts (month, day) within the same Ethiopian year to 0-based day-of-year (0..365). */
function toDayOfYear(month: number, day: number): number {
  return (month - 1) * 30 + (day - 1);
}

function fromDayOfYear(year: number, doy: number): EthiopianDate {
  const month = Math.floor(doy / 30) + 1;
  const day = (doy % 30) + 1;
  return { year, month, day };
}

function addDaysWithinYear(date: EthiopianDate, delta: number): EthiopianDate {
  return fromDayOfYear(date.year, toDayOfYear(date.month, date.day) + delta);
}

const TEWSAK_BY_WEEKDAY: Record<number, number> = {
  6: 8, // ቅዳሜ (Saturday)
  0: 7, // እሑድ (Sunday)
  1: 6, // ሰኞ (Monday)
  2: 5, // ማክሰኞ (Tuesday)
  3: 4, // ረቡዕ (Wednesday)
  4: 3, // ሐሙስ (Thursday)
  5: 2, // ዓርብ (Friday)
};

export function getEvangelistForYear(ethYear: number): {
  am: string;
  en: string;
  isYohannes: boolean;
} {
  const rem = (((5500 + ethYear) % 4) + 4) % 4;
  if (rem === 0) return { am: 'ዘመነ ዮሐንስ', en: 'Year of St. John', isYohannes: true };
  if (rem === 1) return { am: 'ዘመነ ማቴዎስ', en: 'Year of St. Matthew', isYohannes: false };
  if (rem === 2) return { am: 'ዘመነ ማርቆስ', en: 'Year of St. Mark', isYohannes: false };
  return { am: 'ዘመነ ሉቃስ', en: 'Year of St. Luke', isYohannes: false };
}

const bahireHasabCache = new Map<number, BahireHasabResult>();

export function getBahireHasabForYear(ethYear: number): BahireHasabResult {
  const cached = bahireHasabCache.get(ethYear);
  if (cached) return cached;

  const ameteAlem = 5500 + ethYear;
  const ev = getEvangelistForYear(ethYear);
  const medeb = ((ameteAlem % 19) + 19) % 19;
  const wenber = medeb === 0 ? 18 : medeb - 1;
  const abekte = (wenber * 11) % 30;
  const metqi = wenber === 0 ? 30 : (wenber * 19) % 30;
  const metqiMonth = metqi > 14 ? 1 : 2; // Meskerem if > 14, Tikimt if <= 14

  const metqiWeekday = getEthiopianWeekdayIndex(ethYear, metqiMonth, metqi);
  const tewsak = TEWSAK_BY_WEEKDAY[metqiWeekday] ?? 7;
  const mebajaRaw = metqi + tewsak;
  const mebajaHamer = mebajaRaw > 30 ? mebajaRaw - 30 : mebajaRaw;
  const ninevehMonth = metqiMonth === 1 ? (mebajaRaw > 30 ? 6 : 5) : 6; // Tir (5) or Yekatit (6)

  const nineveh: EthiopianDate = { year: ethYear, month: ninevehMonth, day: mebajaHamer };
  const abiyTsomStart = addDaysWithinYear(nineveh, 14);
  const debreZeyit = addDaysWithinYear(nineveh, 41);
  const hosanna = addDaysWithinYear(nineveh, 62);
  const tseloteHamus = addDaysWithinYear(nineveh, 66);
  const siklet = addDaysWithinYear(nineveh, 67);
  const qedamSiur = addDaysWithinYear(nineveh, 68);
  const tinsae = addDaysWithinYear(nineveh, 69);
  const rikbeKahinat = addDaysWithinYear(nineveh, 93);
  const erget = addDaysWithinYear(nineveh, 108);
  const peraklitos = addDaysWithinYear(nineveh, 118);
  const hawaryatFastStart = addDaysWithinYear(nineveh, 119);

  const result: BahireHasabResult = {
    year: ethYear,
    ameteAlem,
    evangelistAm: ev.am,
    evangelistEn: ev.en,
    isYohannesYear: ev.isYohannes,
    isLeapYear: isEthiopianLeapYear(ethYear),
    medeb,
    wenber,
    abekte,
    metqi,
    metqiMonth,
    tewsak,
    mebajaHamer,
    nineveh,
    abiyTsomStart,
    debreZeyit,
    hosanna,
    tseloteHamus,
    siklet,
    qedamSiur,
    tinsae,
    rikbeKahinat,
    erget,
    peraklitos,
    hawaryatFastStart,
  };

  if (bahireHasabCache.size > 40) {
    bahireHasabCache.clear();
  }
  bahireHasabCache.set(ethYear, result);
  return result;
}

/** Monthly Commemorations (ወርኃዊ በዓላት) — Ethiopian Days 1 through 30 */
export const MONTHLY_COMMEMORATIONS: ReadonlyArray<{
  day: number;
  nameAm: string;
  nameEn: string;
}> = [
  { day: 1, nameAm: 'ልደታ ለማርያም፣ ቅዱስ ራጉኤል፣ ነቢዩ ኤልያስ', nameEn: 'Lideta (Nativity of St. Mary), St. Raguel, Prophet Elijah' },
  { day: 2, nameAm: 'ቅዱስ ታዴዎስ፣ አባ ጉባ', nameEn: 'St. Thaddeus, Abba Guba' },
  { day: 3, nameAm: 'በዓታ ለማርያም፣ ቅዱስ ፋኑኤል፣ አቡነ ዜና ማርቆስ', nameEn: 'Ba’ata (Presentation of St. Mary), St. Phanuel' },
  { day: 4, nameAm: 'ቅዱስ ዮሐንስ ወልደ ነጐድጓድ', nameEn: 'St. John the Evangelist' },
  { day: 5, nameAm: 'አቡነ ገብረ መንፈስ ቅዱስ፣ ቅዱስ ጴጥሮስና ቅዱስ ጳውሎስ', nameEn: 'Abune Gebre Menfes Kidus, Sts. Peter & Paul' },
  { day: 6, nameAm: 'ቁስቋም ማርያም፣ ቅድስት አርሴማ', nameEn: 'Kuskuam St. Mary, St. Arsema' },
  { day: 7, nameAm: 'ቅድስት ሥላሴ', nameEn: 'Holy Trinity (Kidist Selassie)' },
  { day: 8, nameAm: 'አርባዕቱ እንስሳ፣ ቅዱስ ኪሮስ', nameEn: 'Four Living Creatures, St. Kiros' },
  { day: 9, nameAm: 'ቅዱስ ቶማስ ሐዋርያ፣ 318ቱ ሊቃውንት', nameEn: 'St. Thomas the Apostle, 318 Fathers of Nicaea' },
  { day: 10, nameAm: 'ቅዱስ መስቀል', nameEn: 'The Holy Cross (Meskel)' },
  { day: 11, nameAm: 'ቅዱስ ያሬድ፣ ቅድስት ሐና፣ ቅዱስ ፋሲለደስ', nameEn: 'St. Yared, St. Hannah, St. Fasilides' },
  { day: 12, nameAm: 'ቅዱስ ሚካኤል ሊቀ መላእክት፣ ቅዱስ ላሊበላ', nameEn: 'Archangel St. Michael, St. Lalibela' },
  { day: 13, nameAm: 'እግዚአብሔር አብ፣ ቅዱስ ሩፋኤል፣ አቡነ ዘርዓ ብሩክ', nameEn: 'God the Father, Archangel St. Raphael' },
  { day: 14, nameAm: 'አቡነ አረጋዊ፣ አባ ገብረ ክርስቶስ', nameEn: 'Abune Aregawi, Abba Gebre Kristos' },
  { day: 15, nameAm: 'ቅዱስ ቂርቆስና ቅድስት ኢየሉጣ', nameEn: 'St. Cyriacus (Kirkos) & St. Julitta' },
  { day: 16, nameAm: 'ኪዳነ ምሕረት', nameEn: 'Covenant of Mercy (Kidane Mihret)' },
  { day: 17, nameAm: 'ቅዱስ እስጢፋኖስ ቀዳሜ ሰማዕት፣ አባ ገሪማ', nameEn: 'St. Stephen the Protomartyr, Abba Garima' },
  { day: 18, nameAm: 'ቅዱስ ፊልጶስ፣ አቡነ ኤዎስጣቴዎስ', nameEn: 'St. Philip, Abune Ewostatewos' },
  { day: 19, nameAm: 'ቅዱስ ገብርኤል ሊቀ መላእክት', nameEn: 'Archangel St. Gabriel' },
  { day: 20, nameAm: 'ሕንፀተ ቤተ ክርስቲያን (ቅዳሴ ቤቷ)፣ ነቢዩ ኤልሳዕ', nameEn: 'Consecration of St. Mary Church, Prophet Elisha' },
  { day: 21, nameAm: 'እመቤታችን ቅድስት ድንግል ማርያም', nameEn: 'Our Lady St. Mary (Monthly Feast)' },
  { day: 22, nameAm: 'ቅዱስ ዑራኤል ሊቀ መላእክት፣ ቅዱስ ደቅስዮስ', nameEn: 'Archangel St. Uriel, St. Dexius' },
  { day: 23, nameAm: 'ቅዱስ ጊዮርጊስ ሊቀ ሰማዕታት', nameEn: 'St. George (Kidus Giorgis)' },
  { day: 24, nameAm: 'አቡነ ተክለ ሃይማኖት፣ 24ቱ ካህናተ ሰማይ', nameEn: 'Abune Tekle Haymanot, 24 Heavenly Priests' },
  { day: 25, nameAm: 'ቅዱስ መርቆሬዎስ', nameEn: 'St. Mercurius (Merkorewos)' },
  { day: 26, nameAm: 'አቡነ ሀብተ ማርያም፣ አባ ሰላማ ከሣቴ ብርሃን', nameEn: 'Abune Habte Mariam, Abba Selama' },
  { day: 27, nameAm: 'መድኃኔዓለም', nameEn: 'Savior of the World (Medhane Alem)' },
  { day: 28, nameAm: 'ቅዱስ አማኑኤል፣ አብርሃም፣ ይስሐቅና ያዕቆብ', nameEn: 'Emmanuel, Patriarchs Abraham, Isaac & Jacob' },
  { day: 29, nameAm: 'በዓለ ወልድ', nameEn: 'Feast of the Son (Be’ale Wold)' },
  { day: 30, nameAm: 'ቅዱስ ማርቆስ ወንጌላዊ፣ መጥምቀ መለኮት ቅዱስ ዮሐንስ', nameEn: 'St. Mark the Evangelist, St. John the Baptist' },
];

interface FixedFeastDef {
  id: string;
  month: number;
  day: number;
  category: Exclude<FeastCategory, 'monthly'>;
  nameAm: string;
  nameEn: string;
  detailAm?: string;
  detailEn?: string;
}

const FIXED_ANNUAL_FEASTS: readonly FixedFeastDef[] = [
  // መስከረም (Month 1)
  { id: 'mesk-1', month: 1, day: 1, category: 'annual', nameAm: 'እንቁጣጣሽ (ቅዱስ ዮሐንስ)', nameEn: 'Enkutatash (Ethiopian New Year / St. John)', detailAm: 'የኢትዮጵያ አዲስ ዓመት መባቻ', detailEn: 'Ethiopian New Year & St. John the Baptist' },
  { id: 'mesk-10', month: 1, day: 10, category: 'annual', nameAm: 'ዓፄ መስቀል', nameEn: 'Atse Meskel', detailAm: 'ግማደ መስቀሉ ወደ ኢትዮጵያ የገባበት መታሰቢያ', detailEn: 'Arrival of the True Cross fragment in Ethiopia' },
  { id: 'mesk-16', month: 1, day: 16, category: 'lord_minor', nameAm: 'ደመራ (የመስቀል ዋዜማ)', nameEn: 'Demera (Eve of Meskel)', detailAm: 'የመስቀል በዓል ዋዜማ', detailEn: 'Bonfire vigil of the Finding of the True Cross' },
  { id: 'mesk-17', month: 1, day: 17, category: 'lord_minor', nameAm: 'በዓለ መስቀል', nameEn: 'Meskel (Finding of the True Cross)', detailAm: 'ከ9ኙ ንኡሳን የጌታ በዓላት አንዱ', detailEn: 'One of the 9 Minor Feasts of the Lord' },
  { id: 'mesk-21', month: 1, day: 21, category: 'mary', nameAm: 'ግሸን ማርያም', nameEn: 'Gishen St. Mary', detailAm: 'ግማደ መስቀሉ በግሸን ደብረ ከርቤ ያረፈበት', detailEn: 'Annual pilgrimage feast of Gishen Debre Kerbe' },
  { id: 'mesk-29', month: 1, day: 29, category: 'annual', nameAm: 'ቅድስት አርሴማ', nameEn: 'St. Arsema', detailAm: 'የሰማዕቷ ቅድስት አርሴማ ዓመታዊ በዓል', detailEn: 'Annual feast of St. Arsema the Martyr' },

  // ጥቅምት (Month 2)
  { id: 'tik-5', month: 2, day: 5, category: 'annual', nameAm: 'አቡነ ገብረ መንፈስ ቅዱስ', nameEn: 'Abune Gebre Menfes Kidus', detailAm: 'ዓመታዊ የዝቋላ አቦ በዓል', detailEn: 'Annual feast of Abune Gebre Menfes Kidus' },
  { id: 'tik-14', month: 2, day: 14, category: 'annual', nameAm: 'አቡነ አረጋዊ', nameEn: 'Abune Aregawi', detailAm: 'የደብረ ዳሞ ጻድቅ አቡነ አረጋዊ ዓመታዊ በዓል', detailEn: 'Annual feast of Abune Aregawi of Debre Damo' },
  { id: 'tik-27', month: 2, day: 27, category: 'annual', nameAm: 'መድኃኔዓለም', nameEn: 'Medhane Alem', detailAm: 'የጥቅምት መድኃኔዓለም ዓመታዊ በዓል', detailEn: 'Annual feast of Medhane Alem (Savior of the World)' },

  // ኅዳር (Month 3)
  { id: 'hid-6', month: 3, day: 6, category: 'mary', nameAm: 'ቁስቋም ማርያም', nameEn: 'Kuskuam St. Mary', detailAm: 'እመቤታችን ከግብጽ ስደት የተመለሰችበት', detailEn: 'Return of St. Mary and the Lord from exile in Egypt' },
  { id: 'hid-8', month: 3, day: 8, category: 'annual', nameAm: 'አርባዕቱ እንስሳ', nameEn: 'The Four Living Creatures', detailAm: 'የአርባዕቱ እንስሳ ዓመታዊ በዓል', detailEn: 'Annual feast of the Four Heavenly Living Creatures' },
  { id: 'hid-12', month: 3, day: 12, category: 'annual', nameAm: 'ኅዳር ቅዱስ ሚካኤል', nameEn: 'Hidar St. Michael', detailAm: 'የሊቀ መላእክት ቅዱስ ሚካኤል ዓመታዊ በዓል', detailEn: 'Annual feast of Archangel St. Michael' },
  { id: 'hid-21', month: 3, day: 21, category: 'mary', nameAm: 'ኅዳር ጽዮን', nameEn: 'Hidar Tsion (St. Mary of Zion)', detailAm: 'የአክሱም ጽዮን ማርያም ታላቅ ዓመታዊ በዓል', detailEn: 'Great annual feast of St. Mary of Zion' },
  { id: 'hid-24', month: 3, day: 24, category: 'annual', nameAm: 'ሃያ አራቱ ካህናተ ሰማይ', nameEn: '24 Heavenly Priests', detailAm: 'የ24ቱ ካህናተ ሰማይ ዓመታዊ በዓል', detailEn: 'Annual feast of the 24 Priests of Heaven' },
  { id: 'hid-25', month: 3, day: 25, category: 'annual', nameAm: 'ቅዱስ መርቆሬዎስ', nameEn: 'St. Mercurius', detailAm: 'የሰማዕቱ ቅዱስ መርቆሬዎስ ዓመታዊ በዓል', detailEn: 'Annual feast of St. Mercurius the Martyr' },

  // ታኅሣሥ (Month 4) — Note: ገና, ገሐድ, ስብከት, ብርሃን, ኖላዊ are added dynamically per Evangelist year!
  { id: 'tah-3', month: 4, day: 3, category: 'mary', nameAm: 'በዓታ ለማርያም', nameEn: 'Ba’ata le-Mariam', detailAm: 'እመቤታችን በ3 ዓመቷ ወደ ቤተ መቅደስ የገባችበት', detailEn: 'Entry of St. Mary into the Temple' },
  { id: 'tah-13', month: 4, day: 13, category: 'annual', nameAm: 'ቅዱስ ሩፋኤል', nameEn: 'Archangel St. Raphael', detailAm: 'የታኅሣሥ ቅዱስ ሩፋኤል በዓል', detailEn: 'Feast of Archangel St. Raphael' },
  { id: 'tah-19', month: 4, day: 19, category: 'annual', nameAm: 'ታኅሣሥ ቅዱስ ገብርኤል (ቁልቢ)', nameEn: 'Tahsas St. Gabriel (Kulubi)', detailAm: 'ሠለስቱ ደቂቅን ከእሳት ያዳነበት ዓመታዊ በዓል', detailEn: 'Annual feast of St. Gabriel saving the Three Youths' },
  { id: 'tah-22', month: 4, day: 22, category: 'annual', nameAm: 'ቅዱስ ደቅስዮስ', nameEn: 'St. Dexius', detailAm: 'የቅዱስ ደቅስዮስ ዓመታዊ በዓል', detailEn: 'Annual feast of St. Dexius' },
  { id: 'tah-24', month: 4, day: 24, category: 'annual', nameAm: 'ልደቱ ለአቡነ ተክለ ሃይማኖት', nameEn: 'Nativity of Abune Tekle Haymanot', detailAm: 'የጻድቁ አቡነ ተክለ ሃይማኖት ልደት', detailEn: 'Birth of St. Abune Tekle Haymanot' },

  // ጥር (Month 5)
  { id: 'tir-4', month: 5, day: 4, category: 'annual', nameAm: 'ቅዱስ ዮሐንስ ወንጌላዊ', nameEn: 'St. John the Evangelist', detailAm: 'የወንጌላዊው ቅዱስ ዮሐንስ ዓመታዊ በዓል', detailEn: 'Annual feast of St. John the Evangelist' },
  { id: 'tir-6', month: 5, day: 6, category: 'lord_minor', nameAm: 'ግዝረት', nameEn: 'Circumcision of the Lord (Gizret)', detailAm: 'ከ9ኙ ንኡሳን የጌታ በዓላት አንዱ', detailEn: 'One of the 9 Minor Feasts of the Lord' },
  { id: 'tir-7', month: 5, day: 7, category: 'annual', nameAm: 'ጥር ቅድስት ሥላሴ', nameEn: 'Tir Holy Trinity', detailAm: 'የቅድስት ሥላሴ ዓመታዊ በዓል', detailEn: 'Annual feast of the Holy Trinity' },
  { id: 'tir-10', month: 5, day: 10, category: 'fast', nameAm: 'ከተራ (ጾመ ገሐድ)', nameEn: 'Ketera (Eve of Timket / Gahad Fast)', detailAm: 'ታቦታት ወደ ባሕረ ጥምቀት የሚወጡበትና የጾመ ገሐድ ዕለት', detailEn: 'Procession of Tabots and Vigil Fast of Timket' },
  { id: 'tir-11', month: 5, day: 11, category: 'lord_major', nameAm: 'ጥምቀት', nameEn: 'Timket (Epiphany)', detailAm: 'ከ9ኙ ዐበይት የጌታ በዓላት አንዱ — የጌታችን ጥምቀት', detailEn: 'One of the 9 Major Feasts of the Lord — Baptism of Christ' },
  { id: 'tir-12', month: 5, day: 12, category: 'lord_minor', nameAm: 'ቃና ዘገሊላ (እና ቅዱስ ሚካኤል)', nameEn: 'Kana ze-Galila (Wedding at Cana)', detailAm: 'ከ9ኙ ንኡሳን የጌታ በዓላት አንዱ', detailEn: 'One of the 9 Minor Feasts of the Lord — First Miracle at Cana' },
  { id: 'tir-15', month: 5, day: 15, category: 'annual', nameAm: 'ቅዱስ ቂርቆስ', nameEn: 'St. Cyriacus (Kirkos)', detailAm: 'የሕፃኑ ቅዱስ ቂርቆስና የእናቱ ቅድስት ኢየሉጣ በዓል', detailEn: 'Annual feast of St. Kirkos & St. Julitta' },
  { id: 'tir-18', month: 5, day: 18, category: 'annual', nameAm: 'ጥር ቅዱስ ጊዮርጊስ', nameEn: 'Tir St. George', detailAm: 'የቅዱስ ጊዮርጊስ ዓመታዊ በዓል', detailEn: 'Annual feast of St. George' },
  { id: 'tir-21', month: 5, day: 21, category: 'mary', nameAm: 'አስተርእዮ ማርያም (ዕረፍታ)', nameEn: 'Aster’eyo St. Mary (Dormition)', detailAm: 'የእመቤታችን ዕረፍት ዓመታዊ በዓል', detailEn: 'Dormition of St. Mary' },
  { id: 'tir-22', month: 5, day: 22, category: 'annual', nameAm: 'ቅዱስ ዑራኤል', nameEn: 'Archangel St. Uriel', detailAm: 'የሊቀ መላእክት ቅዱስ ዑራኤል በዓል', detailEn: 'Feast of Archangel St. Uriel' },

  // የካቲት (Month 6)
  { id: 'yek-8', month: 6, day: 8, category: 'lord_minor', nameAm: 'ልደተ ስምዖን', nameEn: 'Lidete Sim’on (Presentation in the Temple)', detailAm: 'ከ9ኙ ንኡሳን የጌታ በዓላት አንዱ — ጌታችን በ40 ቀኑ ወደ ቤተ መቅደስ የገባበት', detailEn: 'One of the 9 Minor Feasts of the Lord — Presentation of Christ' },
  { id: 'yek-16', month: 6, day: 16, category: 'mary', nameAm: 'ኪዳነ ምሕረት', nameEn: 'Kidane Mihret (Covenant of Mercy)', detailAm: 'እመቤታችን የምሕረት ቃል ኪዳን የተቀበለችበት', detailEn: 'Annual feast of the Covenant of Mercy granted to St. Mary' },

  // መጋቢት (Month 7)
  { id: 'meg-5', month: 7, day: 5, category: 'annual', nameAm: 'አቡነ ገብረ መንፈስ ቅዱስ (ዕረፍታቸው)', nameEn: 'Abune Gebre Menfes Kidus', detailAm: 'የጻድቁ ዕረፍት ዓመታዊ በዓል', detailEn: 'Annual commemoration of Abune Gebre Menfes Kidus' },
  { id: 'meg-10', month: 7, day: 10, category: 'lord_minor', nameAm: 'መጋቢት መስቀል (የመስቀል መገኘት)', nameEn: 'Megabit Meskel', detailAm: 'ቅድስት ዕሌኒ ቅዱስ መስቀሉን ያገኘችበት ዕለት', detailEn: 'Commemoration of Empress Helena finding the True Cross' },
  { id: 'meg-27', month: 7, day: 27, category: 'annual', nameAm: 'መጋቢት መድኃኔዓለም', nameEn: 'Megabit Medhane Alem', detailAm: 'የመድኃኔዓለም ታላቅ ዓመታዊ በዓል', detailEn: 'Great annual feast of Medhane Alem' },
  { id: 'meg-29', month: 7, day: 29, category: 'lord_major', nameAm: 'ብስራት (በዓለ ወልድ)', nameEn: 'Bisrat (Annunciation)', detailAm: 'ከ9ኙ ዐበይት የጌታ በዓላት አንዱ — ቅዱስ ገብርኤል ለእመቤታችን ያበሰረበት', detailEn: 'One of the 9 Major Feasts of the Lord — Annunciation' },

  // ሚያዝያ (Month 8)
  { id: 'mia-23', month: 8, day: 23, category: 'annual', nameAm: 'ሚያዝያ ቅዱስ ጊዮርጊስ', nameEn: 'Miazia St. George', detailAm: 'የሊቀ ሰማዕታት ቅዱስ ጊዮርጊስ ሰማዕትነት ዓመታዊ በዓል', detailEn: 'Great annual feast of St. George the Martyr' },
  { id: 'mia-30', month: 8, day: 30, category: 'annual', nameAm: 'ቅዱስ ማርቆስ ወንጌላዊ', nameEn: 'St. Mark the Evangelist', detailAm: 'የወንጌላዊው ቅዱስ ማርቆስ ዓመታዊ በዓል', detailEn: 'Annual feast of St. Mark the Evangelist' },

  // ግንቦት (Month 9)
  { id: 'gin-1', month: 9, day: 1, category: 'mary', nameAm: 'ልደታ ለማርያም', nameEn: 'Lideta (Nativity of St. Mary)', detailAm: 'የእመቤታችን ቅድስት ድንግል ማርያም ልደት', detailEn: 'Birth of Our Lady St. Mary' },
  { id: 'gin-11', month: 9, day: 11, category: 'annual', nameAm: 'ቅዱስ ያሬድ', nameEn: 'St. Yared', detailAm: 'የኢትዮጵያ ዜማ ደራሲ ቅዱስ ያሬድ ዓመታዊ በዓል', detailEn: 'Annual feast of St. Yared the Hymnographer' },
  { id: 'gin-12', month: 9, day: 12, category: 'annual', nameAm: 'ፍልሰተ ዓፅሙ ለአቡነ ተክለ ሃይማኖት', nameEn: 'Translation of Relics of Abune Tekle Haymanot', detailAm: 'የጻድቁ ፍልሰተ ዓፅም መታሰቢያ', detailEn: 'Annual feast of Abune Tekle Haymanot (Ginbot 12)' },
  { id: 'gin-21', month: 9, day: 21, category: 'mary', nameAm: 'ደብረ ምጥማቅ ማርያም', nameEn: 'Debre Mitmak St. Mary', detailAm: 'እመቤታችን በግብጽ ለ5 ቀናት የተገለጠችበት ዓመታዊ በዓል', detailEn: 'Apparition of St. Mary at Debre Mitmak' },
  { id: 'gin-24', month: 9, day: 24, category: 'mary', nameAm: 'ስደታ ለማርያም', nameEn: 'Flight of St. Mary into Egypt', detailAm: 'እመቤታችን ከልጇ ጋር ወደ ግብጽ የተሰደደችበት', detailEn: 'Flight of the Holy Family into Egypt' },

  // ሰኔ (Month 10)
  { id: 'sen-12', month: 10, day: 12, category: 'annual', nameAm: 'ሰኔ ቅዱስ ሚካኤል', nameEn: 'Sene St. Michael', detailAm: 'ባሕራንን ከሞት ያዳነበት ዓመታዊ በዓል', detailEn: 'Annual feast of Archangel St. Michael (Bahiran)' },
  { id: 'sen-20', month: 10, day: 20, category: 'mary', nameAm: 'ቅዳሴ ቤቷ ለማርያም', nameEn: 'Consecration of First Church of St. Mary', detailAm: 'በስሟ የተሠራችው የመጀመሪያ ቤተ ክርስቲያን ቅዳሴ ቤት', detailEn: 'Consecration of the first church of St. Mary' },
  { id: 'sen-21', month: 10, day: 21, category: 'mary', nameAm: 'ሕንፀተ ቤተ ክርስቲያኗ ለማርያም', nameEn: 'Building of the Church of St. Mary', detailAm: 'በፊልጵስዩስ የእመቤታችን ቤተ ክርስቲያን ሕንፀት', detailEn: 'Building of the Church of St. Mary at Philippi' },
  { id: 'sen-30', month: 10, day: 30, category: 'annual', nameAm: 'ልደቱ ለቅዱስ ዮሐንስ መጥምቅ', nameEn: 'Nativity of St. John the Baptist', detailAm: 'የመጥምቀ መለኮት ቅዱስ ዮሐንስ ልደት', detailEn: 'Birth of St. John the Baptist' },

  // ሐምሌ (Month 11)
  { id: 'ham-5', month: 11, day: 5, category: 'annual', nameAm: 'ቅዱስ ጴጥሮስና ቅዱስ ጳውሎስ', nameEn: 'Sts. Peter and Paul (Hamle 5)', detailAm: 'የጾመ ሐዋርያት ፍስክ እና የሊቃነ ሐዋርያት ዓመታዊ በዓል', detailEn: 'Feast of Sts. Peter & Paul (End of Apostles’ Fast)' },
  { id: 'ham-7', month: 11, day: 7, category: 'annual', nameAm: 'ሐምሌ ቅድስት ሥላሴ', nameEn: 'Hamle Holy Trinity', detailAm: 'ቅድስት ሥላሴ በአብርሃም ቤት የተገለጡበት ዓመታዊ በዓል', detailEn: 'Annual feast of the Holy Trinity' },
  { id: 'ham-19', month: 11, day: 19, category: 'annual', nameAm: 'ሐምሌ ቅዱስ ገብርኤል', nameEn: 'Hamle St. Gabriel', detailAm: 'ቅዱስ ቂርቆስንና እናቱን ኢየሉጣን ከእሳት ያዳነበት', detailEn: 'Annual feast of St. Gabriel saving Sts. Kirkos & Julitta' },
  { id: 'ham-22', month: 11, day: 22, category: 'annual', nameAm: 'ሐምሌ ቅዱስ ዑራኤል', nameEn: 'Hamle St. Uriel', detailAm: 'የሊቀ መላእክት ቅዱስ ዑራኤል ዓመታዊ በዓል', detailEn: 'Annual feast of Archangel St. Uriel' },

  // ነሐሴ (Month 12)
  { id: 'neh-1', month: 12, day: 1, category: 'fast', nameAm: 'ጾመ ፍልሰታ መጀመሪያ', nameEn: 'Start of Filseta Fast', detailAm: 'የእመቤታችን የ16 ቀናት ጾመ ፍልሰታ መጀመሪያ', detailEn: 'Beginning of the 16-day Fast of the Assumption' },
  { id: 'neh-7', month: 12, day: 7, category: 'mary', nameAm: 'ጽንሰታ ለማርያም', nameEn: 'Conception of St. Mary (Tsinseta)', detailAm: 'የእመቤታችን ጽንሰት ዓመታዊ በዓል', detailEn: 'Conception of Our Lady St. Mary' },
  { id: 'neh-13', month: 12, day: 13, category: 'lord_major', nameAm: 'ደብረ ታቦር (ቡሄ)', nameEn: 'Debre Tabor (Transfiguration / Buhe)', detailAm: 'ከ9ኙ ዐበይት የጌታ በዓላት አንዱ — የጌታችን ብርሃነ መለኮት መገለጥ', detailEn: 'One of the 9 Major Feasts of the Lord — Transfiguration' },
  { id: 'neh-16', month: 12, day: 16, category: 'mary', nameAm: 'ፍልሰታ ለማርያም (ዕርገቷ)', nameEn: 'Filseta (Assumption of St. Mary)', detailAm: 'የእመቤታችን ትንሣኤና ዕርገት ታላቅ በዓል', detailEn: 'Resurrection & Assumption of Our Lady St. Mary' },
  { id: 'neh-24', month: 12, day: 24, category: 'annual', nameAm: 'ነሐሴ አቡነ ተክለ ሃይማኖት', nameEn: 'Nehase Abune Tekle Haymanot', detailAm: 'የጻድቁ አቡነ ተክለ ሃይማኖት ዕረፍት ዓመታዊ በዓል', detailEn: 'Great annual feast of Abune Tekle Haymanot' },

  // ጳጉሜ (Month 13)
  { id: 'pag-3', month: 13, day: 3, category: 'annual', nameAm: 'ጳጉሜ ቅዱስ ሩፋኤል', nameEn: 'Pagume Archangel St. Raphael', detailAm: 'የሊቀ መላእክት ቅዱስ ሩፋኤል ዓመታዊ በዓል', detailEn: 'Annual feast of Archangel St. Raphael' },
];

function findSundayInRange(ethYear: number, month: number, startDay: number, endDay: number): number {
  for (let d = startDay; d <= endDay; d += 1) {
    if (getEthiopianWeekdayIndex(ethYear, month, d) === 0) {
      return d;
    }
  }
  return startDay;
}

const yearFeastsCache = new Map<number, OrthodoxFeastEntry[]>();

export function getAllAnnualAndMovableFeastsForYear(ethYear: number): OrthodoxFeastEntry[] {
  const cached = yearFeastsCache.get(ethYear);
  if (cached) return cached;

  const bh = getBahireHasabForYear(ethYear);
  const lidetDay = bh.isYohannesYear ? 28 : 29;
  const gahadLidetDay = lidetDay - 1;
  const nebiyatStartDay = bh.isYohannesYear ? 14 : 15;

  const sibketDay = findSundayInRange(ethYear, 4, 7, 13);
  const birhanDay = findSundayInRange(ethYear, 4, 14, 20);
  const nolawiDay = findSundayInRange(ethYear, 4, 21, 27);

  const dynamicEntries: OrthodoxFeastEntry[] = [
    // Advent Sundays (3 of the 9 Minor Feasts of the Lord)
    {
      id: `sibket-${ethYear}`,
      month: 4,
      day: sibketDay,
      category: 'lord_minor',
      nameAm: 'ስብከት',
      nameEn: 'Sibket (1st Sunday of Advent)',
      detailAm: 'ከ9ኙ ንኡሳን የጌታ በዓላት አንዱ (1ኛ የአስተምህሮ ሰንበት)',
      detailEn: 'One of the 9 Minor Feasts of the Lord',
      isMovable: true,
    },
    {
      id: `birhan-${ethYear}`,
      month: 4,
      day: birhanDay,
      category: 'lord_minor',
      nameAm: 'ብርሃን',
      nameEn: 'Birhan (2nd Sunday of Advent)',
      detailAm: 'ከ9ኙ ንኡሳን የጌታ በዓላት አንዱ (2ኛ የአስተምህሮ ሰንበት)',
      detailEn: 'One of the 9 Minor Feasts of the Lord',
      isMovable: true,
    },
    {
      id: `nolawi-${ethYear}`,
      month: 4,
      day: nolawiDay,
      category: 'lord_minor',
      nameAm: 'ኖላዊ',
      nameEn: 'Nolawi (3rd Sunday of Advent)',
      detailAm: 'ከ9ኙ ንኡሳን የጌታ በዓላት አንዱ (3ኛ የአስተምህሮ ሰንበት)',
      detailEn: 'One of the 9 Minor Feasts of the Lord',
      isMovable: true,
    },
    // Nativity Fast, Gahad & Lidet
    {
      id: `nebiyat-${ethYear}`,
      month: 3,
      day: nebiyatStartDay,
      category: 'fast',
      nameAm: 'ጾመ ነቢያት (የገና ጾም) መጀመሪያ',
      nameEn: 'Start of Fast of the Prophets (Gena Fast)',
      detailAm: 'የ43 ቀናት ጾመ ነቢያት መጀመሪያ',
      detailEn: 'Beginning of the 43-day Nativity Fast',
    },
    {
      id: `gahad-lidet-${ethYear}`,
      month: 4,
      day: gahadLidetDay,
      category: 'fast',
      nameAm: 'ጾመ ገሐድ (የልደት ዋዜማ)',
      nameEn: 'Gahad Fast (Eve of Nativity)',
      detailAm: 'ከ7ቱ አጽዋማት አንዱ — የገና ዋዜማ ጾም',
      detailEn: 'Vigil Fast of the Nativity',
    },
    {
      id: `lidet-${ethYear}`,
      month: 4,
      day: lidetDay,
      category: 'lord_major',
      nameAm: 'ልደት (ገና)',
      nameEn: 'Lidet / Gena (Nativity of Our Lord)',
      detailAm: bh.isYohannesYear
        ? 'ከ9ኙ ዐበይት የጌታ በዓላት አንዱ (በዘመነ ዮሐንስ ታኅሣሥ 28)'
        : 'ከ9ኙ ዐበይት የጌታ በዓላት አንዱ — የጌታችን ልደት',
      detailEn: 'One of the 9 Major Feasts of the Lord — Nativity of Christ',
    },
    // Bahire Hasab Movable Feasts & Fasts
    {
      id: `nineveh-${ethYear}`,
      month: bh.nineveh.month,
      day: bh.nineveh.day,
      category: 'fast',
      nameAm: 'ጾመ ነነዌ (መጀመሪያ)',
      nameEn: 'Fast of Nineveh (3 Days)',
      detailAm: 'ከ7ቱ አጽዋማት አንዱ — የ3 ቀናት ጾመ ነነዌ (ሰኞ–ረቡዕ)',
      detailEn: '3-day Fast of Nineveh (Monday–Wednesday)',
      isMovable: true,
    },
    {
      id: `abiy-tsom-${ethYear}`,
      month: bh.abiyTsomStart.month,
      day: bh.abiyTsomStart.day,
      category: 'fast',
      nameAm: 'ዐቢይ ጾም (ሁዳዴ) መጀመሪያ',
      nameEn: 'Start of Abiy Tsom (Great Lent)',
      detailAm: 'የ55 ቀናት ዐቢይ ጾም መጀመሪያ (ዘወረደ)',
      detailEn: 'Beginning of the 55-day Great Lent',
      isMovable: true,
    },
    {
      id: `debre-zeyit-${ethYear}`,
      month: bh.debreZeyit.month,
      day: bh.debreZeyit.day,
      category: 'lord_minor',
      nameAm: 'ደብረ ዘይት',
      nameEn: 'Debre Zeyit (Mid-Lent Sunday)',
      detailAm: 'ከ9ኙ ንኡሳን የጌታ በዓላት አንዱ (የዐቢይ ጾም 4ኛ ሰንበት)',
      detailEn: 'One of the 9 Minor Feasts of the Lord (4th Sunday of Great Lent)',
      isMovable: true,
    },
    {
      id: `hosanna-${ethYear}`,
      month: bh.hosanna.month,
      day: bh.hosanna.day,
      category: 'lord_major',
      nameAm: 'ሆሣዕና',
      nameEn: 'Hosanna (Palm Sunday)',
      detailAm: 'ከ9ኙ ዐበይት የጌታ በዓላት አንዱ',
      detailEn: 'One of the 9 Major Feasts of the Lord — Palm Sunday',
      isMovable: true,
    },
    {
      id: `tselote-hamus-${ethYear}`,
      month: bh.tseloteHamus.month,
      day: bh.tseloteHamus.day,
      category: 'lord_minor',
      nameAm: 'ጸሎተ ሐሙስ',
      nameEn: 'Tselote Hamus (Maundy Thursday)',
      detailAm: 'ከ9ኙ ንኡሳን የጌታ በዓላት አንዱ — የምሥጢረ ቁርባን መመሥረት',
      detailEn: 'One of the 9 Minor Feasts of the Lord — Holy Thursday',
      isMovable: true,
    },
    {
      id: `siklet-${ethYear}`,
      month: bh.siklet.month,
      day: bh.siklet.day,
      category: 'lord_major',
      nameAm: 'ስቅለት',
      nameEn: 'Siklet (Good Friday)',
      detailAm: 'ከ9ኙ ዐበይት የጌታ በዓላት አንዱ — የጌታችን ሕማማትና ስቅለት',
      detailEn: 'One of the 9 Major Feasts of the Lord — Crucifixion',
      isMovable: true,
    },
    {
      id: `qedam-siur-${ethYear}`,
      month: bh.qedamSiur.month,
      day: bh.qedamSiur.day,
      category: 'fast',
      nameAm: 'ቀዳም ሥዑር',
      nameEn: 'Qedam Si’ur (Holy Saturday)',
      detailAm: 'የትንሣኤ ዋዜማ (ቀዳም ሥዑር)',
      detailEn: 'Holy Saturday — Eve of Resurrection',
      isMovable: true,
    },
    {
      id: `tinsae-${ethYear}`,
      month: bh.tinsae.month,
      day: bh.tinsae.day,
      category: 'lord_major',
      nameAm: 'ትንሣኤ (ፋሲካ)',
      nameEn: 'Tinsae / Fasika (Easter Sunday)',
      detailAm: 'ከ9ኙ ዐበይት የጌታ በዓላት ርእሰ በዓላት — የጌታችን ትንሣኤ',
      detailEn: 'Feast of Feasts — Resurrection of Our Lord',
      isMovable: true,
    },
    {
      id: `rikbe-kahinat-${ethYear}`,
      month: bh.rikbeKahinat.month,
      day: bh.rikbeKahinat.day,
      category: 'annual',
      nameAm: 'ርክበ ካህናት',
      nameEn: 'Rikbe Kahinat (Meeting of the Priests)',
      detailAm: 'ከትንሣኤ በኋላ በ25ኛው ቀን ረቡዕ',
      detailEn: '25th day after Easter (Wednesday)',
      isMovable: true,
    },
    {
      id: `erget-${ethYear}`,
      month: bh.erget.month,
      day: bh.erget.day,
      category: 'lord_major',
      nameAm: 'ዕርገት',
      nameEn: 'Erget (Ascension)',
      detailAm: 'ከ9ኙ ዐበይት የጌታ በዓላት አንዱ — ከትንሣኤ በ40ኛው ቀን ሐሙስ',
      detailEn: 'One of the 9 Major Feasts of the Lord — 40th day after Easter',
      isMovable: true,
    },
    {
      id: `peraklitos-${ethYear}`,
      month: bh.peraklitos.month,
      day: bh.peraklitos.day,
      category: 'lord_major',
      nameAm: 'ጰራቅሊጦስ',
      nameEn: 'Peraklitos (Pentecost)',
      detailAm: 'ከ9ኙ ዐበይት የጌታ በዓላት አንዱ — መንፈስ ቅዱስ ለሐዋርያት የወረደበት',
      detailEn: 'One of the 9 Major Feasts of the Lord — 50th day after Easter',
      isMovable: true,
    },
    {
      id: `hawaryat-fast-${ethYear}`,
      month: bh.hawaryatFastStart.month,
      day: bh.hawaryatFastStart.day,
      category: 'fast',
      nameAm: 'ጾመ ሐዋርያት መጀመሪያ',
      nameEn: 'Start of Fast of the Apostles',
      detailAm: 'ከጰራቅሊጦስ ማግሥት ሰኞ እስከ ሐምሌ 4',
      detailEn: 'From the Monday after Pentecost through Hamle 4',
      isMovable: true,
    },
  ];

  const combined: OrthodoxFeastEntry[] = [
    ...FIXED_ANNUAL_FEASTS.map((f) => ({ ...f })),
    ...dynamicEntries,
  ].sort((a, b) => {
    const diff = toDayOfYear(a.month, a.day) - toDayOfYear(b.month, b.day);
    if (diff !== 0) return diff;
    const rank: Record<FeastCategory, number> = {
      lord_major: 0,
      lord_minor: 1,
      mary: 2,
      annual: 3,
      fast: 4,
      monthly: 5,
    };
    return rank[a.category] - rank[b.category];
  });

  if (yearFeastsCache.size > 40) {
    yearFeastsCache.clear();
  }
  yearFeastsCache.set(ethYear, combined);
  return combined;
}

export function getFastStatusForEthiopianDate(
  ethYear: number,
  month: number,
  day: number,
): FastStatusInfo {
  const bh = getBahireHasabForYear(ethYear);
  const doy = toDayOfYear(month, day);
  const weekday = getEthiopianWeekdayIndex(ethYear, month, day);
  const fasts: Array<{ nameAm: string; nameEn: string }> = [];

  const lidetDay = bh.isYohannesYear ? 28 : 29;
  const gahadLidetDay = lidetDay - 1;
  const nebiyatStartDay = bh.isYohannesYear ? 14 : 15;

  const isLidet = month === 4 && day === lidetDay;
  const isTimket = month === 5 && day === 11;

  // 1. ጾመ ነቢያት (Fast of the Prophets)
  const nebiyatStart = toDayOfYear(3, nebiyatStartDay);
  const nebiyatEnd = toDayOfYear(4, gahadLidetDay);
  if (doy >= nebiyatStart && doy <= nebiyatEnd) {
    fasts.push({ nameAm: 'ጾመ ነቢያት (የገና ጾም)', nameEn: 'Fast of the Prophets (Nativity Fast)' });
  }

  // 2. ጾመ ገሐድ (Eve of Lidet & Eve of Timket)
  if ((month === 4 && day === gahadLidetDay) || (month === 5 && day === 10)) {
    fasts.push({ nameAm: 'ጾመ ገሐድ', nameEn: 'Gahad Vigil Fast' });
  }

  // 3. ጾመ ነነዌ (Fast of Nineveh — 3 days: Mon, Tue, Wed)
  const ninStart = toDayOfYear(bh.nineveh.month, bh.nineveh.day);
  if (doy >= ninStart && doy <= ninStart + 2) {
    fasts.push({ nameAm: 'ጾመ ነነዌ', nameEn: 'Fast of Nineveh' });
  }

  // 4. ዐቢይ ጾም (Great Lent — 55 days before Tinsae)
  const abiyStart = toDayOfYear(bh.abiyTsomStart.month, bh.abiyTsomStart.day);
  const tinsaeDoy = toDayOfYear(bh.tinsae.month, bh.tinsae.day);
  if (doy >= abiyStart && doy < tinsaeDoy) {
    fasts.push({ nameAm: 'ዐቢይ ጾም (ሁዳዴ)', nameEn: 'Abiy Tsom (Great Lent)' });
  }

  // 5. ጾመ ሐዋርያት (Fast of the Apostles — Monday after Pentecost through Hamle 4)
  const hawStart = toDayOfYear(bh.hawaryatFastStart.month, bh.hawaryatFastStart.day);
  const hawEnd = toDayOfYear(11, 4);
  if (doy >= hawStart && doy <= hawEnd) {
    fasts.push({ nameAm: 'ጾመ ሐዋርያት', nameEn: 'Fast of the Apostles' });
  }

  // 6. ጾመ ፍልሰታ (Fast of the Assumption — Nehase 1..15)
  if (month === 12 && day >= 1 && day <= 15) {
    fasts.push({ nameAm: 'ጾመ ፍልሰታ', nameEn: 'Fast of Filseta (Assumption)' });
  }

  // 7. ጾመ ድኅነት (Wednesdays & Fridays, except during 50 days of Eastertide and Lidet/Timket)
  const peraklitosDoy = toDayOfYear(bh.peraklitos.month, bh.peraklitos.day);
  const inEasterFiftyDays = doy >= tinsaeDoy && doy <= peraklitosDoy;
  if ((weekday === 3 || weekday === 5) && !inEasterFiftyDays && !isLidet && !isTimket) {
    if (fasts.length === 0) {
      fasts.push({ nameAm: 'ጾመ ድኅነት (ረቡዕና ዓርብ)', nameEn: 'Fast of Salvation (Wed & Fri)' });
    }
  }

  return {
    isFasting: fasts.length > 0,
    fasts,
  };
}

export function getOrthodoxDayDetails(
  ethYear: number,
  month: number,
  day: number,
): OrthodoxDayDetails {
  const allYearFeasts = getAllAnnualAndMovableFeastsForYear(ethYear);
  const feasts = allYearFeasts.filter((f) => f.month === month && f.day === day);
  const weekdayIndex = getEthiopianWeekdayIndex(ethYear, month, day);
  const monthlyCommemoration =
    month <= 12 && day >= 1 && day <= 30 ? MONTHLY_COMMEMORATIONS[day - 1] ?? null : null;
  const fastStatus = getFastStatusForEthiopianDate(ethYear, month, day);

  return {
    year: ethYear,
    month,
    day,
    weekdayIndex,
    weekdayAm: WEEKDAYS_AM[weekdayIndex] ?? '',
    weekdayEn: WEEKDAYS_EN[weekdayIndex] ?? '',
    feasts,
    monthlyCommemoration,
    fastStatus,
  };
}

export interface OrthodoxCalendarCell {
  day: number;
  details: OrthodoxDayDetails;
  hasMajorOrMarianFeast: boolean;
  hasAnnualFeast: boolean;
  primaryFeastLabelAm: string | null;
  primaryFeastLabelEn: string | null;
}

export interface OrthodoxMonthGrid {
  year: number;
  month: number;
  monthNameAm: string;
  monthNameEn: string;
  daysCount: number;
  leadingEmptyCells: number; // 0 = Sunday .. 6 = Saturday
  cells: OrthodoxCalendarCell[];
}

export function getOrthodoxMonthGrid(ethYear: number, month: number): OrthodoxMonthGrid {
  const daysCount = daysInEthiopianMonth(ethYear, month);
  const leadingEmptyCells = getEthiopianWeekdayIndex(ethYear, month, 1);
  const cells: OrthodoxCalendarCell[] = [];

  for (let day = 1; day <= daysCount; day += 1) {
    const details = getOrthodoxDayDetails(ethYear, month, day);
    const majorOrMary = details.feasts.find(
      (f) => f.category === 'lord_major' || f.category === 'lord_minor' || f.category === 'mary',
    );
    const anyAnnual = details.feasts.find((f) => f.category !== 'fast');
    const primary = majorOrMary ?? anyAnnual ?? details.feasts[0] ?? null;

    cells.push({
      day,
      details,
      hasMajorOrMarianFeast: Boolean(majorOrMary),
      hasAnnualFeast: details.feasts.some((f) => f.category !== 'fast'),
      primaryFeastLabelAm: primary?.nameAm ?? null,
      primaryFeastLabelEn: primary?.nameEn ?? null,
    });
  }

  return {
    year: ethYear,
    month,
    monthNameAm: ETHIOPIAN_MONTHS_AM[month - 1] ?? '',
    monthNameEn: ETHIOPIAN_MONTHS_EN[month - 1] ?? '',
    daysCount,
    leadingEmptyCells,
    cells,
  };
}

export function formatEthiopianOnlyDate(
  date: { year: number; month: number; day: number },
  lang: AppLanguage,
  includeWeekday = false,
): string {
  const monthName =
    lang === 'am'
      ? ETHIOPIAN_MONTHS_AM[date.month - 1] ?? ''
      : ETHIOPIAN_MONTHS_EN[date.month - 1] ?? '';
  const wdIdx = getEthiopianWeekdayIndex(date.year, date.month, date.day);
  const wd = lang === 'am' ? WEEKDAYS_AM[wdIdx] : WEEKDAYS_EN[wdIdx];
  if (lang === 'am') {
    const core = `${monthName} ${date.day} ቀን ${date.year} ዓ.ም.`;
    return includeWeekday ? `${wd}፣ ${core}` : core;
  }
  const core = `${monthName} ${date.day}, ${date.year} E.C.`;
  return includeWeekday ? `${wd}, ${core}` : core;
}

export function formatTelegramOrthodoxCalendarSummary(now: Date = new Date()): string {
  const today = getTodayEthiopianDate(now);
  const details = getOrthodoxDayDetails(today.year, today.month, today.day);
  const bh = getBahireHasabForYear(today.year);
  const monthFeasts = getAllAnnualAndMovableFeastsForYear(today.year).filter(
    (f) => f.month === today.month && f.day >= today.day,
  );
  const monthNameAm = ETHIOPIAN_MONTHS_AM[today.month - 1] ?? '';

  const lines: string[] = [
    `📅 *የኢትዮጵያ ኦርቶዶክስ ተዋሕዶ ቀን መቁጠሪያ*`,
    `━━━━━━━━━━━━━━━━`,
    `🗓️ *ዛሬ፦* ${formatEthiopianOnlyDate(today, 'am', true)}`,
    `📖 ${bh.evangelistAm}`,
  ];

  if (details.feasts.length > 0) {
    lines.push(``);
    lines.push(`✨ *የዛሬ ዓመታዊ በዓል / ማስታወሻ፦*`);
    for (const f of details.feasts) {
      lines.push(`• *${f.nameAm}*${f.detailAm ? ` — ${f.detailAm}` : ''}`);
    }
  }

  if (details.monthlyCommemoration) {
    lines.push(``);
    lines.push(`🕯️ *ወርኃዊ በዓል (ቀን ${today.day})፦*`);
    lines.push(`${details.monthlyCommemoration.nameAm}`);
  }

  lines.push(``);
  if (details.fastStatus.isFasting) {
    lines.push(`🙏 *የጾም ሁኔታ፦* ${details.fastStatus.fasts.map((f) => f.nameAm).join('፣ ')}`);
  } else {
    lines.push(`🙏 *የጾም ሁኔታ፦* የፍስክ ቀን (የጾም ቀን አይደለም)`);
  }

  if (monthFeasts.length > 0) {
    lines.push(``);
    lines.push(`📌 *በ${monthNameAm} ወር ቀሪ በዓላትና አጽዋማት፦*`);
    for (const f of monthFeasts.slice(0, 10)) {
      lines.push(`• ${monthNameAm} ${f.day} — ${f.nameAm}`);
    }
  }

  lines.push(``);
  lines.push(`💡 _ለመጠየቅ፦_ \`ነገ\`፣ \`ጥር 11\`፣ \`ትንሣኤ መቼ ነው\` ወይም \`tomorrow\`, \`when is easter\``);

  return lines.join('\n');
}

function jdnToEthiopianDate(jdn: number): EthiopianDate {
  const r = (((jdn - JD_EPOCH_OFFSET_AMETE_MIHRET) % 1461) + 1461) % 1461;
  const n = (r % 365) + 365 * Math.floor(r / 1460);
  const year =
    4 * Math.floor((jdn - JD_EPOCH_OFFSET_AMETE_MIHRET) / 1461) +
    Math.floor(r / 365) -
    Math.floor(r / 1460);
  const month = Math.floor(n / 30) + 1;
  const day = (n % 30) + 1;
  return { year, month, day };
}

export function addDaysEthiopian(date: EthiopianDate, deltaDays: number): EthiopianDate {
  const jdn = ethiopianDateToJdn(date.year, date.month, date.day) + deltaDays;
  return jdnToEthiopianDate(jdn);
}

export function formatTelegramEthiopianDayReport(
  target: EthiopianDate,
  labelAm?: string,
  labelEn?: string,
): string {
  const details = getOrthodoxDayDetails(target.year, target.month, target.day);
  const bh = getBahireHasabForYear(target.year);
  const headerTag = labelAm
    ? `🗓️ *${labelAm}${labelEn ? ` / ${labelEn}` : ''}፦*`
    : `🗓️ *የተመረጠው ቀን / Selected Date፦*`;

  const lines: string[] = [
    `📅 *የኢትዮጵያ ኦርቶዶክስ ተዋሕዶ ቀን መቁጠሪያ*`,
    `━━━━━━━━━━━━━━━━`,
    `${headerTag} ${formatEthiopianOnlyDate(target, 'am', true)}`,
    `📖 ${bh.evangelistAm} (${formatEthiopianOnlyDate(target, 'en', true)})`,
  ];

  if (details.feasts.length > 0) {
    lines.push(``);
    lines.push(`✨ *ዓመታዊ / ተንቀሳቃሽ በዓላት (Annual & Movable Feasts)፦*`);
    for (const f of details.feasts) {
      lines.push(`• *${f.nameAm}* (${f.nameEn})`);
      if (f.detailAm) {
        lines.push(`  _${f.detailAm}_`);
      }
    }
  } else {
    lines.push(``);
    lines.push(`✨ *ዓመታዊ በዓል፦* በዚህ ቀን የተለየ ዓመታዊ በዓል የለም።`);
  }

  if (details.monthlyCommemoration) {
    lines.push(``);
    lines.push(`🕯️ *ወርኃዊ በዓል (ቀን ${target.day})፦*`);
    lines.push(`${details.monthlyCommemoration.nameAm}`);
  }

  lines.push(``);
  if (details.fastStatus.isFasting) {
    lines.push(
      `🙏 *የጾም ሁኔታ (Fasting)፦* ${details.fastStatus.fasts.map((f) => f.nameAm).join('፣ ')}`,
    );
  } else {
    lines.push(`🙏 *የጾም ሁኔታ (Fasting)፦* የፍስክ ቀን (Non-fasting day)`);
  }

  return lines.join('\n');
}

export function formatTelegramEthiopianMonthReport(ethYear: number, month: number): string {
  const bh = getBahireHasabForYear(ethYear);
  const monthNameAm = ETHIOPIAN_MONTHS_AM[month - 1] ?? '';
  const monthNameEn = ETHIOPIAN_MONTHS_EN[month - 1] ?? '';
  const feasts = getAllAnnualAndMovableFeastsForYear(ethYear).filter((f) => f.month === month);

  const lines: string[] = [
    `📅 *የ${monthNameAm} ወር ${ethYear} ዓ.ም. በዓላትና አጽዋማት*`,
    `_${monthNameEn} ${ethYear} E.C. · ${bh.evangelistAm}_`,
    `━━━━━━━━━━━━━━━━`,
  ];

  if (feasts.length === 0) {
    lines.push(`በዚህ ወር የተመዘገበ ዓመታዊ በዓል የለም።`);
  } else {
    for (const f of feasts) {
      const wd = WEEKDAYS_AM[getEthiopianWeekdayIndex(ethYear, f.month, f.day)] ?? '';
      lines.push(`• *${monthNameAm} ${f.day}* (${wd}) — ${f.nameAm}`);
    }
  }

  return lines.join('\n');
}

// Month name aliases (Amharic spelling variants + English transliterations)
const MONTH_ALIASES: Array<{ month: number; aliases: string[] }> = [
  { month: 1, aliases: ['መስከረም', 'meskerem', 'meskrem'] },
  { month: 2, aliases: ['ጥቅምት', 'tikimt', 'tikmt', 'teqemt'] },
  { month: 3, aliases: ['ኅዳር', 'ህዳር', 'hidar', 'hedar'] },
  { month: 4, aliases: ['ታኅሣሥ', 'ታህሳስ', 'ታኅሳስ', 'ታህሣሥ', 'tahsas', 'tahesas'] },
  { month: 5, aliases: ['ጥር', 'tir', 'ter'] },
  { month: 6, aliases: ['የካቲት', 'yekatit', 'yakatit'] },
  { month: 7, aliases: ['መጋቢት', 'megabit', 'magabit'] },
  { month: 8, aliases: ['ሚያዝያ', 'ሚያዚያ', 'miazia', 'miyazia', 'miyazya'] },
  { month: 9, aliases: ['ግንቦት', 'ginbot', 'genbot'] },
  { month: 10, aliases: ['ሰኔ', 'sene', 'sane'] },
  { month: 11, aliases: ['ሐምሌ', 'ሀምሌ', 'hamle'] },
  { month: 12, aliases: ['ነሐሴ', 'ነሀሴ', 'nehase', 'nahase'] },
  { month: 13, aliases: ['ጳጉሜን', 'ጳጉሜ', 'pagumen', 'pagume'] },
];

function normalizeAmharicForMatch(input: string): string {
  return input
    .toLowerCase()
    .replace(/[ሀሐኀ]/g, 'ሀ')
    .replace(/[ሁሑኁ]/g, 'ሁ')
    .replace(/[ሂሒኂ]/g, 'ሂ')
    .replace(/[ሃሓኃ]/g, 'ሃ')
    .replace(/[ሄሔኄ]/g, 'ሄ')
    .replace(/[ህሕኅ]/g, 'ህ')
    .replace(/[ሆሖኆ]/g, 'ሆ')
    .replace(/[ሰሠ]/g, 'ሰ')
    .replace(/[ሱሡ]/g, 'ሱ')
    .replace(/[ሲሢ]/g, 'ሲ')
    .replace(/[ሳሣ]/g, 'ሳ')
    .replace(/[ሴሤ]/g, 'ሴ')
    .replace(/[ስሥ]/g, 'ስ')
    .replace(/[ሶሦ]/g, 'ሶ')
    .replace(/[አዐ]/g, 'አ')
    .replace(/[ኡዑ]/g, 'ኡ')
    .replace(/[ኢዒ]/g, 'ኢ')
    .replace(/[ኣዓ]/g, 'ኣ')
    .replace(/[ኤዔ]/g, 'ኤ')
    .replace(/[እዕ]/g, 'እ')
    .replace(/[ኦዖ]/g, 'ኦ')
    .replace(/[ጸፀ]/g, 'ጸ')
    .replace(/[ጹፁ]/g, 'ጹ')
    .replace(/[ጺፂ]/g, 'ጺ')
    .replace(/[ጻፃ]/g, 'ጻ')
    .replace(/[ጼፄ]/g, 'ጼ')
    .replace(/[ጽፅ]/g, 'ጽ')
    .replace(/[ጾፆ]/g, 'ጾ')
    .replace(/[?؟።፣!,.]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function findEthiopianMonthInText(normText: string): { month: number; alias: string } | null {
  for (const entry of MONTH_ALIASES) {
    for (const rawAlias of entry.aliases) {
      const alias = normalizeAmharicForMatch(rawAlias);
      // Require word-like boundary for ASCII aliases so "tir" does not match inside "entire"
      if (/^[a-z]+$/.test(alias)) {
        const re = new RegExp(`(?:^|\\s)${alias}(?:$|\\s|\\d)`);
        if (re.test(normText)) {
          return { month: entry.month, alias };
        }
      } else if (normText.includes(alias)) {
        return { month: entry.month, alias };
      }
    }
  }
  return null;
}

const FEAST_SYNONYM_MAP: Array<{ terms: string[]; target: string }> = [
  { terms: ['easter', 'fasika', 'tinsae', 'ፋሲካ', 'ትንሳኤ', 'ትንሣኤ'], target: 'ትንሣኤ' },
  { terms: ['good friday', 'siklet', 'ስቅለት'], target: 'ስቅለት' },
  { terms: ['palm sunday', 'hosanna', 'ሆሳዕና', 'ሆሣዕና', 'ሆሳእና'], target: 'ሆሣዕና' },
  { terms: ['christmas', 'gena', 'lidet', 'ገና', 'ልደት'], target: 'ልደት' },
  { terms: ['epiphany', 'timket', 'ጥምቀት'], target: 'ጥምቀት' },
  { terms: ['ketera', 'ከተራ'], target: 'ከተራ' },
  { terms: ['meskel', 'mesqel', 'መስቀል'], target: 'መስቀል' },
  { terms: ['demera', 'ደመራ'], target: 'ደመራ' },
  { terms: ['ascension', 'erget', 'እርገት', 'ዕርገት'], target: 'ዕርገት' },
  { terms: ['pentecost', 'peraklitos', 'ጰራቅሊጦስ'], target: 'ጰራቅሊጦስ' },
  { terms: ['buhe', 'debre tabor', 'ቡሄ', 'ደብረ ታቦር'], target: 'ደብረ ታቦር' },
  { terms: ['great lent', 'lent', 'hudade', 'abiy tsom', 'ሁዳዴ', 'አቢይ ጾም', 'ዐቢይ ጾም'], target: 'ዐቢይ ጾም' },
  { terms: ['nineveh', 'nenewe', 'ነነዌ'], target: 'ጾመ ነነዌ' },
  { terms: ['filseta', 'assumption', 'ፍልሰታ'], target: 'ፍልሰታ' },
  { terms: ['new year', 'enkutatash', 'እንቁጣጣሽ'], target: 'እንቁጣጣሽ' },
  { terms: ['michael', 'mikael', 'ሚካኤል'], target: 'ሚካኤል' },
  { terms: ['gabriel', 'gebriel', 'ገብርኤል'], target: 'ገብርኤል' },
  { terms: ['giorgis', 'george', 'ጊዮርጊስ'], target: 'ጊዮርጊስ' },
  { terms: ['mariam', 'mary', 'ማርያም'], target: 'ማርያም' },
  { terms: ['kidane mihret', 'ኪዳነ ምህረት', 'ኪዳነ ምሕረት'], target: 'ኪዳነ ምሕረት' },
  { terms: ['medhane alem', 'መድሀኔአለም', 'መድኃኔዓለም'], target: 'መድኃኔዓለም' },
  { terms: ['tekle haymanot', 'ተክለ ሃይማኖት', 'ተክለሀይማኖት'], target: 'ተክለ ሃይማኖት' },
  { terms: ['selassie', 'trinity', 'ስላሴ', 'ሥላሴ'], target: 'ሥላሴ' },
  { terms: ['annunciation', 'bisrat', 'ብስራት'], target: 'ብስራት' },
  { terms: ['debre zeyit', 'ደብረ ዘይት'], target: 'ደብረ ዘይት' },
  { terms: ['tselote hamus', 'maundy thursday', 'ጸሎተ ሀሙስ', 'ጸሎተ ሐሙስ'], target: 'ጸሎተ ሐሙስ' },
  { terms: ['uriel', 'ዑራኤል', 'ኡራኤል'], target: 'ዑራኤል' },
  { terms: ['raphael', 'rufael', 'ሩፋኤል'], target: 'ሩፋኤል' },
  { terms: ['arsema', 'አርሴማ'], target: 'አርሴማ' },
  { terms: ['kirkos', 'ቂርቆስ'], target: 'ቂርቆስ' },
  { terms: ['yared', 'ያሬድ'], target: 'ያሬድ' },
  { terms: ['hawaryat', 'apostles fast', 'ጾመ ሀዋርያት', 'ጾመ ሐዋርያት'], target: 'ጾመ ሐዋርያት' },
  { terms: ['nebiyat', 'ጾመ ነቢያት'], target: 'ጾመ ነቢያት' },
];

function stripQueryFillerWords(norm: string): string {
  return norm
    .replace(
      /\b(when is|what is|what feast is|which feast|feast of|holiday|on|the|for|date|next|beal|bealat)\b/g,
      ' ',
    )
    .replace(
      /(መቼ ነው|መቼ|ምን በአል ነው|ምን በአል|በአል ነው|በአላት|በአል|ቀን መቁጠሪያ|የዛሬ|የነገ|የትናንት|ንገረኝ|መች ነው|መች)/g,
      ' ',
    )
    .replace(/\s+/g, ' ')
    .trim();
}

export function answerTelegramCalendarQuery(
  rawQuery: string,
  now: Date = new Date(),
  opts: { strict?: boolean } = {},
): string | null {
  const raw = rawQuery.trim();
  const today = getTodayEthiopianDate(now);
  if (!raw) {
    return opts.strict ? null : formatTelegramOrthodoxCalendarSummary(now);
  }

  const norm = normalizeAmharicForMatch(raw);

  // 1. Relative day queries: day after tomorrow, tomorrow, today, yesterday
  if (
    norm.includes('ከነገ ወዲያ') ||
    norm.includes('ከነገወዲያ') ||
    /\bday after tomorrow\b/.test(norm)
  ) {
    const target = addDaysEthiopian(today, 2);
    return formatTelegramEthiopianDayReport(target, 'ከነገ ወዲያ', 'Day After Tomorrow');
  }

  if (
    /(?:^|\s)(?:ነገ|የነገ)(?:$|\s)/.test(norm) ||
    /\btomorrow\b/.test(norm)
  ) {
    const target = addDaysEthiopian(today, 1);
    return formatTelegramEthiopianDayReport(target, 'ነገ', 'Tomorrow');
  }

  if (
    /(?:^|\s)(?:ትናንት|ትላንት|የትናንት)(?:$|\s)/.test(norm) ||
    /\byesterday\b/.test(norm)
  ) {
    const target = addDaysEthiopian(today, -1);
    return formatTelegramEthiopianDayReport(target, 'ትናንት', 'Yesterday');
  }

  if (
    /(?:^|\s)(?:ዛሬ|የዛሬ)(?:$|\s)/.test(norm) ||
    /\btoday\b/.test(norm)
  ) {
    // In strict (free-form chat) mode, make sure "today" or "ዛሬ" is paired with feast/calendar intent or is standalone
    const hasCalendarIntent =
      !opts.strict ||
      norm === 'ዛሬ' ||
      norm === 'today' ||
      norm.includes('በአል') ||
      norm.includes('ቀን') ||
      norm.includes('ጾም') ||
      norm.includes('ምን') ||
      norm.includes('feast') ||
      norm.includes('holiday') ||
      norm.includes('fast') ||
      norm.includes('calendar') ||
      norm.includes('what is');
    if (hasCalendarIntent) {
      return formatTelegramEthiopianDayReport(today, 'ዛሬ', 'Today');
    }
  }

  // 2. Explicit Ethiopian month + day (+ optional year) OR whole Ethiopian month
  const monthMatch = findEthiopianMonthInText(norm);
  if (monthMatch) {
    const nums = (norm.match(/\d+/g) ?? []).map(Number);
    const explicitYear = nums.find((n) => n >= 1900 && n <= 2200) ?? today.year;
    const explicitDay = nums.find((n) => n >= 1 && n <= 30);

    if (explicitDay !== undefined) {
      const maxDays = daysInEthiopianMonth(explicitYear, monthMatch.month);
      if (explicitDay > maxDays) {
        const mAm = ETHIOPIAN_MONTHS_AM[monthMatch.month - 1] ?? '';
        return `⚠️ ${mAm} ${explicitYear} ዓ.ም. ያለው ${maxDays} ቀናት ብቻ ነው (1–${maxDays})።`;
      }
      return formatTelegramEthiopianDayReport({
        year: explicitYear,
        month: monthMatch.month,
        day: explicitDay,
      });
    }

    // Whole Ethiopian month summary
    return formatTelegramEthiopianMonthReport(explicitYear, monthMatch.month);
  }

  // 3. Standalone day of month (e.g., "ቀን 21", "day 12", "21") — only when explicitly querying or prefixed with ቀን/day
  const dayOnlyMatch = norm.match(/^(?:ቀን|day)\s*(\d{1,2})$/) ?? (!opts.strict ? norm.match(/^(\d{1,2})$/) : null);
  if (dayOnlyMatch) {
    const dayNum = Number(dayOnlyMatch[1]);
    if (dayNum >= 1 && dayNum <= 30) {
      const comm = MONTHLY_COMMEMORATIONS[dayNum - 1];
      const annualSameDay = getAllAnnualAndMovableFeastsForYear(today.year).filter(
        (f) => f.day === dayNum && f.category !== 'fast',
      );
      const lines = [
        `🕯️ *የየወሩ ቀን ${dayNum} ወርኃዊ በዓል (Day ${dayNum} Monthly Commemoration)*`,
        `━━━━━━━━━━━━━━━━`,
        `${comm.nameAm}`,
        `_${comm.nameEn}_`,
      ];
      if (annualSameDay.length > 0) {
        lines.push(``);
        lines.push(`✨ *በ${today.year} ዓ.ም. በቀን ${dayNum} የሚውሉ ዓመታዊ በዓላት፦*`);
        for (const f of annualSameDay) {
          lines.push(`• ${ETHIOPIAN_MONTHS_AM[f.month - 1]} ${f.day} — ${f.nameAm}`);
        }
      }
      return lines.join('\n');
    }
  }

  // 4. Feast / Fast name search ("ትንሣኤ መቼ ነው", "when is easter", "ጥምቀት", "ሚካኤል")
  const explicitYearMatch = norm.match(/\b(19\d\d|20\d\d|21\d\d)\b/);
  const queryYear = explicitYearMatch ? Number(explicitYearMatch[1]) : today.year;

  let searchTerm = stripQueryFillerWords(norm.replace(/\b(19\d\d|20\d\d|21\d\d)\b/g, ' '));
  let matchedBySynonym = false;
  for (const syn of FEAST_SYNONYM_MAP) {
    for (const term of syn.terms) {
      const normTerm = normalizeAmharicForMatch(term);
      if (
        (/^[a-z ]+$/.test(normTerm)
          ? new RegExp(`(?:^|\\s)${normTerm}(?:$|\\s)`).test(norm)
          : norm.includes(normTerm))
      ) {
        searchTerm = normalizeAmharicForMatch(syn.target);
        matchedBySynonym = true;
        break;
      }
    }
    if (matchedBySynonym) break;
  }

  // In strict free-form chat mode, require either a known feast synonym OR explicit "መቼ"/"when is"/"በዓል" cue
  if (opts.strict) {
    const hasQuestionCue =
      norm.includes('መቼ') ||
      norm.includes('መች') ||
      norm.includes('በአል') ||
      norm.includes('when') ||
      norm.includes('feast') ||
      norm.includes('holiday') ||
      matchedBySynonym;
    if (!hasQuestionCue || searchTerm.length < 2) {
      return null;
    }
  }

  if (searchTerm.length >= 2) {
    const todayJdn = ethiopianDateToJdn(today.year, today.month, today.day);
    const currentYearFeasts = getAllAnnualAndMovableFeastsForYear(queryYear);
    const nextYearFeasts = getAllAnnualAndMovableFeastsForYear(queryYear + 1);

    const matchesEntry = (f: OrthodoxFeastEntry) => {
      const hay = normalizeAmharicForMatch(`${f.nameAm} ${f.nameEn} ${f.detailAm ?? ''} ${f.detailEn ?? ''}`);
      return hay.includes(searchTerm);
    };

    const hitsCurrent = currentYearFeasts.filter(matchesEntry);
    const monthlyHits = MONTHLY_COMMEMORATIONS.filter((m) =>
      normalizeAmharicForMatch(`${m.nameAm} ${m.nameEn}`).includes(searchTerm),
    );

    if (hitsCurrent.length > 0 || monthlyHits.length > 0) {
      const lines: string[] = [
        `🔍 *የበዓል ፍለጋ ውጤት / Feast Date Lookup*`,
        `━━━━━━━━━━━━━━━━`,
      ];

      if (hitsCurrent.length > 0) {
        // Show each matched feast for queryYear, and if it already passed this year (and no explicit year was requested), also show next Ethiopian year!
        for (const f of hitsCurrent.slice(0, 8)) {
          const fJdn = ethiopianDateToJdn(queryYear, f.month, f.day);
          const diff = fJdn - todayJdn;
          const dateStrAm = formatEthiopianOnlyDate({ year: queryYear, month: f.month, day: f.day }, 'am', true);

          let timing = '';
          if (!explicitYearMatch) {
            if (diff === 0) {
              timing = ' — *ዛሬ ነው! (Today)*';
            } else if (diff === 1) {
              timing = ' — *ነገ ነው! (Tomorrow)*';
            } else if (diff > 1) {
              timing = ` _(ከ${diff} ቀናት በኋላ / in ${diff} days)_`;
            } else {
              // Find the corresponding feast in next Ethiopian year
              const nextMatch = nextYearFeasts.find(
                (nf) => nf.nameAm === f.nameAm,
              );
              if (nextMatch) {
                const nextJdn = ethiopianDateToJdn(queryYear + 1, nextMatch.month, nextMatch.day);
                const nextDiff = nextJdn - todayJdn;
                const nextDateStr = formatEthiopianOnlyDate(
                  { year: queryYear + 1, month: nextMatch.month, day: nextMatch.day },
                  'am',
                  true,
                );
                timing = `\n  ↪️ ቀጣዩ (${queryYear + 1} ዓ.ም.)፦ *${nextDateStr}* _(ከ${nextDiff} ቀናት በኋላ)_`;
              }
            }
          }

          lines.push(`• *${f.nameAm}*\n  📅 ${dateStrAm}${timing}`);
        }
      }

      if (monthlyHits.length > 0) {
        lines.push(``);
        lines.push(`🕯️ *ወርኃዊ መታሰቢያ (Monthly Commemoration)፦*`);
        for (const m of monthlyHits.slice(0, 4)) {
          lines.push(`• በየወሩ *ቀን ${m.day}* — ${m.nameAm}`);
        }
      }

      return lines.join('\n');
    }
  }

  if (opts.strict) {
    return null;
  }

  return [
    `⚠️ "${raw}" ጋር የሚዛመድ ቀን ወይም በዓል አልተገኘም።`,
    ``,
    `እንደሚከተለው መጠየቅ ይችላሉ / Try asking like this:`,
    `• \`ዛሬ\` ወይም \`today\``,
    `• \`ነገ\` ወይም \`tomorrow\``,
    `• \`ጥር 11\` ወይም \`ታኅሣሥ 29\` ወይም \`hidar 21\``,
    `• \`ትንሣኤ መቼ ነው\` ወይም \`when is easter\``,
    `• \`ቅዱስ ሚካኤል\` ወይም \`መስቀል\` ወይም \`ነሐሴ\``,
  ].join('\n');
}
