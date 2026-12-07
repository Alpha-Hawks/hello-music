import { toTrack } from '@/components/music/play';
import { getLanguageOption, type LanguageId } from '@/state/language';
import { searchSongs } from './api';
import { filterSuggestedTracks, isExcludedChristianCategory, isExcludedChristianItem, isExcludedChristianTrack } from './suggestionFilter';
import type { Shelf, Track } from './types';

export interface HomeSongSections {
  madeForYou: Track[];
  trending: Track[];
  popular: Track[];
  discover: Track[];
}

const SECTION_LIMIT = 14;

/**
 * Extracts ONLY individual playable songs from YouTube Music Home shelves,
 * filtering out album collections, playlists, artists, and podcasts.
 */
export function extractIndividualSongsFromShelves(shelves: readonly Shelf[]): Track[] {
  const seen = new Set<string>();
  const tracks: Track[] = [];
  for (const shelf of shelves) {
    if (isExcludedChristianCategory(shelf.title) || isExcludedChristianCategory(shelf.strapline)) continue;
    for (const item of shelf.items) {
      if (item.kind !== 'song' || !item.id || !item.title) continue;
      if (isExcludedChristianItem(item)) continue;
      if (seen.has(item.id)) continue;
      seen.add(item.id);
      tracks.push(toTrack(item));
    }
  }
  return tracks;
}

/**
 * Interleaves tracks evenly across multiple language lists while deduplicating
 * against `seen` so the same song never repeats across Home sections.
 */
export function interleaveUniqueTracks(
  lists: readonly (readonly Track[])[],
  seen: Set<string>,
  limit = SECTION_LIMIT,
): Track[] {
  const out: Track[] = [];
  const maxLen = lists.reduce((m, l) => Math.max(m, l.length), 0);
  for (let i = 0; i < maxLen && out.length < limit; i++) {
    for (const list of lists) {
      if (out.length >= limit) break;
      const track = list[i];
      if (!track?.videoId || !track.title) continue;
      if (isExcludedChristianTrack(track)) continue;
      if (seen.has(track.videoId)) continue;
      seen.add(track.videoId);
      out.push(track);
    }
  }
  return out;
}

/**
 * Organizes a list of mixed individual Home songs (All Languages mode) into
 * clean non-overlapping song sections, omitting empty sections.
 */
export function partitionMixedHomeSongs(homeSongs: readonly Track[], supplement?: HomeSongSections | null): HomeSongSections {
  const seen = new Set<string>();
  const takeFrom = (primary: readonly Track[], fallback: readonly Track[] = [], limit = SECTION_LIMIT): Track[] => {
    const out: Track[] = [];
    for (const t of [...primary, ...fallback]) {
      if (out.length >= limit) break;
      if (!t.videoId || !t.title || isExcludedChristianTrack(t) || seen.has(t.videoId)) continue;
      seen.add(t.videoId);
      out.push(t);
    }
    return out;
  };

  const madeForYou = takeFrom(homeSongs.slice(0, SECTION_LIMIT), supplement?.madeForYou, SECTION_LIMIT);
  const trending = takeFrom(homeSongs.slice(SECTION_LIMIT, SECTION_LIMIT * 2), supplement?.trending, SECTION_LIMIT);
  const popular = takeFrom(homeSongs.slice(SECTION_LIMIT * 2, SECTION_LIMIT * 3), supplement?.popular, SECTION_LIMIT);
  const discover = takeFrom(homeSongs.slice(SECTION_LIMIT * 3), supplement?.discover, 24);

  return { madeForYou, trending, popular, discover };
}

/**
 * Merges local playback history and signed-in YouTube Music listening history,
 * newest first, deduplicated by `videoId`.
 */
export function mergeRecentlyPlayed(
  localHistory: readonly Track[],
  ytHistory: readonly Track[],
  limit = 20,
): Track[] {
  const seen = new Set<string>();
  const merged: Track[] = [];
  for (const t of [...localHistory, ...ytHistory]) {
    if (merged.length >= limit) break;
    if (!t.videoId || !t.title || seen.has(t.videoId)) continue;
    seen.add(t.videoId);
    merged.push(t);
  }
  return merged;
}

/**
 * Fetches live individual songs from YouTube Music for the selected language(s).
 * Never returns album collections, never uses hardcoded demo tracks.
 */
export async function fetchLanguageDiscovery(selected: readonly LanguageId[]): Promise<HomeSongSections> {
  const activeIds = selected.filter((id) => id !== 'all');
  const targets = activeIds.length > 0 ? activeIds : (['all'] as const);
  const options = targets.map(getLanguageOption);

  const safeSearch = (q: string) => searchSongs(q).then(filterSuggestedTracks).catch(() => [] as Track[]);

  const [madeLists, trendingLists, popularLists, discoverLists] = await Promise.all([
    Promise.all(options.map((o) => safeSearch(o.queries.madeForYou))),
    Promise.all(options.map((o) => safeSearch(o.queries.trending))),
    Promise.all(options.map((o) => safeSearch(o.queries.popular))),
    Promise.all(options.map((o) => safeSearch(o.queries.discover))),
  ]);

  const seen = new Set<string>();
  const madeForYou = interleaveUniqueTracks(madeLists, seen, SECTION_LIMIT);
  const trending = interleaveUniqueTracks(trendingLists, seen, SECTION_LIMIT);
  const popular = interleaveUniqueTracks(popularLists, seen, SECTION_LIMIT);
  const discover = interleaveUniqueTracks(discoverLists, seen, 18);

  return { madeForYou, trending, popular, discover };
}

export function totalSongsInSections(sections: HomeSongSections | null | undefined): number {
  if (!sections) return 0;
  return sections.madeForYou.length + sections.trending.length + sections.popular.length + sections.discover.length;
}
