import { coreTitle } from '@/data/artwork/albumArt';
import { normalizeForMatch, splitArtists } from '@/data/apple/motion';
import type {
  MetadataSourceRef,
  OfficialMetadataCandidate,
  PartialOfficialMetadata,
  SongMetadataQuery,
} from './types';

const MONTHS = [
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

const MONTH_INDEX: Record<string, number> = {
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
};

/** Official record labels, distributors, and production houses trusted for structured credit blocks. */
export const VERIFIED_OFFICIAL_CHANNELS = [
  't series',
  'tseries',
  'sony music',
  'sony music india',
  'sony music south',
  'aditya music',
  'lahari music',
  'saregama',
  'zee music',
  'tips official',
  'tips music',
  'junglee music',
  'think music',
  'muzik247',
  'muzik 247',
  'satyam videos',
  'speed records',
  'white hill music',
  'desi melodies',
  'svf music',
  'svf',
  'sun tv',
  'sun music',
  'sun pictures',
  'divo music',
  'mango music',
  'anand audio',
  'mrt music',
  'yrf',
  'yash raj films',
  'dharma productions',
  'hombale films',
  'mythri movie makers',
  'lyca productions',
  'red giant movies',
  'dvv entertainment',
  'geetha arts',
  'sithara entertainments',
  'vyjayanthi',
  'aashirvad cinemas',
  'wayfarer films',
  'red chillies entertainment',
  'eros now',
  'times music',
  'panorama music',
  'madhura audio',
  'shreyas music',
  'silly monks music',
  'everest marathi',
  'video palace',
  'fountain music',
  'sagarika music',
  'atlantic records',
  'republic records',
  'interscope',
  'columbia records',
  'warner records',
  'universal music',
  'rca records',
  'capitol records',
  'def jam',
  'island records',
  'parlophone',
  'polydor',
  'epic records',
  'bmg',
  'empire',
  'vevo',
  'hybe labels',
  'smtown',
  'jyp entertainment',
  'yg entertainment',
] as const;

const KNOWN_PRODUCTION_HOUSES = [
  'dharma productions',
  'yash raj films',
  'hombale films',
  'mythri movie makers',
  'lyca productions',
  'sun pictures',
  'red giant movies',
  'dvv entertainment',
  'geetha arts',
  'sithara entertainments',
  'vyjayanthi movies',
  'vyjayanthi',
  'aashirvad cinemas',
  'wayfarer films',
  'red chillies entertainment',
  'haarika & hassine creations',
  'haarika and hassine',
  'uv creations',
  'sri venkateswara creations',
  'annapurna studios',
  'konidela production',
  'arkamedia',
  'arka media',
  'raaj kamal films',
  'wunderbar films',
  'seven screen studio',
  'ags entertainment',
  'maddock films',
  'excel entertainment',
  'bhansali productions',
  'nadiadwala grandson',
  'balaji motion pictures',
  'viacom18 studios',
  'jio studios',
  'svf entertainment',
  'anwar rasheed entertainments',
  'weekend blockbusters',
  'prithviraj productions',
  'paramvah studios',
  'pushkar films',
  'humble motion pictures',
  'white hill studios',
  'everest entertainment',
  'zee studios',
] as const;

const UNOFFICIAL_CHANNEL_MARKERS =
  /\b(?:fan\s*club|fan\s*page|fan\s*made|edits?|lyrics?|lyric\s*video|karaoke|covers?|reaction|status|whatsapp|lofi|lo-fi|slowed|reverb|8d|nightcore|dj\s*remix|mashup|parody|tribute|unofficial)\b/i;

const LANGUAGE_MAP: Record<string, string> = {
  tel: 'Telugu',
  te: 'Telugu',
  telugu: 'Telugu',
  tollywood: 'Telugu',
  hin: 'Hindi',
  hi: 'Hindi',
  hindi: 'Hindi',
  bollywood: 'Hindi',
  tam: 'Tamil',
  ta: 'Tamil',
  tamil: 'Tamil',
  kollywood: 'Tamil',
  mal: 'Malayalam',
  ml: 'Malayalam',
  malayalam: 'Malayalam',
  mollywood: 'Malayalam',
  kan: 'Kannada',
  kn: 'Kannada',
  kannada: 'Kannada',
  sandalwood: 'Kannada',
  pan: 'Punjabi',
  pa: 'Punjabi',
  punjabi: 'Punjabi',
  ben: 'Bengali',
  bn: 'Bengali',
  bengali: 'Bengali',
  bangla: 'Bengali',
  mar: 'Marathi',
  mr: 'Marathi',
  marathi: 'Marathi',
  guj: 'Gujarati',
  gu: 'Gujarati',
  gujarati: 'Gujarati',
  ori: 'Odia',
  odia: 'Odia',
  asm: 'Assamese',
  assamese: 'Assamese',
  urd: 'Urdu',
  ur: 'Urdu',
  urdu: 'Urdu',
  eng: 'English',
  en: 'English',
  english: 'English',
  kor: 'Korean',
  ko: 'Korean',
  korean: 'Korean',
  'k-pop': 'Korean',
  jpn: 'Japanese',
  ja: 'Japanese',
  japanese: 'Japanese',
  'j-pop': 'Japanese',
  spa: 'Spanish',
  es: 'Spanish',
  spanish: 'Spanish',
  fra: 'French',
  fre: 'French',
  fr: 'French',
  french: 'French',
  por: 'Portuguese',
  pt: 'Portuguese',
  portuguese: 'Portuguese',
  ara: 'Arabic',
  ar: 'Arabic',
  arabic: 'Arabic',
  deu: 'German',
  ger: 'German',
  de: 'German',
  german: 'German',
  ita: 'Italian',
  it: 'Italian',
  italian: 'Italian',
};

const SCRIPT_LANGUAGE_PATTERNS: readonly [string, RegExp][] = [
  ['Telugu', /[\u0C00-\u0C7F]/],
  ['Hindi', /[\u0900-\u097F]/],
  ['Tamil', /[\u0B80-\u0BFF]/],
  ['Malayalam', /[\u0D00-\u0D7F]/],
  ['Kannada', /[\u0C80-\u0CFF]/],
  ['Punjabi', /[\u0A00-\u0A7F]/],
  ['Bengali', /[\u0980-\u09FF]/],
  ['Gujarati', /[\u0A80-\u0AFF]/],
  ['Korean', /[\uAC00-\uD7AF]/],
  ['Japanese', /[\u3040-\u30FF]/],
];

const METADATA_SUFFIX_NOISE =
  /\s*[([](?:telugu|hindi|tamil|malayalam|kannada|punjabi|bengali|marathi|english|original\s+motion\s+picture\s+soundtrack|motion\s+picture\s+soundtrack|soundtrack|ost|deluxe(?:\s+edition)?|expanded(?:\s+edition)?|single|ep)\b[^)\]]*[)\]]|\s+-\s*(?:single|ep|telugu|hindi|tamil|malayalam|kannada|punjabi|bengali|marathi)\b.*$/gi;

/** Validates strict calendar `YYYY-MM-DD` dates and returns normalized ISO `YYYY-MM-DD`, or null. */
export function parseStrictIsoDate(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();

  // ISO 8601 date or timestamp: YYYY-MM-DD or YYYY-MM-DDTHH:mm:ssZ
  const iso = /^(\d{4})-(\d{2})-(\d{2})(?:T.*)?$/.exec(trimmed);
  if (iso) {
    return validateCalendarDate(Number(iso[1]), Number(iso[2]), Number(iso[3]));
  }

  // "DD Month YYYY" (e.g., "23 December 2019")
  const dmy = /^(\d{1,2})\s+([A-Za-z]+),?\s+(\d{4})$/.exec(trimmed);
  if (dmy) {
    const month = MONTH_INDEX[dmy[2]!.toLowerCase()];
    if (month) return validateCalendarDate(Number(dmy[3]), month, Number(dmy[1]));
  }

  // "Month DD, YYYY" (e.g., "December 23, 2019")
  const mdy = /^([A-Za-z]+)\s+(\d{1,2}),?\s+(\d{4})$/.exec(trimmed);
  if (mdy) {
    const month = MONTH_INDEX[mdy[1]!.toLowerCase()];
    if (month) return validateCalendarDate(Number(mdy[3]), month, Number(mdy[2]));
  }

  return null;
}

function validateCalendarDate(year: number, month: number, day: number): string | null {
  const maxYear = new Date().getUTCFullYear() + 1;
  if (year < 1900 || year > maxYear || month < 1 || month > 12 || day < 1 || day > 31) return null;
  const check = new Date(Date.UTC(year, month - 1, day));
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    return null;
  }
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/** Extracts a 4-digit release year from ISO date or year-only string, without fabricating day/month. */
export function parseReleaseYear(raw: string | null | undefined): number | null {
  if (!raw) return null;
  const match = /\b(19\d{2}|20\d{2})\b/.exec(raw.trim());
  if (!match) return null;
  const year = Number(match[1]);
  const maxYear = new Date().getUTCFullYear() + 1;
  return year >= 1900 && year <= maxYear ? year : null;
}

/** Formats a verified `YYYY-MM-DD` ISO date strictly as `DD Month YYYY` (e.g., `23 December 2019`). */
export function formatOfficialReleaseDate(isoDate: string | null | undefined): string | null {
  const valid = parseStrictIsoDate(isoDate);
  if (!valid) return null;
  const [y, m, d] = valid.split('-').map(Number) as [number, number, number];
  const monthName = MONTHS[m - 1];
  if (!monthName) return null;
  return `${String(d).padStart(2, '0')} ${monthName} ${y}`;
}

/** Formats duration in seconds as `M:SS` or `H:MM:SS`. */
export function formatTrackDuration(durationSec: number | null | undefined): string | null {
  if (durationSec == null || !Number.isFinite(durationSec) || durationSec <= 0) return null;
  const total = Math.round(durationSec);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
  }
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

/** Maps ISO 639 codes, industry/genre cues, or native scripts to canonical language names. */
export function normalizeLanguage(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const lower = trimmed.toLowerCase();
  if (LANGUAGE_MAP[lower]) return LANGUAGE_MAP[lower]!;
  for (const [key, canonical] of Object.entries(LANGUAGE_MAP)) {
    if (key.length >= 4 && new RegExp(`\\b${key}\\b`, 'i').test(lower)) return canonical;
  }
  for (const [lang, rx] of SCRIPT_LANGUAGE_PATTERNS) {
    if (rx.test(trimmed)) return lang;
  }
  return null;
}

/** Detects explicit language tags inside text (skipping words that belong to the song title itself). */
export function detectExplicitLanguage(text: string, ignoreTitle = ''): string | null {
  const lower = text.toLowerCase();
  const ignored = ignoreTitle.toLowerCase();
  const explicitKeys = [
    'telugu',
    'hindi',
    'tamil',
    'malayalam',
    'kannada',
    'punjabi',
    'bengali',
    'marathi',
    'gujarati',
    'korean',
    'japanese',
    'spanish',
    'french',
    'english',
  ] as const;
  for (const key of explicitKeys) {
    if (ignored && new RegExp(`\\b${key}\\b`, 'i').test(ignored)) continue;
    if (key === 'english') {
      if (/(?:[([|/-]\s*english\b|\benglish\s+(?:version|dub|edition)\b)/i.test(lower)) return 'English';
      continue;
    }
    if (new RegExp(`\\b${key}\\b`, 'i').test(lower)) return LANGUAGE_MAP[key]!;
  }
  for (const [lang, rx] of SCRIPT_LANGUAGE_PATTERNS) {
    if (rx.test(text)) return lang;
  }
  return null;
}

/** Detects release version / edition (Remix, Live, Acoustic, Unplugged, Reprise, Cover, etc.). */
export function detectReleaseVersion(title: string): string | null {
  const checks: readonly [string, RegExp][] = [
    ['Remix', /\bremix\b/i],
    ['Live', /\blive\b|\bconcert\b/i],
    ['Unplugged', /\bunplugged\b/i],
    ['Acoustic', /\bacoustic\b/i],
    ['Reprise', /\breprise\b/i],
    ['Instrumental', /\binstrumental\b|\bkaraoke\b/i],
    ['Cover', /\bcover\b/i],
    ['Slowed & Reverb', /\bslowed\b|\breverb\b|\blo[\s-]?fi\b/i],
    ['Radio Edit', /\bradio\s+edit\b/i],
    ['Extended', /\bextended\s+(?:mix|version)\b/i],
  ];
  for (const [label, rx] of checks) {
    if (rx.test(title)) return label;
  }
  return null;
}

/** Extracts officially credited featuring artists from "(feat. X)" / "ft. X" patterns. */
export function extractFeaturingArtists(title: string, artistLine = ''): string[] {
  const found: string[] = [];
  const patterns = [
    /[([](?:feat\.?|ft\.?|featuring)\s+([^)\]]+)[)\]]/gi,
    /\b(?:feat\.?|ft\.?|featuring)\s+([^()[\]|–—-]+)$/gi,
  ];
  for (const source of [title, artistLine]) {
    for (const rx of patterns) {
      let match: RegExpExecArray | null;
      rx.lastIndex = 0;
      while ((match = rx.exec(source)) !== null) {
        const raw = match[1]?.trim();
        if (raw) found.push(...splitCreditNames(raw));
      }
    }
  }
  return dedupeNames(found);
}

/** Cleans a song/album title for strict comparison while keeping core words intact. */
export function cleanTitleForComparison(text: string): string {
  return coreTitle(text).replace(METADATA_SUFFIX_NOISE, '').replace(/\s+/g, ' ').trim();
}

/** Splits a comma / ampersand / slash credit string into clean individual names while preserving official spellings. */
export function splitCreditNames(raw: string): string[] {
  const cleaned = raw
    .replace(/\s*\((?:vocals?|singers?|composer|music|lyrics?|lyricist|arranger|programmer|producer|feat\.?|ft\.?)\)\s*/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return [];
  // Keep well-known duos/entity names intact when splitting on `&`
  const parts = cleaned.split(/\s*(?:,|;|•|\/|\band\b|\b&\b|\bfeat\.?\b|\bft\.?\b|\bfeaturing\b)\s*/i);
  const out: string[] = [];
  for (const part of parts) {
    const trimmed = part.replace(/^[-–—:|•\s]+|[-–—:|•\s]+$/g, '').trim();
    if (trimmed.length >= 2 && !/^(?:n\/a|none|unknown|various|na|-|—)$/i.test(trimmed)) {
      out.push(trimmed);
    }
  }
  return dedupeNames(out);
}

/** Deduplicates artist/credit names case- and diacritic-insensitively, keeping the richest official spelling. */
export function dedupeNames(names: readonly string[]): string[] {
  const map = new Map<string, string>();
  for (const raw of names) {
    const trimmed = raw.replace(/\s+/g, ' ').trim();
    if (!trimmed) continue;
    const key = normalizeForMatch(trimmed);
    if (!key) continue;
    const existing = map.get(key);
    if (!existing) {
      map.set(key, trimmed);
      continue;
    }
    // Prefer properly cased / richer official spelling (e.g., "A. R. Rahman" over "ar rahman")
    const existingScore = spellingRichness(existing);
    const nextScore = spellingRichness(trimmed);
    if (nextScore > existingScore) map.set(key, trimmed);
  }
  return [...map.values()];
}

function spellingRichness(name: string): number {
  let score = 0;
  if (/[A-Z]/.test(name) && /[a-z]/.test(name)) score += 4;
  if (/[^\x00-\x7F]/.test(name)) score += 2; // official diacritics / native script
  if (/\./.test(name)) score += 1; // initials like "A. R." / "M. M."
  score += Math.min(3, name.length / 20);
  return score;
}

/** Returns true ONLY when the channel is an authentic official label, production house, or VEVO channel. */
export function isVerifiedOfficialChannel(channel: string): boolean {
  const trimmed = channel.trim();
  if (!trimmed || UNOFFICIAL_CHANNEL_MARKERS.test(trimmed)) return false;
  const norm = normalizeForMatch(trimmed);
  if (!norm) return false;
  if (trimmed.toLowerCase().endsWith('vevo')) return true;
  return VERIFIED_OFFICIAL_CHANNELS.some(
    (official) => norm === official || norm.startsWith(`${official} `) || norm.includes(official),
  );
}

function looksLikeProductionCompany(value: string): boolean {
  const norm = normalizeForMatch(value);
  if (!norm) return false;
  if (KNOWN_PRODUCTION_HOUSES.some((h) => norm.includes(h))) return true;
  return /\b(?:productions?|pictures|films|studios?|entertainments?|creations?|cinemas?|movies|banner|media\s*works)\b/i.test(
    value,
  );
}

function cleanLabelName(raw: string): string | null {
  const cleaned = raw
    .replace(/^[℗©(P)(C)\s\d,-]+/i, '')
    .replace(/\s*\(under\s+exclusive\s+license[^)]*\)/gi, '')
    .replace(/,\s*a\s+division\s+of\b.*$/i, '')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned.length >= 2 ? cleaned : null;
}

/**
 * Parses officially verified YouTube descriptions:
 * 1. Auto-generated DDEX distribution tracks ("Provided to YouTube by ..." + "Auto-generated by YouTube.")
 * 2. Verified official music label / production house video descriptions.
 *
 * Strictly ignores YouTube upload dates and rejects unofficial/random channels.
 */
export function parseOfficialYouTubeDescription(
  description: string,
  channel: string,
  videoId: string,
  isTrackPageTitle?: string,
): PartialOfficialMetadata | null {
  if (!description || !description.trim()) return null;

  const isDdexAutoTrack =
    /^Provided to YouTube by\s+.+/im.test(description) && /Auto-generated by YouTube\.?/i.test(description);
  const isOfficialLabel = isVerifiedOfficialChannel(channel);

  if (!isDdexAutoTrack && !isOfficialLabel) return null;

  const lines = description.split(/\r?\n/).map((l) => l.trim());
  const singers: string[] = [];
  const composers: string[] = [];
  const lyricists: string[] = [];
  const musicDirectors: string[] = [];
  const musicProducers: string[] = [];
  const arrangersProgrammers: string[] = [];
  const featuringArtists: string[] = [];

  let officialTitle: string | null = null;
  let releaseDate: string | null = null;
  let releaseYear: number | null = null;
  let albumOrMovie: string | null = null;
  let language: string | null = null;
  let recordLabel: string | null = null;
  let productionHouse: string | null = null;

  // 1. DDEX structured header (authoritative digital distribution delivery)
  if (isDdexAutoTrack) {
    const provided = /^Provided to YouTube by\s+(.+)$/im.exec(description);
    if (provided?.[1]) {
      recordLabel = cleanLabelName(provided[1]) ?? recordLabel;
    }

    // DDEX line 3: "Song Title · Primary Artist · Secondary Artist"
    const nonEmpty = lines.filter(Boolean);
    const providedIdx = nonEmpty.findIndex((l) => /^Provided to YouTube by\s+/i.test(l));
    if (providedIdx >= 0) {
      const songLine = nonEmpty[providedIdx + 1];
      if (songLine && songLine.includes('·')) {
        const titlePart = songLine.split('·')[0]?.trim();
        if (titlePart) {
          officialTitle = titlePart;
          featuringArtists.push(...extractFeaturingArtists(titlePart));
        }
      }
      const albumLine = nonEmpty[providedIdx + 2];
      if (
        albumLine &&
        !/^[℗©]/.test(albumLine) &&
        !/^Released on:/i.test(albumLine) &&
        !/^Auto-generated/i.test(albumLine) &&
        !albumLine.includes(':')
      ) {
        albumOrMovie = albumLine;
      }
    }

    // DDEX copyright line: "℗ 2021 Lahari Music / T-Series"
    const pLine = /^℗\s*(\d{4})?\s*(.+)$/m.exec(description);
    if (pLine) {
      if (pLine[1]) releaseYear = parseReleaseYear(pLine[1]);
      if (pLine[2]) {
        const cleaned = cleanLabelName(pLine[2]);
        if (cleaned) recordLabel = cleaned;
      }
    }

    // DDEX exact official release date: "Released on: 2021-11-10"
    const releasedOn = /^Released on:\s*(.+)$/im.exec(description);
    if (releasedOn?.[1]) {
      releaseDate = parseStrictIsoDate(releasedOn[1]);
      releaseYear = parseReleaseYear(releasedOn[1]) ?? releaseYear;
    }
  }

  // 2. Role-separated official credit lines (longest / most specific role match FIRST)
  const CREDIT_RULES: readonly [string, RegExp][] = [
    ['arranger', /^(?:music\s+)?(?:arranger|arranged\s*(?:&|and)\s*programmed\s*by|arranged\s*by|programmer|music\s+programmer|programmed\s*by|rhythm\s+programmer|additional\s+programming|orchestration)\s*[:\-–—]\s*(.+)$/i],
    ['musicDirector', /^(?:music\s+director|music\s+direction)\s*[:\-–—]\s*(.+)$/i],
    ['musicProducer', /^(?:music\s+producer|record\s+producer|co-?producer|additional\s+producer|vocal\s+producer)\s*[:\-–—]\s*(.+)$/i],
    ['recordLabel', /^(?:music\s+label|record\s+label|label|audio\s+on|music\s+on|music\s+partner)\s*[:\-–—]\s*(.+)$/i],
    ['productionHouse', /^(?:production\s+house|production\s+company|banner|produced\s+under|studio|presented\s+by)\s*[:\-–—]\s*(.+)$/i],
    ['producerGeneric', /^(?:producer|produced\s+by)\s*[:\-–—]\s*(.+)$/i],
    ['composer', /^(?:music\s+composer|composer|composed\s*by|music\s*by|music)\s*[:\-–—]\s*(.+)$/i],
    ['lyricist', /^(?:lyricist|lyrics\s*by|lyrics|songwriter|words\s*by)\s*[:\-–—]\s*(.+)$/i],
    ['singer', /^(?:singers?|vocalists?|lead\s+vocals?|vocals?\s*by|vocals?|playback\s+singers?|sung\s*by)\s*[:\-–—]\s*(.+)$/i],
    ['featuring', /^(?:featuring|featured\s+artists?|feat\.?)\s*[:\-–—]\s*(.+)$/i],
    ['albumOrMovie', /^(?:movie\s+name|album\s+name|movie|film|album)\s*[:\-–—]\s*(.+)$/i],
    ['language', /^(?:language|song\s+language)\s*[:\-–—]\s*(.+)$/i],
    ['songTitle', /^(?:song\s+name|song\s+title|song|track)\s*[:\-–—]\s*(.+)$/i],
  ];

  // Lines that look like film/video crew credits we must NOT misclassify as audio credits
  const IGNORE_LINE = /^(?:video\s+director|directed\s+by|director|starring|cast|dop|cinematography|editor|choreography|choreographer|art\s+director|costume|vfx|di|colorist|subscribe|follow|stream|listen|download|http|www\.|#)/i;

  for (const line of lines) {
    if (!line || line.length > 260 || IGNORE_LINE.test(line)) continue;
    for (const [role, rx] of CREDIT_RULES) {
      const m = rx.exec(line);
      if (!m?.[1]) continue;
      const value = m[1].trim();
      if (!value || /^https?:\/\//i.test(value)) break;

      switch (role) {
        case 'singer':
          singers.push(...splitCreditNames(value));
          break;
        case 'composer':
          composers.push(...splitCreditNames(value));
          break;
        case 'musicDirector':
          musicDirectors.push(...splitCreditNames(value));
          break;
        case 'lyricist':
          lyricists.push(...splitCreditNames(value));
          break;
        case 'musicProducer':
          musicProducers.push(...splitCreditNames(value));
          break;
        case 'producerGeneric':
          if (isDdexAutoTrack) {
            if (looksLikeProductionCompany(value)) {
              productionHouse ??= value;
            } else {
              musicProducers.push(...splitCreditNames(value));
            }
          } else if (looksLikeProductionCompany(value)) {
            productionHouse ??= value;
          }
          break;
        case 'arranger':
          arrangersProgrammers.push(...splitCreditNames(value));
          break;
        case 'featuring':
          featuringArtists.push(...splitCreditNames(value));
          break;
        case 'recordLabel':
          recordLabel ??= cleanLabelName(value);
          break;
        case 'productionHouse':
          productionHouse ??= value.replace(/\s+/g, ' ').trim();
          break;
        case 'albumOrMovie':
          albumOrMovie ??= value.replace(/\s+/g, ' ').trim();
          break;
        case 'language':
          language ??= normalizeLanguage(value);
          break;
        case 'songTitle':
          officialTitle ??= value.replace(/\s+/g, ' ').trim();
          break;
      }
      break;
    }
  }

  // Official production house channel itself (e.g., Dharma Productions, Hombale Films, Mythri Movie Makers)
  if (!productionHouse && isOfficialLabel && looksLikeProductionCompany(channel)) {
    productionHouse = channel.trim();
  }

  if (isTrackPageTitle) {
    featuringArtists.push(...extractFeaturingArtists(isTrackPageTitle));
  }

  const fields: string[] = [];
  if (officialTitle) fields.push('title');
  if (releaseDate) fields.push('releaseDate');
  if (singers.length) fields.push('singers');
  if (composers.length) fields.push('composers');
  if (musicDirectors.length) fields.push('musicDirectors');
  if (lyricists.length) fields.push('lyricists');
  if (musicProducers.length) fields.push('musicProducers');
  if (arrangersProgrammers.length) fields.push('arrangersProgrammers');
  if (featuringArtists.length) fields.push('featuringArtists');
  if (albumOrMovie) fields.push('albumOrMovie');
  if (language) fields.push('language');
  if (recordLabel) fields.push('recordLabel');
  if (productionHouse) fields.push('productionHouse');

  if (!fields.length) return null;

  const source: MetadataSourceRef = {
    kind: isDdexAutoTrack ? 'youtube-ddex' : 'official-label-credits',
    name: isDdexAutoTrack
      ? `Official Distribution Metadata (${recordLabel ?? 'YouTube Music'})`
      : `Official Channel Credits (${channel.trim()})`,
    referenceId: videoId,
    url: `https://www.youtube.com/watch?v=${videoId}`,
    verifiedAt: Date.now(),
    fields,
  };

  return {
    title: officialTitle,
    releaseDate,
    releaseYear,
    singers: dedupeNames(singers),
    composers: dedupeNames(composers),
    lyricists: dedupeNames(lyricists),
    musicDirectors: dedupeNames(musicDirectors),
    albumOrMovie,
    language,
    recordLabel,
    productionHouse,
    featuringArtists: dedupeNames(featuringArtists),
    musicProducers: dedupeNames(musicProducers),
    arrangersProgrammers: dedupeNames(arrangersProgrammers),
    source,
  };
}

function tokenSet(text: string): string[] {
  const norm = normalizeForMatch(cleanTitleForComparison(text));
  if (!norm) return [];
  const stop = new Set(['the', 'a', 'an', 'of', 'from', 'in', 'on', 'to', 'and', 'song', 'video', 'official']);
  const tokens = norm.split(' ').filter(Boolean);
  const filtered = tokens.filter((t) => !stop.has(t));
  return filtered.length ? filtered : tokens;
}

function wholeTermMatch(haystack: string, needle: string): boolean {
  if (!haystack || !needle) return false;
  const escaped = needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?:^| )${escaped}(?: |$)`).test(haystack);
}

/**
 * Strict multi-factor song verification gate.
 * Prevents matching a different artist's song with the same title, a dubbed
 * version in another language, a remix/cover/live edition mismatch, or a compilation.
 */
export function matchesOfficialCandidate(
  query: SongMetadataQuery,
  candidate: OfficialMetadataCandidate,
): { matched: boolean; score: number } {
  // 1. Exact ISRC match is authoritative 1:1 recording identity
  if (query.isrc && candidate.isrc) {
    const qIsrc = query.isrc.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
    const cIsrc = candidate.isrc.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
    if (qIsrc && cIsrc && qIsrc === cIsrc) {
      return { matched: true, score: 100 };
    }
  }

  if (candidate.isCompilation) return { matched: false, score: 0 };

  // 2. Release version guard (never mix Original studio cut with Remix / Live / Cover / Instrumental / Slowed)
  const wantVersion = query.releaseVersion ?? detectReleaseVersion(query.title);
  const candVersion = candidate.releaseVersion ?? detectReleaseVersion(candidate.title);
  if (wantVersion !== candVersion) {
    return { matched: false, score: 0 };
  }

  // 3. Language conflict guard (critical for Pan-India dubbed songs: Telugu vs Hindi vs Tamil vs Malayalam)
  const wantLang =
    normalizeLanguage(query.language) ??
    detectExplicitLanguage(`${query.title} ${query.album ?? ''}`, cleanTitleForComparison(query.title));
  const candLang =
    normalizeLanguage(candidate.language) ??
    detectExplicitLanguage(`${candidate.title} ${candidate.album ?? ''}`, cleanTitleForComparison(query.title));
  if (wantLang && candLang && wantLang !== candLang) {
    return { matched: false, score: 0 };
  }

  // 4. Exact song title verification
  const wantTitle = normalizeForMatch(cleanTitleForComparison(query.title));
  const candTitle = normalizeForMatch(cleanTitleForComparison(candidate.title));
  if (!wantTitle || !candTitle) return { matched: false, score: 0 };

  const exactTitle = wantTitle === candTitle;
  const wantTokens = tokenSet(query.title);
  const candTokens = tokenSet(candidate.title);
  const overlapWant = wantTokens.filter((t) => candTokens.includes(t)).length / Math.max(1, wantTokens.length);
  const overlapCand = candTokens.filter((t) => wantTokens.includes(t)).length / Math.max(1, candTokens.length);

  if (!exactTitle && (overlapWant < 0.9 || overlapCand < 0.75)) {
    return { matched: false, score: 0 };
  }

  // 5. Artist identity gate (mandatory — never match on title alone!)
  const wantArtists = splitArtists(query.artist);
  const candArtists = candidate.artists.flatMap((a) => splitArtists(a));
  const artistMatches = wantArtists.filter((w) =>
    candArtists.some((c) => c === w || (w.length >= 4 && wholeTermMatch(c, w)) || (c.length >= 4 && wholeTermMatch(w, c))),
  );
  if (wantArtists.length > 0 && artistMatches.length === 0) {
    return { matched: false, score: 0 };
  }

  // 6. Movie / Album verification (when both sides name a distinct non-single album)
  const cleanQueryAlbum = query.album ? normalizeForMatch(cleanTitleForComparison(query.album)) : '';
  const queryAlbumPrimary = query.album
    ? normalizeForMatch(cleanTitleForComparison(query.album).split(/\s*(?::|–|—|\s-\s)\s*/)[0] ?? '')
    : '';
  const cleanCandAlbum = candidate.album ? normalizeForMatch(cleanTitleForComparison(candidate.album)) : '';
  const candAlbumPrimary = candidate.album
    ? normalizeForMatch(cleanTitleForComparison(candidate.album).split(/\s*(?::|–|—|\s-\s)\s*/)[0] ?? '')
    : '';

  const queryHasDistinctAlbum = cleanQueryAlbum.length >= 3 && cleanQueryAlbum !== wantTitle;
  const candHasDistinctAlbum = cleanCandAlbum.length >= 3 && cleanCandAlbum !== candTitle;

  let albumMatched = false;
  if (queryHasDistinctAlbum && candHasDistinctAlbum) {
    albumMatched =
      cleanQueryAlbum === cleanCandAlbum ||
      (queryAlbumPrimary.length >= 3 && candAlbumPrimary.length >= 3 && queryAlbumPrimary === candAlbumPrimary) ||
      (queryAlbumPrimary.length >= 4 && wholeTermMatch(cleanCandAlbum, queryAlbumPrimary)) ||
      (candAlbumPrimary.length >= 4 && wholeTermMatch(cleanQueryAlbum, candAlbumPrimary));

    // If BOTH sides name totally different movies/albums, reject to avoid same-title collisions
    if (!albumMatched) {
      return { matched: false, score: 0 };
    }
  }

  // 7. Duration sanity check (original audio match)
  if (query.durationSec && candidate.durationSec && query.durationSec > 30 && candidate.durationSec > 30) {
    const diff = Math.abs(query.durationSec - candidate.durationSec);
    if (diff > 45) return { matched: false, score: 0 };
  }

  let score = exactTitle ? 45 : 32;
  score += Math.min(30, artistMatches.length * 18);
  if (albumMatched) score += 18;
  if (wantLang && candLang && wantLang === candLang) score += 7;
  if (query.durationSec && candidate.durationSec && Math.abs(query.durationSec - candidate.durationSec) <= 10) {
    score += 5;
  }

  return { matched: score >= 60, score: Math.min(100, score) };
}
