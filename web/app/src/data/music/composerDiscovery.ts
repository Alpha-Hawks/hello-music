import type { FeaturedComposer } from '@/data/composers';
import { searchSongs } from './api';
import { isExcludedChristianTrack } from './suggestionFilter';
import type { Track } from './types';

export type ComposerCreditRole = 'original-composition' | 'background-score' | 'arrangement' | 'unverified';

export interface ComposerTrackEntry {
  track: Track;
  composerName: string;
  singers: string;
  albumOrMovie: string;
  language: string;
  releaseYear: string | null;
  creditRole: Exclude<ComposerCreditRole, 'unverified'>;
}

export interface ComposerDiscoveryResult {
  composer: FeaturedComposer;
  originalCompositions: ComposerTrackEntry[];
  backgroundScores: ComposerTrackEntry[];
}

const BGM_PATTERNS = [
  /\bbgm\b/i,
  /\bbackground\s*score\b/i,
  /\boriginal\s*(motion\s*picture\s*)?score\b/i,
  /\bost\b/i,
  /\btheme\s*(music|song)?\b/i,
  /\binstrumental\b/i,
  /\btitle\s*track\s*\(score\)/i,
  /\bsuite\b/i,
];

const ARRANGEMENT_PATTERNS = [
  /\bremix\b/i,
  /\blo-?fi\b/i,
  /\bslowed\b/i,
  /\breverb\b/i,
  /\bmashup\b/i,
  /\bcover\b/i,
  /\bkaraoke\b/i,
  /\btribute\b/i,
  /\b8d\s*audio\b/i,
  /\bdj\s*mix\b/i,
  /\bunplugged\s*cover\b/i,
];

const LANGUAGE_HINTS: readonly [RegExp, string][] = [
  [/\btamil\b/i, 'Tamil'],
  [/\btelugu\b/i, 'Telugu'],
  [/\bhindi\b/i, 'Hindi'],
  [/\bmalayalam\b/i, 'Malayalam'],
  [/\bkannada\b/i, 'Kannada'],
  [/\bpunjabi\b/i, 'Punjabi'],
  [/\bbengali\b/i, 'Bengali'],
  [/\benglish\b/i, 'English'],
];

function normalizeName(value: string): string {
  return value
    .toLowerCase()
    .replace(/[.\-_]/g, ' ')
    .replace(/[^a-z0-9\s]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function matchesComposerAlias(artistName: string, composer: FeaturedComposer): boolean {
  const norm = normalizeName(artistName);
  if (!norm) return false;
  return composer.aliases.some((alias) => {
    const target = normalizeName(alias);
    if (!target) return false;
    return norm === target || norm.includes(target) || (target.length >= 6 && target.includes(norm) && norm.length >= 6);
  });
}

/**
 * Verifies whether [track] is genuinely credited to [composer] and distinguishes
 * original song compositions from background scores (BGM/OST) and arrangements/remixes.
 * Returns `'unverified'` whenever the composer is not explicitly credited.
 */
export function classifyComposerCredit(track: Track, composer: FeaturedComposer): ComposerCreditRole {
  if (!track.videoId || !track.title) return 'unverified';
  if (isExcludedChristianTrack(track)) return 'unverified';

  const creditedArtists = track.artists.map((a) => a.name).filter(Boolean);
  const hasVerifiedComposerCredit = creditedArtists.some((name) => matchesComposerAlias(name, composer));
  if (!hasVerifiedComposerCredit) return 'unverified';

  const combinedTitle = `${track.title} ${track.album?.name ?? ''}`;
  if (ARRANGEMENT_PATTERNS.some((re) => re.test(combinedTitle))) {
    return 'arrangement';
  }
  if (BGM_PATTERNS.some((re) => re.test(combinedTitle))) {
    return 'background-score';
  }
  return 'original-composition';
}

function detectTrackLanguage(track: Track, composer: FeaturedComposer): string {
  const haystack = `${track.title} ${track.album?.name ?? ''}`;
  for (const [pattern, label] of LANGUAGE_HINTS) {
    if (pattern.test(haystack)) return label;
  }
  return composer.primaryLanguage;
}

function extractReleaseYear(track: Track): string | null {
  const haystack = `${track.album?.name ?? ''} ${track.title}`;
  const match = haystack.match(/\b(19[6-9]\d|20[0-3]\d)\b/);
  return match ? match[1]! : null;
}

function extractSingers(track: Track, composer: FeaturedComposer): string {
  const allNames = track.artists.map((a) => a.name).filter(Boolean);
  const nonComposer = allNames.filter((name) => !matchesComposerAlias(name, composer));
  if (nonComposer.length > 0) return nonComposer.join(', ');
  return allNames.join(', ') || composer.name;
}

/**
 * Fetches verified songs officially composed by [composer], keeping original compositions
 * cleanly separated from background scores and excluding unverified or remix/cover uploads.
 */
export async function fetchComposerDiscovery(composer: FeaturedComposer): Promise<ComposerDiscoveryResult> {
  const batches = await Promise.all(composer.discoveryQueries.map((q) => searchSongs(q).catch(() => [] as Track[])));
  const seen = new Set<string>();
  const originalCompositions: ComposerTrackEntry[] = [];
  const backgroundScores: ComposerTrackEntry[] = [];

  for (const list of batches) {
    for (const track of list) {
      if (!track.videoId || seen.has(track.videoId)) continue;
      const role = classifyComposerCredit(track, composer);
      if (role === 'unverified' || role === 'arrangement') continue;
      seen.add(track.videoId);

      const entry: ComposerTrackEntry = {
        track,
        composerName: composer.name,
        singers: extractSingers(track, composer),
        albumOrMovie: track.album?.name?.trim() || 'Single',
        language: detectTrackLanguage(track, composer),
        releaseYear: extractReleaseYear(track),
        creditRole: role,
      };

      if (role === 'background-score') {
        if (backgroundScores.length < 15) backgroundScores.push(entry);
      } else {
        if (originalCompositions.length < 15) originalCompositions.push(entry);
      }
    }
  }

  return {
    composer,
    originalCompositions,
    backgroundScores,
  };
}
