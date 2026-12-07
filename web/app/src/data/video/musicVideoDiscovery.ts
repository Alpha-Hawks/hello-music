import { coreTitle } from '@/data/artwork/albumArt';
import { normalizeForMatch, splitArtists } from '@/data/apple/motion';
import { getInnertube, getMusicClient } from '@/playback/youtube/innertube';

export type VideoSourceTier =
  | 'embedded'
  | 'official-production-house'
  | 'official-label'
  | 'official-artist'
  | 'official-distributor'
  | 'ytm-counterpart';

export interface VideoDiscoveryQuery {
  /** Playing track's audio videoId (e.g., YouTube Music ATV id). */
  trackVideoId: string;
  title: string;
  artist: string;
  album?: string | null;
  language?: string | null;
  durationSec?: number | null;
  releaseYear?: number | null;
  isrc?: string | null;
  /** Already-available direct widescreen video on the playing track itself. */
  directVideo?: { videoId: string; aspect: number; heights: number[] } | null;
}

export interface VideoCandidate {
  videoId: string;
  title: string;
  channel: string;
  channelId?: string | null;
  durationSec: number | null;
  description?: string | null;
  publishYear?: number | null;
  isCounterpart?: boolean;
  musicVideoType?: string | null;
  isLive?: boolean;
  playable?: boolean;
  isWidescreen?: boolean | null;
}

export interface VerifiedVideoDetails {
  videoId: string;
  title: string;
  channel: string;
  channelId?: string | null;
  durationSec: number | null;
  description?: string | null;
  publishYear?: number | null;
  isLive?: boolean;
  playable?: boolean;
  isWidescreen?: boolean | null;
}

export interface TrackInspection {
  /** Canonical track metadata from YouTube Music's watch-queue entry (fills missing album/artists on Home cards). */
  canonical?: {
    title?: string | null;
    artist?: string | null;
    album?: string | null;
    durationSec?: number | null;
    releaseYear?: number | null;
  } | null;
  /** Strictly verified MUSIC_VIDEO_TYPE_OMV counterpart paired by YouTube Music, if present. */
  counterpart?: VideoCandidate | null;
}

export interface VerifiedMusicVideo {
  /** The verified playable YouTube videoId for the exact official music video. */
  videoId: string;
  /** Canonical YouTube watch URL. */
  url: string;
  title: string;
  channel: string;
  channelId?: string | null;
  source: VideoSourceTier;
  confidence: number;
  durationSec: number | null;
  verifiedAt: number;
}

export interface VideoDiscoveryProvider {
  inspectTrack?(trackVideoId: string): Promise<TrackInspection | null>;
  findCounterpart?(trackVideoId: string): Promise<VideoCandidate | null>;
  searchVideos(query: string): Promise<VideoCandidate[]>;
  inspectVideo?(videoId: string): Promise<VerifiedVideoDetails | null>;
}

const LEGACY_CACHE_KEYS = ['hellomusic:mv-discovery:v1'];
const CACHE_KEY = 'hellomusic:mv-discovery:v2';
const CACHE_LIMIT = 400;
const HIT_TTL_MS = 14 * 24 * 60 * 60_000;
const MISS_TTL_MS = 12 * 60 * 60_000;
export const MIN_VERIFICATION_CONFIDENCE = 75;

/**
 * Authorized official music labels across Telugu, Hindi, Tamil, Malayalam, Kannada,
 * Punjabi, Bengali, Marathi, and International industries.
 */
const OFFICIAL_LABELS = [
  // Pan-India & Hindi
  't series',
  'tseries',
  'sony music',
  'sony music india',
  'sony music south',
  'sony music marathi',
  'zee music',
  'zee music company',
  'zee music south',
  'zee music marathi',
  'zee music bangla',
  'saregama',
  'saregama music',
  'saregama telugu',
  'saregama tamil',
  'saregama malayalam',
  'saregama kannada',
  'saregama punjabi',
  'saregama bengali',
  'saregama marathi',
  'tips official',
  'tips music',
  'tips punjabi',
  'tips marathi',
  'eros now',
  'eros now music',
  'times music',
  'times music punjabi',
  'times music marathi',
  'panorama music',
  'junglee music',
  'vyrl originals',
  'desi music factory',
  'universal music india',
  'warner music india',
  // Telugu
  'aditya music',
  'lahari music',
  'mango music',
  'madhura audio',
  'shreyas music',
  'silly monks music',
  't series telugu',
  'vel records',
  // Tamil
  'sun tv',
  'sun music',
  'think music',
  'think music india',
  'divo music',
  't series tamil',
  'gemini audio',
  'ayngaran',
  // Malayalam
  'muzik247',
  'muzik 247',
  'satyam videos',
  'satyam audios',
  'manorama music',
  'goodwill entertainments',
  'millenium audios',
  't series malayalam',
  // Kannada
  'anand audio',
  'mrt music',
  'prk audio',
  'jhankar music',
  'd beats',
  'paramvah music',
  'a2 music',
  't series kannada',
  // Punjabi
  'speed records',
  'white hill music',
  't series apna punjab',
  'desi melodies',
  'humble music',
  'jass records',
  'sagahits',
  'saga music',
  'geet mp3',
  'crown records',
  'rehaan records',
  'brown town music',
  'run up records',
  'single track studios',
  'gringo entertainments',
  // Bengali
  'svf music',
  't series bangla',
  'asha audio',
  'amara muzik bengali',
  // Marathi
  'everest marathi',
  'video palace',
  'rajshri marathi',
  'fountain music',
  't series marathi',
  'ultra marathi',
  'wings marathi',
  'sagarika music',
  'krunal music',
  'planet marathi',
  // International
  'atlantic records',
  'republic records',
  'interscope records',
  'interscope',
  'columbia records',
  'warner records',
  'universal music',
  'rca records',
  'capitol records',
  'def jam',
  'island records',
  'epic records',
  'elektra records',
  'parlophone',
  'fueled by ramen',
  'spinnin records',
  'monstercat',
  'hybe labels',
  'smtown',
  'jyp entertainment',
  'yg entertainment',
  'bighit music',
  'disneymusicvevo',
];

/**
 * Official film production houses & movie studios.
 */
const PRODUCTION_HOUSES = [
  'yrf',
  'yash raj films',
  'dharma productions',
  'red chillies entertainment',
  'maddock films',
  'excel entertainment',
  'bhansali productions',
  'nadiadwala grandson',
  'jio studios',
  'hombale films',
  'hombaale',
  'kvn productions',
  'mythri movie makers',
  'dvv entertainment',
  'geetha arts',
  'sithara entertainments',
  'vyjayanthi movies',
  'vyjayanthi network',
  'haarika and hassine',
  'haarika hassine',
  'uv creations',
  'sri venkateswara creations',
  'annapurna studios',
  'ntr arts',
  'konidela pro company',
  'gmb entertainment',
  'lyca productions',
  'sun pictures',
  'red giant movies',
  'wunderbar films',
  'seven screen studio',
  'ags entertainment',
  'studio green',
  'raaj kamal films',
  'aashirvad cinemas',
  'wayfarer films',
  'prithviraj productions',
  'weekend blockbusters',
  'bhavana studios',
  'svf',
  'windows production',
  'eskay movies',
  'surinder films',
  'dev entertainment ventures',
  'grassroot entertainment',
  'jeetz filmworks',
  'red bulb studios',
  'zee studios',
  'a24',
  'marvel entertainment',
  'walt disney studios',
];

/**
 * Authorized official music distributors & global rights-holder networks.
 */
const OFFICIAL_DISTRIBUTORS = [
  'believe music',
  'onerpm',
  'the orchard',
  'empire',
  'ultra music',
  'armada music',
  'kontor tv',
  'emi records',
  'bmg',
  'awal',
  'netwerk music',
];

/**
 * Unofficial channel indicators: ANY channel whose name contains one of these is
 * immediately rejected as unofficial, even if it also contains a label or artist name
 * (e.g. "Arijit Singh Fan Club", "T-Series Lyrics", "Ed Sheeran Covers").
 */
const UNOFFICIAL_CHANNEL_PATTERNS = [
  /\bfan\s*(?:club|page|channel|army|world|edits?|zone)?\b/i,
  /\bfans\b/i,
  /\blyric(?:s|al)?\b/i,
  /\bkaraoke\b/i,
  /\bcovers?\b/i,
  /\breact(?:ion|s)?\b/i,
  /\bstatus\b/i,
  /\bwhatsapp\b/i,
  /\blo[\s-]?fi\b/i,
  /\bslowed\b/i,
  /\breverb\b/i,
  /\bedits?\b/i,
  /\b#?shorts\b/i,
  /\breels?\b/i,
  /\bringtone(?:s)?\b/i,
  /\bmashup(?:s)?\b/i,
  /\bjukebox\b/i,
  /\bparody\b/i,
  /\btribute\b/i,
  /\b8d\b/i,
  /\bnightcore\b/i,
  /\bremix(?:es)?\b/i,
  /\bdj\s*mix\b/i,
  /\bclips?\b/i,
  /\bscenes?\b/i,
  /\btutorial(?:s)?\b/i,
  /\blessons?\b/i,
];

/**
 * Unwanted unofficial / non-music-video markers in titles.
 * Rejected unless the playing song's own title explicitly includes that exact edition.
 */
const ALWAYS_REJECT_TITLE_PATTERNS = [
  /\blyric(?:s|al)?\b/i,
  /\bwith\s+lyrics\b/i,
  /\bkaraoke\b/i,
  /\binstrumental\b/i,
  /\bcover\b/i,
  /\breact(?:ion|s)?\b/i,
  /\bmashup\b/i,
  /\bmedley\b/i,
  /\blo[\s-]?fi\b/i,
  /\bslowed\b/i,
  /\breverb\b/i,
  /\b[38]d\s*audio\b/i,
  /\bnightcore\b/i,
  /\bwhatsapp\b/i,
  /\bstatus\b/i,
  /\b#?shorts\b/i,
  /\breels?\b/i,
  /\bfan[\s-]?(?:made|edit|video|cut|trailer)\b/i,
  /\bvideo\s+edit\b/i,
  /\b(?:whatsapp|instagram|insta|gm|gn)\s*edit\b/i,
  /\bamv\b/i,
  /\btutorial\b/i,
  /\bpiano\s*(?:version|cover|tutorial|instrumental)\b/i,
  /\bguitar\s*(?:version|cover|lesson|chords)\b/i,
  /\bdance\s*(?:cover|choreography|performance|practice|video|reel)\b/i,
  /\bmaking\s+of\b/i,
  /\bsong\s+making\b/i,
  /\bbehind\s+the\s+scenes\b/i,
  /\bbts\b/i,
  /\binterview\b/i,
  /\bpodcast\b/i,
  /\btrailer\b/i,
  /\bteaser\b/i,
  /\bglimpse\b/i,
  /\bsneak\s*peek\b/i,
  /\bpromo\b/i,
  /\b(?:movie|fight|comedy|emotional|climax|mass|action)\s*scene\b/i,
  /\bfull\s*movie\b/i,
  /\bofficial\s*audio\b/i,
  /\baudio\s*(?:only|song|jukebox|launch|release|track)\b/i,
  /\bjukebox\b/i,
  /\bfull\s*(?:album|songs)\b/i,
  /\ball\s+songs\b/i,
  /\bnon[\s-]?stop\b/i,
  /\bcompilation\b/i,
  /\bbest\s+of\b/i,
  /\btop\s+\d+\b/i,
  /\bchipmunk\b/i,
  /\bbass\s*boosted\b/i,
  /\bsped\s*up\b/i,
  /\bspeed\s*up\b/i,
  /\b1\s*hour\b/i,
  /\bparody\b/i,
  /\bspoof\b/i,
  /\btribute\b/i,
  /\b(?:female|male|sad|kids|cartoon|dj)\s+version\b/i,
  /\breprise\b/i,
  /\bpre[\s-]?release\b/i,
  /\bsuccess\s+meet\b/i,
  /\bringtone\b/i,
  /\bbgm\b/i,
  /\bdj\s*mix\b/i,
];

const CONDITIONAL_EDITION_PATTERNS: { pattern: RegExp; allowedIfQueryMatches: RegExp }[] = [
  { pattern: /\bremix\b/i, allowedIfQueryMatches: /\bremix\b/i },
  {
    pattern: /\blive\b|\bconcert\b|\bstage\s*performance\b|\btour\s*video\b|\bmtv\s*unplugged\b/i,
    allowedIfQueryMatches: /\blive\b|\bconcert\b|\bunplugged\b/i,
  },
  { pattern: /\bunplugged\b|\bacoustic\b/i, allowedIfQueryMatches: /\bunplugged\b|\bacoustic\b/i },
];

const OFFICIAL_VIDEO_SIGNALS = [
  /\bofficial\s+music\s+video\b/i,
  /\bofficial\s+video\b/i,
  /\bfull\s+video\s+song\b/i,
  /\bvideo\s+song\b/i,
  /\bofficial\s+mv\b/i,
  /\(\s*official\s+video\s*\)/i,
  /\[\s*official\s+video\s*\]/i,
];

export const SUPPORTED_LANGUAGES = [
  'telugu',
  'hindi',
  'tamil',
  'malayalam',
  'kannada',
  'punjabi',
  'bengali',
  'marathi',
  'english',
] as const;

const SCRIPT_PATTERNS: readonly [string, RegExp][] = [
  ['telugu', /[\u0C00-\u0C7F]/],
  ['tamil', /[\u0B80-\u0BFF]/],
  ['malayalam', /[\u0D00-\u0D7F]/],
  ['kannada', /[\u0C80-\u0CFF]/],
  ['bengali', /[\u0980-\u09FF]/],
  ['punjabi', /[\u0A00-\u0A7F]/],
  // Devanagari is shared by Hindi & Marathi — returned as 'devanagari' so Hindi and Marathi don't conflict with each other
  ['devanagari', /[\u0900-\u097F]/],
];

const METADATA_NOISE_SUFFIX =
  /\s*[([](?:telugu|hindi|tamil|malayalam|kannada|punjabi|bengali|marathi|english|original\s+motion\s+picture\s+soundtrack|motion\s+picture\s+soundtrack|soundtrack|ost|deluxe(?:\s+edition)?|expanded(?:\s+edition)?|single|ep)\b[^)\]]*[)\]]|\s+-\s*(?:single|ep|telugu|hindi|tamil|malayalam|kannada|punjabi|bengali|marathi)\b.*$/gi;

function cleanMetadataText(text: string): string {
  return coreTitle(text).replace(METADATA_NOISE_SUFFIX, '').replace(/\s+/g, ' ').trim();
}

function detectLanguageTag(text: string, ignoreTitleWords = ''): string | null {
  const lower = text.toLowerCase();
  const ignored = ignoreTitleWords.toLowerCase();
  for (const lang of SUPPORTED_LANGUAGES) {
    if (ignored && new RegExp(`\\b${lang}\\b`, 'i').test(ignored)) continue;
    if (lang === 'english') {
      if (/(?:[([|/-]\s*english\b|\benglish\s+(?:version|dub|song|video|sub)\b)/i.test(lower)) return lang;
      continue;
    }
    if (new RegExp(`\\b${lang}\\b`, 'i').test(lower)) return lang;
  }
  for (const [lang, rx] of SCRIPT_PATTERNS) {
    if (rx.test(text)) return lang;
  }
  return null;
}

function languagesConflict(expected: string | null, candidate: string | null): boolean {
  if (!expected || !candidate) return false;
  if (expected === candidate) return false;
  // Devanagari script is native to both Hindi and Marathi
  if (candidate === 'devanagari' && (expected === 'hindi' || expected === 'marathi')) return false;
  if (expected === 'devanagari' && (candidate === 'hindi' || candidate === 'marathi')) return false;
  return true;
}

/**
 * Exact whole-word / whole-phrase boundary match over normalized space-separated text.
 * Eliminates partial-word false positives (e.g. "king" never matches "making", "fear" never matches "fearless").
 */
function containsWholePhrase(normalizedHaystack: string, normalizedNeedle: string): boolean {
  if (!normalizedHaystack || !normalizedNeedle) return false;
  const hayTokens = normalizedHaystack.split(' ').filter(Boolean);
  const needleTokens = normalizedNeedle.split(' ').filter(Boolean);
  if (!needleTokens.length || needleTokens.length > hayTokens.length) return false;

  for (let i = 0; i <= hayTokens.length - needleTokens.length; i++) {
    let matched = true;
    for (let j = 0; j < needleTokens.length; j++) {
      if (hayTokens[i + j] !== needleTokens[j]) {
        matched = false;
        break;
      }
    }
    if (matched) return true;
  }
  return false;
}

function significantTokens(text: string): string[] {
  const norm = normalizeForMatch(cleanMetadataText(text));
  if (!norm) return [];
  const stop = new Set([
    'the',
    'a',
    'an',
    'of',
    'from',
    'in',
    'on',
    'to',
    'and',
    'feat',
    'ft',
    'song',
    'video',
    'official',
    'full',
    'hd',
    '4k',
  ]);
  const tokens = norm.split(' ').filter((t) => t.length > 0);
  const filtered = tokens.filter((t) => !stop.has(t));
  return filtered.length > 0 ? filtered : tokens;
}

function compactAlnum(text: string): string {
  return normalizeForMatch(text).replace(/\s+/g, '');
}

function isUnofficialChannel(channel: string): boolean {
  if (!channel.trim()) return true;
  if (/ - topic$/i.test(channel.trim())) return true;
  return UNOFFICIAL_CHANNEL_PATTERNS.some((rx) => rx.test(channel));
}

export interface ChannelClassification {
  tier: VideoSourceTier | 'unverified';
  bonus: number;
  /** True when the channel is a VEVO or single-artist channel belonging to a DIFFERENT artist. */
  wrongArtistChannel?: boolean;
}

/**
 * Classifies uploader channel authenticity strictly in priority order:
 * 1. Official movie production house or official music label channel
 * 2. Verified artist or singer's official YouTube channel
 * 3. Official music distributor / authorized rights-holder channel (including artist-matched VEVO)
 *
 * Empty, fan-made, lyrics, cover, or unknown random channels NEVER pass as official.
 */
export function classifyChannel(channel: string, queryArtist: string): ChannelClassification {
  const trimmed = channel.trim();
  const normChannel = normalizeForMatch(trimmed);
  if (!normChannel || normChannel.length < 2 || isUnofficialChannel(trimmed)) {
    return { tier: 'unverified', bonus: 0 };
  }

  const wantedArtists = splitArtists(queryArtist).filter((a) => a.length >= 2);
  const compactChannel = compactAlnum(trimmed);

  // 1a. Official movie production house
  if (PRODUCTION_HOUSES.some((p) => containsWholePhrase(normChannel, p))) {
    return { tier: 'official-production-house', bonus: 44 };
  }

  // 1b. Official music label
  if (OFFICIAL_LABELS.some((l) => containsWholePhrase(normChannel, l))) {
    return { tier: 'official-label', bonus: 44 };
  }

  // 2. Artist-specific VEVO channel (e.g., "TheWeekndVEVO", "AdeleVEVO", "HarryStylesVEVO")
  //    MUST belong to one of the song's credited artists — rejects other artists' VEVO channels!
  if (trimmed.toLowerCase().endsWith('vevo') && compactChannel.length > 4) {
    const vevoBase = compactChannel.slice(0, -4);
    const matchesWantedArtist = wantedArtists.some((a) => {
      const compactArtist = a.replace(/\s+/g, '');
      return compactArtist.length >= 2 && (vevoBase === compactArtist || vevoBase.startsWith(compactArtist) || compactArtist.startsWith(vevoBase));
    });
    if (matchesWantedArtist) {
      return { tier: 'official-label', bonus: 42 };
    }
    return { tier: 'unverified', bonus: 0, wrongArtistChannel: true };
  }

  // 3. Verified official artist / singer YouTube channel (exact match or "<Artist> Official" / "<Artist> Music")
  //    NEVER uses loose substring `a.includes(normChannel)` and NEVER matches empty strings!
  const artistChannelMatch = wantedArtists.some((a) => {
    const compactArtist = a.replace(/\s+/g, '');
    if (normChannel === a || compactChannel === compactArtist) return true;
    if (normChannel === `${a} official` || normChannel === `${a} music` || normChannel === `${a} official channel`) {
      return true;
    }
    return false;
  });
  if (artistChannelMatch) {
    return { tier: 'official-artist', bonus: 40 };
  }

  // 4. Authorized official music distributor
  if (OFFICIAL_DISTRIBUTORS.some((d) => containsWholePhrase(normChannel, d))) {
    return { tier: 'official-distributor', bonus: 36 };
  }

  return { tier: 'unverified', bonus: 0 };
}

function hasDisqualifyingTitleTag(candidateTitle: string, queryTitle: string): boolean {
  for (const rx of ALWAYS_REJECT_TITLE_PATTERNS) {
    if (rx.test(candidateTitle) && !rx.test(queryTitle)) return true;
  }
  for (const { pattern, allowedIfQueryMatches } of CONDITIONAL_EDITION_PATTERNS) {
    if (pattern.test(candidateTitle) && !allowedIfQueryMatches.test(queryTitle)) return true;
  }
  return false;
}

/**
 * Checks whether a single-word song title (e.g. "Hello", "Fire", "Fear") appears cleanly as
 * a track title rather than buried inside an unrelated sentence or another song's name.
 */
function passesSingleWordTitleGuard(candidateTitle: string, wantWord: string, contextWords: readonly string[]): boolean {
  const segments = candidateTitle
    .split(/\s*(?:\||—|–| - |:|\/|\(|\[)\s*/)
    .map((s) => normalizeForMatch(s))
    .filter(Boolean);
  const titleNoise = new Set([
    'official',
    'music',
    'video',
    'full',
    'song',
    'hd',
    '4k',
    'uhd',
    'mv',
    'telugu',
    'hindi',
    'tamil',
    'malayalam',
    'kannada',
    'punjabi',
    'bengali',
    'marathi',
    'english',
    'new',
    'latest',
    'hit',
    'superhit',
    'title',
    'track',
    'version',
  ]);
  const contextSet = new Set(contextWords.flatMap((w) => w.split(' ')).filter(Boolean));
  return segments.some((seg) => {
    const tokens = seg.split(' ').filter(Boolean);
    if (!tokens.includes(wantWord)) return false;
    const nonNoise = tokens.filter((t) => !titleNoise.has(t));
    if (nonNoise.length <= 2 && nonNoise[0] === wantWord) return true;
    // Allow "<Movie/Artist> <SongTitle>" when all non-noise words beside wantWord belong to the song's album or artist
    if (nonNoise.length <= 4 && nonNoise.every((t) => t === wantWord || contextSet.has(t))) return true;
    return false;
  });
}

/**
 * Rigorously scores and verifies a candidate music video against the playing song's exact metadata.
 *
 * Accuracy > availability:
 * Returns null unless EVERY mandatory verification gate succeeds:
 * 1. Playable, non-live, widescreen (not Shorts/static square), non-auto-generated audio
 * 2. Zero unofficial/fan/lyric/cover/remix/live/promo/scene disqualifiers
 * 3. No language conflict across Telugu/Hindi/Tamil/Malayalam/Kannada/Punjabi/Bengali/Marathi/English
 * 4. Original audio duration compatibility (no short promos or long jukeboxes/scenes)
 * 5. Exact whole-word song title verification
 * 6. Artist and/or movie/album identity corroboration (never title alone!)
 * 7. Authenticated official channel / rights-holder verification (production house, label, official artist, distributor, or verified OMV counterpart)
 * 8. Composite confidence >= MIN_VERIFICATION_CONFIDENCE (75)
 */
export function scoreVideoCandidate(
  candidate: VideoCandidate,
  query: VideoDiscoveryQuery,
): { score: number; tier: VideoSourceTier } | null {
  if (!candidate.videoId || !candidate.title.trim()) return null;

  // 1. Availability, live, widescreen, Topic & auto-generated audio hard gates
  if (candidate.playable === false) return null;
  if (candidate.isLive === true) return null;
  if (candidate.isWidescreen === false) return null;
  if (/ - topic$/i.test(candidate.channel.trim())) return null;
  if (candidate.musicVideoType && candidate.musicVideoType !== 'MUSIC_VIDEO_TYPE_OMV') return null;
  if (candidate.description && /auto-generated by youtube/i.test(candidate.description)) return null;

  // 2. Reject unofficial/fan/lyrics/cover/remix/live/promo/scene/jukebox titles and unofficial channels
  if (hasDisqualifyingTitleTag(candidate.title, query.title)) return null;
  if (candidate.channel.trim() && isUnofficialChannel(candidate.channel)) return null;

  // 3. Language conflict guard (Telugu, Hindi, Tamil, Malayalam, Kannada, Punjabi, Bengali, Marathi, English)
  const cleanTitle = cleanMetadataText(query.title);
  const expectedLang =
    query.language?.toLowerCase() ??
    detectLanguageTag(`${query.title} ${query.album ?? ''}`);
  const candidateLang = detectLanguageTag(`${candidate.title} ${candidate.channel}`, cleanTitle);
  if (languagesConflict(expectedLang, candidateLang)) {
    return null;
  }

  // 4. Original audio duration check (rejects 30–90s promos/teasers AND long scenes/compilations/jukeboxes)
  if (candidate.durationSec !== null && candidate.durationSec > 0) {
    if (candidate.durationSec < 60) return null;
    if (query.durationSec && query.durationSec > 0) {
      const minAllowed = Math.max(60, query.durationSec * 0.68);
      const maxAllowed = Math.min(query.durationSec * 1.85 + 45, query.durationSec + 240);
      if (candidate.durationSec < minAllowed || candidate.durationSec > maxAllowed) {
        return null;
      }
    }
  }

  // 5. Release year sanity gate (reject videos uploaded years BEFORE the song existed)
  if (query.releaseYear && candidate.publishYear) {
    if (candidate.publishYear < query.releaseYear - 2) {
      return null;
    }
  }

  // 6. Strict whole-word song title match
  const wantCore = normalizeForMatch(cleanTitle);
  const candTitleNorm = normalizeForMatch(candidate.title);
  const wantTokens = significantTokens(query.title);
  if (!wantCore || !candTitleNorm || !wantTokens.length) return null;

  const exactPhrase = containsWholePhrase(candTitleNorm, wantCore);
  const matchedTokens = wantTokens.filter((t) => containsWholePhrase(candTitleNorm, t)).length;
  const tokenCoverage = matchedTokens / wantTokens.length;

  if (wantTokens.length <= 2) {
    if (!exactPhrase && tokenCoverage < 1) return null;
    if (wantTokens.length === 1) {
      const contextWords = [
        ...splitArtists(query.artist),
        ...(query.album ? [normalizeForMatch(cleanMetadataText(query.album))] : []),
      ];
      if (!passesSingleWordTitleGuard(candidate.title, wantTokens[0]!, contextWords)) {
        return null;
      }
    }
  } else if (!exactPhrase && (tokenCoverage < 0.85 || matchedTokens < 2)) {
    return null;
  }

  // 7. Artist & Movie/Album identity verification (checks title, channel, and verified description)
  const wantedArtists = splitArtists(query.artist).filter((a) => a.length >= 2);
  const candTitleChannelNorm = normalizeForMatch(`${candidate.title} ${candidate.channel}`);
  const candFullNorm = candidate.description
    ? normalizeForMatch(`${candidate.title} ${candidate.channel} ${candidate.description.slice(0, 1200)}`)
    : candTitleChannelNorm;

  const artistInHeader = wantedArtists.some((a) => containsWholePhrase(candTitleChannelNorm, a));
  const artistInDescription = !artistInHeader && wantedArtists.some((a) => containsWholePhrase(candFullNorm, a));
  const artistMatched = artistInHeader || artistInDescription;

  const cleanAlbum = query.album ? normalizeForMatch(cleanMetadataText(query.album)) : '';
  const rawAlbumPrimary = query.album ? cleanMetadataText(query.album).split(/\s*(?::|–|—|\s-\s)\s*/)[0] ?? '' : '';
  const albumPrimary = normalizeForMatch(rawAlbumPrimary);
  const albumIsDistinct = cleanAlbum.length >= 3 && cleanAlbum !== wantCore;
  const albumPrimaryDistinct = albumPrimary.length >= 4 && albumPrimary !== wantCore && albumPrimary !== cleanAlbum;

  const albumInHeader =
    (albumIsDistinct && containsWholePhrase(candTitleChannelNorm, cleanAlbum)) ||
    (albumPrimaryDistinct && containsWholePhrase(candTitleChannelNorm, albumPrimary));
  const albumInDescription =
    !albumInHeader &&
    ((albumIsDistinct && containsWholePhrase(candFullNorm, cleanAlbum)) ||
      (albumPrimaryDistinct && containsWholePhrase(candFullNorm, albumPrimary)));
  const albumMatched = albumInHeader || albumInDescription;

  // NEVER match on title alone! Must corroborate artist or distinct movie/album.
  if (!artistMatched && !albumMatched) {
    return null;
  }

  // 8. Official channel / rights-holder authenticity gate (HARD REQUIREMENT!)
  const channelClass = classifyChannel(candidate.channel, query.artist);
  if (channelClass.wrongArtistChannel) {
    return null;
  }

  const verifiedCounterpart = candidate.isCounterpart === true && candidate.musicVideoType === 'MUSIC_VIDEO_TYPE_OMV';
  if (channelClass.tier === 'unverified' && !verifiedCounterpart) {
    // Reject unverified random uploaders even if their title claims "(Official Video)"
    return null;
  }

  // 9. Composite verification score
  let score = 0;
  let tier: VideoSourceTier;

  if (channelClass.tier !== 'unverified') {
    tier = channelClass.tier;
    score += channelClass.bonus;
    if (verifiedCounterpart) score += 14;
  } else {
    tier = 'ytm-counterpart';
    score += 38;
  }

  // Title fidelity
  score += exactPhrase ? 30 : Math.round(tokenCoverage * 24);

  // Artist & movie/album fidelity
  if (artistInHeader) score += 20;
  else if (artistInDescription) score += 14;
  if (albumInHeader) score += 18;
  else if (albumInDescription) score += 12;

  // Official video phrasing confirmation (ONLY as bonus on already-authenticated channels)
  if (OFFICIAL_VIDEO_SIGNALS.some((rx) => rx.test(candidate.title))) {
    score += 10;
  }

  // Original audio duration closeness
  if (query.durationSec && candidate.durationSec) {
    const diff = Math.abs(candidate.durationSec - query.durationSec);
    if (diff <= 20) score += 12;
    else if (diff <= 50) score += 6;
    else if (diff > 100) score -= 8;
  }

  // Release year confirmation
  if (query.releaseYear && candidate.publishYear && Math.abs(candidate.publishYear - query.releaseYear) <= 2) {
    score += 8;
  }

  // Explicit matching language confirmation
  if (expectedLang && candidateLang && expectedLang === candidateLang) {
    score += 6;
  }

  if (score < MIN_VERIFICATION_CONFIDENCE) return null;

  return { score, tier };
}

/** Picks the highest-confidence verified original official music video from candidate results, or null. */
export function selectBestVideoCandidate(
  candidates: readonly VideoCandidate[],
  query: VideoDiscoveryQuery,
): VerifiedMusicVideo | null {
  let best: { candidate: VideoCandidate; score: number; tier: VideoSourceTier } | null = null;

  for (const candidate of candidates) {
    const evaluated = scoreVideoCandidate(candidate, query);
    if (!evaluated) continue;
    if (!best || evaluated.score > best.score) {
      best = { candidate, score: evaluated.score, tier: evaluated.tier };
    }
  }

  if (!best) return null;
  return {
    videoId: best.candidate.videoId,
    url: `https://www.youtube.com/watch?v=${best.candidate.videoId}`,
    title: best.candidate.title,
    channel: best.candidate.channel,
    channelId: best.candidate.channelId ?? null,
    source: best.tier,
    confidence: Math.min(100, best.score),
    durationSec: best.candidate.durationSec,
    verifiedAt: Date.now(),
  };
}

/**
 * Builds targeted official music video search queries using exact song title, artist,
 * movie/album name, original language, release year, and ISRC.
 */
export function buildVideoSearchQueries(query: VideoDiscoveryQuery): string[] {
  const title = cleanMetadataText(query.title);
  const primaryArtist = query.artist.split(/,|&|\bfeat\.?\b|\bft\.?\b/i)[0]?.trim() ?? '';
  const cleanedAlbum = query.album ? cleanMetadataText(query.album) : '';
  const primaryAlbum = cleanedAlbum.split(/\s*(?::|–|—|\s-\s)\s*/)[0]?.trim() || cleanedAlbum;
  const album =
    primaryAlbum && normalizeForMatch(primaryAlbum) !== normalizeForMatch(title)
      ? primaryAlbum
      : '';
  const lang = query.language?.trim() ?? '';
  const year = query.releaseYear ? String(query.releaseYear) : '';

  const queries: string[] = [];
  const pushUnique = (q: string) => {
    const cleaned = q.replace(/\s+/g, ' ').trim();
    if (cleaned && !queries.includes(cleaned)) queries.push(cleaned);
  };

  if (query.isrc?.trim()) {
    pushUnique(`${query.isrc.trim()} official music video`);
  }
  pushUnique([title, primaryArtist, album, lang, year, 'official music video'].filter(Boolean).join(' '));
  pushUnique([title, album || primaryArtist, lang, 'official video song'].filter(Boolean).join(' '));
  return queries;
}

type Raw = Record<string, unknown>;

function parseDurationText(raw: unknown): number | null {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) return raw;
  if (typeof raw !== 'string') return null;
  const parts = raw.trim().split(':').map(Number);
  if (parts.some((n) => !Number.isFinite(n))) return null;
  if (parts.length === 2) return parts[0]! * 60 + parts[1]!;
  if (parts.length === 3) return parts[0]! * 3600 + parts[1]! * 60 + parts[2]!;
  return null;
}

function textOf(node: unknown): string {
  if (typeof node === 'string') return node.trim();
  if (!node || typeof node !== 'object') return '';
  const n = node as { text?: string; runs?: { text?: string }[]; toString?: () => string };
  if (typeof n.text === 'string') return n.text.trim();
  if (Array.isArray(n.runs)) return n.runs.map((r) => r.text ?? '').join('').trim();
  return '';
}

function extractSearchChannel(item: Raw): string {
  if (Array.isArray(item.authors) && item.authors.length > 0) {
    const joined = (item.authors as { name?: string }[]).map((a) => a.name ?? '').filter(Boolean).join(', ');
    if (joined) return joined;
  }
  if (Array.isArray(item.artists) && item.artists.length > 0) {
    const joined = (item.artists as { name?: string }[]).map((a) => a.name ?? '').filter(Boolean).join(', ');
    if (joined) return joined;
  }
  const singleAuthor = item.author as { name?: string } | string | undefined;
  if (typeof singleAuthor === 'string' && singleAuthor.trim()) return singleAuthor.trim();
  if (singleAuthor && typeof singleAuthor === 'object' && typeof singleAuthor.name === 'string' && singleAuthor.name.trim()) {
    return singleAuthor.name.trim();
  }
  // Fallback: inspect YouTube Music flex_columns[1] runs (first run before " • 12M views • 3:45")
  const cols = item.flex_columns as { title?: { runs?: { text?: string }[]; text?: string } }[] | undefined;
  const second = cols?.[1]?.title;
  if (second?.runs?.length) {
    for (const run of second.runs) {
      const value = (run.text ?? '').trim();
      if (!value || value === '•' || value === '·' || /^video$/i.test(value)) continue;
      if (/\b(?:views|plays)\b/i.test(value) || /^\d+:\d{2}/.test(value)) continue;
      return value;
    }
  }
  return '';
}

function extractYear(raw: unknown): number | null {
  if (typeof raw === 'number' && raw >= 1900 && raw <= 2100) return raw;
  if (typeof raw !== 'string') return null;
  const m = raw.match(/\b(19\d{2}|20\d{2})\b/);
  return m ? Number(m[1]) : null;
}

/**
 * Default YouTube Music & InnerTube provider (supported YouTube.js APIs; no HTML scraping, no API keys).
 */
const defaultProvider: VideoDiscoveryProvider = {
  async inspectTrack(trackVideoId: string): Promise<TrackInspection | null> {
    const yt = await getMusicClient();
    const panel = await yt.music.getUpNext(trackVideoId, false);
    const rows = (panel.contents as unknown as Raw[]) ?? [];

    for (const raw of rows) {
      const cuts = (
        raw?.type === 'PlaylistPanelVideoWrapper'
          ? [raw.primary, ...((raw.counterpart as unknown[] | undefined) ?? [])]
          : [raw]
      ).filter((c): c is Raw => !!c && typeof c === 'object' && (c as Raw).type === 'PlaylistPanelVideo');

      const ownCut = cuts.find((c) => c.video_id === trackVideoId);
      if (!ownCut) continue;

      const ownArtists = Array.isArray(ownCut.artists)
        ? (ownCut.artists as { name?: string }[]).map((a) => a.name ?? '').filter(Boolean).join(', ')
        : '';
      const ownAlbum = (ownCut.album as { name?: string } | undefined)?.name ?? null;
      const ownDuration = (ownCut.duration as { seconds?: number } | undefined)?.seconds ?? null;

      let counterpart: VideoCandidate | null = null;
      for (const cut of cuts) {
        if (cut.video_id === trackVideoId || typeof cut.video_id !== 'string') continue;
        const mvType = (
          (cut.endpoint as Raw | undefined)?.payload as
            | { watchEndpointMusicSupportedConfigs?: { watchEndpointMusicConfig?: { musicVideoType?: string } } }
            | undefined
        )?.watchEndpointMusicSupportedConfigs?.watchEndpointMusicConfig?.musicVideoType;
        // STRICT: only accept explicit MUSIC_VIDEO_TYPE_OMV counterparts (reject UGC, ATV, or untyped cuts)
        if (mvType !== 'MUSIC_VIDEO_TYPE_OMV') continue;

        const artists = Array.isArray(cut.artists)
          ? (cut.artists as { name?: string }[]).map((a) => a.name ?? '').filter(Boolean).join(', ')
          : '';
        const duration = (cut.duration as { seconds?: number } | undefined)?.seconds ?? null;
        counterpart = {
          videoId: cut.video_id,
          title: textOf(cut.title) || String(cut.title ?? ''),
          channel: artists,
          durationSec: typeof duration === 'number' && duration > 0 ? duration : null,
          isCounterpart: true,
          musicVideoType: mvType,
        };
        break;
      }

      return {
        canonical: {
          title: textOf(ownCut.title) || null,
          artist: ownArtists || null,
          album: ownAlbum,
          durationSec: typeof ownDuration === 'number' && ownDuration > 0 ? ownDuration : null,
        },
        counterpart,
      };
    }
    return null;
  },

  async searchVideos(searchQuery: string): Promise<VideoCandidate[]> {
    const yt = await getMusicClient();
    const result = await yt.music.search(searchQuery, { type: 'video' });
    const shelf = result.videos ?? result.contents?.find((c) => c.type === 'MusicShelf');
    const items = ((shelf as { contents?: readonly unknown[] } | undefined)?.contents ?? []) as Raw[];

    const candidates: VideoCandidate[] = [];
    for (const item of items) {
      const id = typeof item.id === 'string' ? item.id : null;
      const title = textOf(item.title);
      if (!id || !title) continue;

      const channel = extractSearchChannel(item);
      const durObj = item.duration as { seconds?: number; text?: string } | undefined;
      const durationSec = durObj?.seconds ?? parseDurationText(durObj?.text);

      candidates.push({
        videoId: id,
        title,
        channel,
        durationSec,
      });
    }
    return candidates;
  },

  async inspectVideo(videoId: string): Promise<VerifiedVideoDetails | null> {
    const yt = await getInnertube();
    // Ask VISIONOS /player first (fast, no PoToken wait, returns direct video dimensions + microformat + playability).
    try {
      const response = await yt.actions.execute('/player', {
        videoId,
        contentCheckOk: true,
        racyCheckOk: true,
        client: 'VISIONOS',
      });
      const data = response.data as Raw | undefined;
      const details = data?.videoDetails as Raw | undefined;
      if (details && typeof details.title === 'string') {
        const playStatus = (data?.playabilityStatus as { status?: string } | undefined)?.status;
        const playable = playStatus === 'OK' && !details.isPrivate;
        const adaptive = ((data?.streamingData as { adaptiveFormats?: Raw[] } | undefined)?.adaptiveFormats ?? []).filter(
          (f) => typeof f.width === 'number' && typeof f.height === 'number' && String(f.mimeType ?? '').startsWith('video/'),
        );
        const largest = adaptive.sort((a, b) => Number(b.width) * Number(b.height) - Number(a.width) * Number(a.height))[0];
        let isWidescreen: boolean | null = null;
        if (largest) {
          isWidescreen = Number(largest.width) / Number(largest.height) >= 1.2;
        } else {
          const thumbs = ((details.thumbnail as { thumbnails?: { width: number; height: number }[] } | undefined)?.thumbnails ?? []);
          const bestThumb = [...thumbs].sort((a, b) => b.width - a.width)[0];
          if (bestThumb?.width && bestThumb?.height) {
            isWidescreen = bestThumb.width / bestThumb.height > 1.1;
          }
        }
        const micro = (data?.microformat as { playerMicroformatRenderer?: { publishDate?: string; uploadDate?: string } } | undefined)
          ?.playerMicroformatRenderer;
        const durationSec = Number(details.lengthSeconds);
        return {
          videoId,
          title: String(details.title ?? ''),
          channel: String(details.author ?? ''),
          channelId: typeof details.channelId === 'string' ? details.channelId : null,
          durationSec: Number.isFinite(durationSec) && durationSec > 0 ? durationSec : null,
          description: typeof details.shortDescription === 'string' ? details.shortDescription : null,
          publishYear: extractYear(micro?.publishDate ?? micro?.uploadDate),
          isLive: Boolean(details.isLive || details.isLiveContent),
          playable,
          isWidescreen,
        };
      }
    } catch {
      // Fall through to getBasicInfo
    }

    const info = await yt.getBasicInfo(videoId).catch(() => null);
    if (!info) return null;
    const basic = info.basic_info;
    const playStatus = (info.playability_status as { status?: string } | undefined)?.status;
    const playable = playStatus === 'OK' && !basic.is_private;
    const formats = (info.streaming_data?.adaptive_formats ?? []).filter((f) => f.has_video && f.width && f.height);
    const largestVideo = formats.sort((a, b) => (b.width ?? 0) * (b.height ?? 0) - (a.width ?? 0) * (a.height ?? 0))[0];
    let isWidescreen: boolean | null = null;
    if (largestVideo?.width && largestVideo?.height) {
      isWidescreen = largestVideo.width / largestVideo.height >= 1.2;
    } else {
      const thumbs = basic.thumbnail ?? [];
      const bestThumb = [...thumbs].sort((a, b) => b.width - a.width)[0];
      if (bestThumb?.width && bestThumb?.height) {
        isWidescreen = bestThumb.width / bestThumb.height > 1.1;
      }
    }

    const microformat = (info as unknown as { microformat?: { publish_date?: string; upload_date?: string } }).microformat;
    const publishYear = extractYear(microformat?.publish_date ?? microformat?.upload_date);

    return {
      videoId,
      title: basic.title ?? '',
      channel: basic.author ?? '',
      channelId: basic.channel_id ?? null,
      durationSec: typeof basic.duration === 'number' && basic.duration > 0 ? basic.duration : null,
      description: basic.short_description ?? null,
      publishYear,
      isLive: Boolean(basic.is_live || basic.is_live_content),
      playable,
      isWidescreen,
    };
  },
};

interface CachedDiscoveryEntry {
  trackVideoId: string;
  video: VerifiedMusicVideo | null;
  at: number;
}

export function discoveryCacheKey(
  query: Pick<VideoDiscoveryQuery, 'trackVideoId' | 'title' | 'artist' | 'album' | 'language'>,
): string {
  return [
    query.trackVideoId.trim(),
    normalizeForMatch(cleanMetadataText(query.title)),
    normalizeForMatch(query.artist),
    normalizeForMatch(query.album ?? ''),
    normalizeForMatch(query.language ?? ''),
  ].join('|');
}

/**
 * Fast pre-filter before calling `inspectVideo` on top search hits: drops obvious
 * disqualifiers (lyrics/covers/remixes/wrong language/wrong title) to minimize API calls.
 */
function passesPreInspectionFilter(candidate: VideoCandidate, query: VideoDiscoveryQuery): boolean {
  if (!candidate.videoId || !candidate.title.trim()) return false;
  if (hasDisqualifyingTitleTag(candidate.title, query.title)) return false;
  if (candidate.channel.trim() && isUnofficialChannel(candidate.channel)) return false;

  const cleanTitle = cleanMetadataText(query.title);
  const expectedLang =
    query.language?.toLowerCase() ??
    detectLanguageTag(`${query.title} ${query.album ?? ''}`);
  const candidateLang = detectLanguageTag(`${candidate.title} ${candidate.channel}`, cleanTitle);
  if (languagesConflict(expectedLang, candidateLang)) return false;

  if (candidate.durationSec !== null && candidate.durationSec > 0) {
    if (candidate.durationSec < 60) return false;
    if (query.durationSec && query.durationSec > 0) {
      const minAllowed = Math.max(60, query.durationSec * 0.68);
      const maxAllowed = Math.min(query.durationSec * 1.85 + 45, query.durationSec + 240);
      if (candidate.durationSec < minAllowed || candidate.durationSec > maxAllowed) return false;
    }
  }

  const wantCore = normalizeForMatch(cleanTitle);
  const candTitleNorm = normalizeForMatch(candidate.title);
  const wantTokens = significantTokens(query.title);
  if (!wantCore || !candTitleNorm || !wantTokens.length) return false;

  const exactPhrase = containsWholePhrase(candTitleNorm, wantCore);
  const matchedTokens = wantTokens.filter((t) => containsWholePhrase(candTitleNorm, t)).length;
  const tokenCoverage = matchedTokens / wantTokens.length;
  if (wantTokens.length <= 2) return exactPhrase || tokenCoverage === 1;
  return exactPhrase || (tokenCoverage >= 0.85 && matchedTokens >= 2);
}

function mergeInspectedCandidate(candidate: VideoCandidate, details: VerifiedVideoDetails): VideoCandidate {
  return {
    ...candidate,
    title: details.title || candidate.title,
    channel: details.channel || candidate.channel,
    channelId: details.channelId ?? candidate.channelId ?? null,
    durationSec: details.durationSec ?? candidate.durationSec,
    description: details.description ?? candidate.description ?? null,
    publishYear: details.publishYear ?? candidate.publishYear ?? null,
    isLive: details.isLive ?? candidate.isLive,
    playable: details.playable ?? candidate.playable,
    isWidescreen: details.isWidescreen ?? candidate.isWidescreen,
  };
}

/**
 * Strict official music video discovery & verification service:
 * - Enriches playing song metadata from YouTube Music's catalogue entry
 * - Verifies official channel authenticity, exact title, artist, album/movie, original audio duration, language, and playability
 * - Rejects random/related/fan/cover/remix/lyric/promo videos — returning null instead of playing a wrong video
 * - Persists verified mappings in v2 cache with deduplication, legacy purge, and dead-video revalidation
 */
export class MusicVideoDiscoveryService {
  private readonly provider: VideoDiscoveryProvider;
  private readonly memory = new Map<string, CachedDiscoveryEntry>();
  private readonly inflight = new Map<string, Promise<VerifiedMusicVideo | null>>();
  private purgedLegacy = false;

  constructor(provider: VideoDiscoveryProvider = defaultProvider) {
    this.provider = provider;
  }

  private purgeLegacyCaches() {
    if (this.purgedLegacy || typeof localStorage === 'undefined') return;
    this.purgedLegacy = true;
    for (const legacyKey of LEGACY_CACHE_KEYS) {
      try {
        localStorage.removeItem(legacyKey);
      } catch {
        // Ignore
      }
    }
  }

  private readStore(): Record<string, CachedDiscoveryEntry> {
    this.purgeLegacyCaches();
    if (typeof localStorage === 'undefined') return {};
    try {
      const parsed = JSON.parse(localStorage.getItem(CACHE_KEY) ?? '{}');
      return parsed && typeof parsed === 'object' ? (parsed as Record<string, CachedDiscoveryEntry>) : {};
    } catch {
      return {};
    }
  }

  private writeStore(store: Record<string, CachedDiscoveryEntry>) {
    if (typeof localStorage === 'undefined') return;
    try {
      const keys = Object.keys(store);
      if (keys.length > CACHE_LIMIT) {
        keys
          .sort((a, b) => (store[a]?.at ?? 0) - (store[b]?.at ?? 0))
          .slice(0, keys.length - CACHE_LIMIT)
          .forEach((k) => delete store[k]);
      }
      localStorage.setItem(CACHE_KEY, JSON.stringify(store));
    } catch {
      // Storage blocked or full; memory cache still works
    }
  }

  private getCached(key: string): CachedDiscoveryEntry | null {
    const entry = this.memory.get(key) ?? this.readStore()[key] ?? null;
    if (!entry) return null;
    const ttl = entry.video ? HIT_TTL_MS : MISS_TTL_MS;
    if (Date.now() - entry.at > ttl) {
      this.memory.delete(key);
      return null;
    }
    this.memory.set(key, entry);
    return entry;
  }

  private setCached(key: string, trackVideoId: string, video: VerifiedMusicVideo | null) {
    const entry: CachedDiscoveryEntry = { trackVideoId, video, at: Date.now() };
    const store = this.readStore();

    // Prevent duplicate/conflicting mappings: if a different track previously held this exact videoId
    // under a different song title, drop the stale conflicting entry.
    if (video) {
      const myTitle = key.split('|')[1] ?? '';
      for (const [k, existing] of this.memory.entries()) {
        if (k !== key && existing.video?.videoId === video.videoId && (k.split('|')[1] ?? '') !== myTitle) {
          this.memory.delete(k);
        }
      }
      for (const [k, existing] of Object.entries(store)) {
        if (k !== key && existing.video?.videoId === video.videoId && (k.split('|')[1] ?? '') !== myTitle) {
          delete store[k];
        }
      }
    }

    this.memory.set(key, entry);
    store[key] = entry;
    this.writeStore(store);
  }

  /** Invalidates any cached reference for a specific playing track (used for manual Retry discovery). */
  invalidateTrack(trackVideoId: string): void {
    for (const [k, entry] of this.memory.entries()) {
      if (entry.trackVideoId === trackVideoId || k.startsWith(`${trackVideoId}|`)) {
        this.memory.delete(k);
      }
    }
    const store = this.readStore();
    let dirty = false;
    for (const [k, entry] of Object.entries(store)) {
      if (entry.trackVideoId === trackVideoId || k.startsWith(`${trackVideoId}|`)) {
        delete store[k];
        dirty = true;
      }
    }
    if (dirty) this.writeStore(store);
  }

  /** Invalidates any cached reference pointing to a deleted or unplayable videoId. */
  invalidateByVideoId(videoId: string): void {
    for (const [k, entry] of this.memory.entries()) {
      if (entry.video?.videoId === videoId) this.memory.delete(k);
    }
    const store = this.readStore();
    let dirty = false;
    for (const [k, entry] of Object.entries(store)) {
      if (entry.video?.videoId === videoId) {
        delete store[k];
        dirty = true;
      }
    }
    if (dirty) this.writeStore(store);
  }

  clearCache(): void {
    this.memory.clear();
    this.inflight.clear();
    this.purgedLegacy = false;
    if (typeof localStorage !== 'undefined') {
      try {
        localStorage.removeItem(CACHE_KEY);
        for (const legacyKey of LEGACY_CACHE_KEYS) localStorage.removeItem(legacyKey);
      } catch {
        // Ignore
      }
    }
  }

  /**
   * Automatically discovers and strictly verifies the exact official music video for `query`.
   * Returns null whenever no verified official video passes all gates (never substitutes a random video).
   */
  async discover(
    query: VideoDiscoveryQuery,
    options: { forceRefresh?: boolean } = {},
  ): Promise<VerifiedMusicVideo | null> {
    if (query.directVideo?.videoId) {
      return {
        videoId: query.directVideo.videoId,
        url: `https://www.youtube.com/watch?v=${query.directVideo.videoId}`,
        title: query.title,
        channel: query.artist,
        source: 'embedded',
        confidence: 100,
        durationSec: query.durationSec ?? null,
        verifiedAt: Date.now(),
      };
    }

    if (!query.trackVideoId.trim() || !query.title.trim()) return null;

    if (options.forceRefresh) {
      this.invalidateTrack(query.trackVideoId);
    }

    const key = discoveryCacheKey(query);
    if (!options.forceRefresh) {
      const cached = this.getCached(key);
      if (cached) return cached.video;
    }

    const existing = this.inflight.get(key);
    if (existing) return existing;

    const work = this.runDiscovery(query)
      .then(({ result, transientFailure }) => {
        if (!transientFailure || result !== null) {
          this.setCached(key, query.trackVideoId, result);
        }
        return result;
      })
      .finally(() => {
        this.inflight.delete(key);
      });

    this.inflight.set(key, work);
    return work;
  }

  private async enrichCandidate(candidate: VideoCandidate): Promise<VideoCandidate> {
    if (!this.provider.inspectVideo) return candidate;
    try {
      const details = await this.provider.inspectVideo(candidate.videoId);
      if (!details) return candidate;
      return mergeInspectedCandidate(candidate, details);
    } catch {
      return candidate;
    }
  }

  private async runDiscovery(
    initialQuery: VideoDiscoveryQuery,
  ): Promise<{ result: VerifiedMusicVideo | null; transientFailure: boolean }> {
    let transientFailure = false;
    let query: VideoDiscoveryQuery = { ...initialQuery };
    let counterpart: VideoCandidate | null = null;

    // Step 1: Inspect the playing track's canonical watch-queue row (fills missing movie/album & full artists)
    // and check for YouTube Music's strictly typed MUSIC_VIDEO_TYPE_OMV counterpart.
    try {
      if (this.provider.inspectTrack) {
        const inspected = await this.provider.inspectTrack(query.trackVideoId);
        if (inspected?.canonical) {
          const mergedArtists = [query.artist, inspected.canonical.artist]
            .filter((v): v is string => !!v && v.trim().length > 0)
            .join(', ');
          query = {
            ...query,
            title: query.title || inspected.canonical.title || '',
            artist: mergedArtists || query.artist,
            album: query.album || inspected.canonical.album || null,
            durationSec: query.durationSec || inspected.canonical.durationSec || null,
            releaseYear: query.releaseYear ?? inspected.canonical.releaseYear ?? null,
          };
        }
        counterpart = inspected?.counterpart ?? null;
      } else if (this.provider.findCounterpart) {
        counterpart = await this.provider.findCounterpart(query.trackVideoId);
      }
    } catch {
      transientFailure = true;
    }

    if (counterpart && counterpart.musicVideoType === 'MUSIC_VIDEO_TYPE_OMV') {
      const enrichedCounterpart = await this.enrichCandidate(counterpart);
      const verified = selectBestVideoCandidate([enrichedCounterpart], query);
      if (verified) return { result: verified, transientFailure: false };
    }

    // Step 2: Run targeted official music-video queries (never broad loose title-only searches)
    const searchQueries = buildVideoSearchQueries(query);
    const collected: VideoCandidate[] = [];
    const seenIds = new Set<string>();

    for (const q of searchQueries) {
      try {
        const hits = await this.provider.searchVideos(q);
        for (const h of hits) {
          if (!h.videoId || seenIds.has(h.videoId)) continue;
          seenIds.add(h.videoId);
          if (passesPreInspectionFilter(h, query)) {
            collected.push(h);
          }
        }
        if (collected.length >= 6) break;
      } catch {
        transientFailure = true;
      }
    }

    if (!collected.length) {
      return { result: null, transientFailure };
    }

    // Step 3: Deeply verify top surviving candidates via canonical YouTube metadata (real channel, playability, Shorts/live check)
    const toVerify = collected.slice(0, 5);
    const verifiedCandidates = this.provider.inspectVideo
      ? await Promise.all(toVerify.map((c) => this.enrichCandidate(c)))
      : toVerify;

    const best = selectBestVideoCandidate(verifiedCandidates, query);
    return { result: best, transientFailure: best ? false : transientFailure };
  }
}

export const musicVideoDiscoveryService = new MusicVideoDiscoveryService();
