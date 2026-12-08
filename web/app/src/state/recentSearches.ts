import { create } from 'zustand';
import type { Track } from '@/data/music/types';

const STORAGE_KEY = 'hellomusic:recent-searches:v1';
const MAX_RECENT_SONGS = 12;

function loadRecentSongs(): Track[] {
  if (typeof localStorage === 'undefined') return [];
  try {
    const parsed = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '[]');
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((t): t is Track => !!t && typeof t === 'object' && typeof t.videoId === 'string' && typeof t.title === 'string')
      .slice(0, MAX_RECENT_SONGS);
  } catch {
    return [];
  }
}

function saveRecentSongs(songs: Track[]) {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(songs));
  } catch {
    // Storage full or unavailable
  }
}

interface RecentSearchesState {
  songs: Track[];
  recordSong: (track: Track) => void;
  removeSong: (videoId: string) => void;
  clear: () => void;
}

export const useRecentSearches = create<RecentSearchesState>()((set) => ({
  songs: loadRecentSongs(),
  recordSong: (track) => {
    if (!track.videoId || !track.title) return;
    set((s) => {
      const next = [track, ...s.songs.filter((t) => t.videoId !== track.videoId)].slice(0, MAX_RECENT_SONGS);
      saveRecentSongs(next);
      return { songs: next };
    });
  },
  removeSong: (videoId) => {
    set((s) => {
      const next = s.songs.filter((t) => t.videoId !== videoId);
      saveRecentSongs(next);
      return { songs: next };
    });
  },
  clear: () => {
    saveRecentSongs([]);
    set({ songs: [] });
  },
}));
