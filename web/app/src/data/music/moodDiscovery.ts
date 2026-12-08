import { getLanguageOption, type LanguageId } from '@/state/language';
import { searchSongs } from './api';
import { interleaveUniqueTracks } from './languageDiscovery';
import { filterSuggestedTracks } from './suggestionFilter';
import type { Track } from './types';

export type MoodId =
  | 'romance'
  | 'party'
  | 'chill'
  | 'sad'
  | 'workout'
  | 'drive'
  | 'retro'
  | 'focus';

export interface MoodAlbum {
  id: MoodId;
  title: string;
  subtitle: string;
  /** Query suffix combined with each selected language label (e.g. "Telugu romantic love hit songs"). */
  querySuffix: string;
  /** Rich multi-stop editorial album gradient (instant fallback while cover loads). */
  gradient: string;
  /** High-resolution 4K editorial cover artwork in `public/moods/`. */
  imageUrl: string;
  /** Accent highlight for subtle glow & active ring. */
  accentRgb: string;
}

export const MOOD_ALBUMS: readonly MoodAlbum[] = [
  {
    id: 'romance',
    title: 'Romance',
    subtitle: 'Love & Heartfelt',
    querySuffix: 'romantic love hit songs',
    gradient: 'linear-gradient(145deg, #c92a54 0%, #7d193d 52%, #2c0b1c 100%)',
    imageUrl: '/moods/romance.jpg',
    accentRgb: '244 82 126',
  },
  {
    id: 'party',
    title: 'Party & Mass',
    subtitle: 'High-Energy Beats',
    querySuffix: 'party mass dance hit songs',
    gradient: 'linear-gradient(145deg, #ea580c 0%, #9a1c42 54%, #260b1d 100%)',
    imageUrl: '/moods/party.jpg',
    accentRgb: '251 146 60',
  },
  {
    id: 'chill',
    title: 'Chill & Melody',
    subtitle: 'Soft & Soothing',
    querySuffix: 'melody chill soothing hit songs',
    gradient: 'linear-gradient(145deg, #0d9488 0%, #155e75 55%, #0c2330 100%)',
    imageUrl: '/moods/chill.jpg',
    accentRgb: '45 212 191',
  },
  {
    id: 'sad',
    title: 'Sad & Soulful',
    subtitle: 'Emotional & Deep',
    querySuffix: 'sad emotional heartbreak songs',
    gradient: 'linear-gradient(145deg, #3b5bdb 0%, #242f6e 54%, #10142b 100%)',
    imageUrl: '/moods/sad.jpg',
    accentRgb: '116 143 252',
  },
  {
    id: 'workout',
    title: 'Workout',
    subtitle: 'Gym & Pump',
    querySuffix: 'workout gym motivation energetic songs',
    gradient: 'linear-gradient(145deg, #d97706 0%, #92400e 52%, #271206 100%)',
    imageUrl: '/moods/workout.jpg',
    accentRgb: '251 191 36',
  },
  {
    id: 'drive',
    title: 'Night Drive',
    subtitle: 'Late-Night Cruise',
    querySuffix: 'night drive vibe road trip songs',
    gradient: 'linear-gradient(145deg, #7c3aed 0%, #3b1d78 55%, #150c2b 100%)',
    imageUrl: '/moods/drive.jpg',
    accentRgb: '167 139 250',
  },
  {
    id: 'retro',
    title: 'Evergreen Retro',
    subtitle: 'Timeless Classics',
    querySuffix: 'evergreen retro classic melody songs',
    gradient: 'linear-gradient(145deg, #b45309 0%, #6b3410 54%, #1f1108 100%)',
    imageUrl: '/moods/retro.jpg',
    accentRgb: '245 158 11',
  },
  {
    id: 'focus',
    title: 'Acoustic & Calm',
    subtitle: 'Unplugged & Pure',
    querySuffix: 'acoustic unplugged soft songs',
    gradient: 'linear-gradient(145deg, #059669 0%, #115e59 54%, #09211d 100%)',
    imageUrl: '/moods/focus.jpg',
    accentRgb: '52 211 153',
  },
];

export function getMoodAlbum(id: MoodId | null | undefined): MoodAlbum | null {
  if (!id) return null;
  return MOOD_ALBUMS.find((m) => m.id === id) ?? null;
}

/**
 * Fetches live individual songs for the selected language(s) and mood album,
 * deduplicated and interleaved up to 15 songs for a clean 5 | 5 | 5 picker.
 */
export async function fetchLanguageMoodSongs(
  selected: readonly LanguageId[],
  mood: MoodAlbum,
): Promise<Track[]> {
  const langs = selected.filter((id) => id !== 'all');
  if (!langs.length) return [];

  const lists = await Promise.all(
    langs.map(async (langId) => {
      const opt = getLanguageOption(langId);
      const label = opt?.label ?? langId;
      const hits = await searchSongs(`${label} ${mood.querySuffix}`).catch(() => [] as Track[]);
      return filterSuggestedTracks(hits);
    }),
  );

  return interleaveUniqueTracks(lists, new Set<string>(), 15);
}
