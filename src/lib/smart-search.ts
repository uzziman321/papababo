/**
 * Bilingual Amharic / English & Ethiopian Phone Smart Search Utility.
 * Supports:
 * - Direct Amharic & English substring matching (case-insensitive)
 * - Amharic homophone normalization (ሀ/ሐ/ኀ, ሰ/ሠ, አ/ዐ, ጸ/ፀ)
 * - Cross-script phonetic matching (Amharic query <-> English name and vice versa)
 * - Ethiopian phone format normalization (+251 / 251 / 09 / 07 / 9-digit / spaces / dashes)
 * - Multi-word tokenized matching across names, phones, Telegram handles, statuses, groups, notes, amounts & references
 */

const ETHIOPIC_VOWELS = ['e', 'u', 'i', 'a', 'e', '', 'o'] as const;

// Base Ethiopic consonant rows mapped by Unicode base codepoint (0x1200..0x1350)
const ETHIOPIC_BASE_MAP: Record<number, string> = {
  0x1200: 'h', // ሀ
  0x1208: 'l', // ለ
  0x1210: 'h', // ሐ
  0x1218: 'm', // መ
  0x1220: 's', // ሠ
  0x1228: 'r', // ረ
  0x1230: 's', // ሰ
  0x1238: 'sh', // ሸ
  0x1240: 'k', // ቀ (normalized k/q)
  0x1248: 'kw', // ቈ
  0x1250: 'k', // ቐ
  0x1260: 'b', // በ
  0x1268: 'v', // ቨ
  0x1270: 't', // ተ
  0x1278: 'ch', // ቸ
  0x1280: 'h', // ኀ
  0x1288: 'hw', // ኈ
  0x1290: 'n', // ነ
  0x1298: 'ny', // ኘ
  0x12a0: 'a', // አ
  0x12a8: 'k', // ከ
  0x12b0: 'kw', // ኰ
  0x12b8: 'h', // ኸ
  0x12c8: 'w', // ወ
  0x12d0: 'a', // ዐ
  0x12d8: 'z', // ዘ
  0x12e0: 'zh', // ዠ
  0x12e8: 'y', // የ
  0x12f0: 'd', // ደ
  0x12f8: 'j', // ዸ
  0x1300: 'j', // ጀ
  0x1308: 'g', // ገ
  0x1310: 'gw', // ጐ
  0x1320: 't', // ጠ
  0x1328: 'ch', // ጨ
  0x1330: 'p', // ጰ
  0x1338: 'ts', // ጸ
  0x1340: 'ts', // ፀ
  0x1348: 'f', // ፈ
  0x1350: 'p', // ፐ
};

const ETHIOPIC_VOWEL_ROW_A = ['a', 'u', 'i', 'a', 'e', 'e', 'o'] as const;

export function normalizeAmharicHomophones(input: string): string {
  let out = '';
  for (let i = 0; i < input.length; i++) {
    const code = input.charCodeAt(i);
    // ሐ (0x1210..0x1216) or ኀ (0x1280..0x1286) -> ሀ (0x1200..0x1206)
    if ((code >= 0x1210 && code <= 0x1216) || (code >= 0x1280 && code <= 0x1286)) {
      const order = code % 8;
      out += String.fromCharCode(0x1200 + order);
      continue;
    }
    // ሠ (0x1220..0x1226) -> ሰ (0x1230..0x1236)
    if (code >= 0x1220 && code <= 0x1226) {
      out += String.fromCharCode(0x1230 + (code - 0x1220));
      continue;
    }
    // ዐ (0x12d0..0x12d6) -> አ (0x12a0..0x12a6)
    if (code >= 0x12d0 && code <= 0x12d6) {
      out += String.fromCharCode(0x12a0 + (code - 0x12d0));
      continue;
    }
    // ፀ (0x1340..0x1346) -> ጸ (0x1338..0x133e)
    if (code >= 0x1340 && code <= 0x1346) {
      out += String.fromCharCode(0x1338 + (code - 0x1340));
      continue;
    }
    // ኃ (0x1283) / ሃ (0x1203) / ሐ (0x1210) -> ሀ (0x1200) for first/fourth-order h-variants
    if (code === 0x1203 || code === 0x1213 || code === 0x1283) {
      out += String.fromCharCode(0x1200);
      continue;
    }
    out += input[i];
  }
  return out.toLowerCase();
}

export function transliterateAmharicToLatin(input: string): string {
  let out = '';
  for (let i = 0; i < input.length; i++) {
    const code = input.charCodeAt(i);
    if (code >= 0x1200 && code <= 0x1357) {
      const base = code - (code % 8);
      const order = code % 8;
      const consonant = ETHIOPIC_BASE_MAP[base];
      if (consonant !== undefined) {
        if (order === 7) {
          // Labialized 8th order (e.g., ሏ = lwa, ሟ = mwa, ሯ = rwa)
          out += consonant === 'a' ? 'wa' : `${consonant}wa`;
        } else if (base === 0x12a0 || base === 0x12d0) {
          out += ETHIOPIC_VOWEL_ROW_A[order] ?? 'a';
        } else if (base === 0x1200 || base === 0x1210 || base === 0x1280) {
          out += order === 0 ? 'ha' : `h${ETHIOPIC_VOWELS[order] ?? ''}`;
        } else {
          out += `${consonant}${ETHIOPIC_VOWELS[order] ?? ''}`;
        }
        continue;
      }
    }
    out += input[i];
  }
  return out;
}

function normalizePhoneticLatin(input: string): string {
  return transliterateAmharicToLatin(input)
    .toLowerCase()
    .replace(/ph/g, 'f')
    .replace(/q/g, 'k')
    .replace(/c(?![h])/g, 'k')
    .replace(/v/g, 'b')
    .replace(/w/g, 'w')
    .replace(/([a-z])\1+/g, '$1')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function stripVowelsLoose(latin: string): string {
  return latin.replace(/[aeiou]/g, '');
}

export function buildPhoneSearchVariants(phone: string | null | undefined): string[] {
  if (!phone) return [];
  const digits = phone.replace(/\D/g, '');
  if (!digits) return [];
  const variants = new Set<string>([digits]);
  if (digits.startsWith('251') && digits.length >= 12) {
    const local9 = digits.slice(3);
    variants.add(local9);
    variants.add(`0${local9}`);
  } else if (digits.startsWith('0') && digits.length >= 10) {
    const local9 = digits.slice(1);
    variants.add(local9);
    variants.add(`251${local9}`);
  } else if (digits.length === 9 && (digits.startsWith('9') || digits.startsWith('7'))) {
    variants.add(`0${digits}`);
    variants.add(`251${digits}`);
  }
  return Array.from(variants);
}

export interface SmartSearchFields {
  texts?: Array<string | number | null | undefined>;
  phones?: Array<string | null | undefined>;
  keywords?: Array<string | number | null | undefined>;
}

export function matchesSmartSearch(query: string, fields: SmartSearchFields): boolean {
  const trimmed = query.trim();
  if (!trimmed) return true;

  const rawTokens = trimmed
    .split(/[\s,]+/)
    .map((tok) => tok.trim())
    .filter(Boolean);
  if (rawTokens.length === 0) return true;

  const allTextParts = [
    ...(fields.texts ?? []),
    ...(fields.keywords ?? []),
  ]
    .filter((v): v is string | number => v !== null && v !== undefined && String(v).trim() !== '')
    .map((v) => String(v));

  const combinedRaw = allTextParts.join(' ');
  const combinedNormAm = normalizeAmharicHomophones(combinedRaw);
  const combinedPhonetic = normalizePhoneticLatin(combinedRaw);
  const combinedConsonants = stripVowelsLoose(combinedPhonetic);

  const phoneVariants = (fields.phones ?? []).flatMap((p) => buildPhoneSearchVariants(p));

  return rawTokens.every((token) => {
    const cleanToken = token.startsWith('@') ? token.slice(1) : token;
    if (!cleanToken) return true;

    const normAmToken = normalizeAmharicHomophones(cleanToken);
    if (combinedNormAm.includes(normAmToken)) {
      return true;
    }

    // Phone matching (ignore spaces, dashes, +, and normalize +251 vs 09/07)
    const tokenDigits = cleanToken.replace(/\D/g, '');
    if (tokenDigits.length >= 3 && phoneVariants.length > 0) {
      const tokenPhoneCandidates = new Set<string>([tokenDigits]);
      if (tokenDigits.startsWith('251') && tokenDigits.length >= 5) {
        tokenPhoneCandidates.add(`0${tokenDigits.slice(3)}`);
        tokenPhoneCandidates.add(tokenDigits.slice(3));
      } else if (tokenDigits.startsWith('0') && tokenDigits.length >= 4) {
        tokenPhoneCandidates.add(tokenDigits.slice(1));
        tokenPhoneCandidates.add(`251${tokenDigits.slice(1)}`);
      }
      for (const candidate of tokenPhoneCandidates) {
        if (phoneVariants.some((pv) => pv.includes(candidate))) {
          return true;
        }
      }
    }

    // Cross-script Amharic <-> English phonetic matching
    const phoneticToken = normalizePhoneticLatin(cleanToken);
    if (phoneticToken.length >= 2) {
      if (combinedPhonetic.includes(phoneticToken)) {
        return true;
      }
      const consonantToken = stripVowelsLoose(phoneticToken);
      if (consonantToken.length >= 3 && combinedConsonants.includes(consonantToken)) {
        return true;
      }
    }

    return false;
  });
}
