import { create } from 'zustand';
import type { Track } from '@/data/music/types';
import { usePlayer } from '@/state/player';

const STORAGE_KEY = 'hellomusic:recent-tracks:v1';
const MAX_RECENT = 24;

function loadRecent(): Track[] {
  if (typeof localStorage === 'undefined') return [];
  try {
    const parsed = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '[]');
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((t): t is Track => !!t && typeof t === 'object' && typeof t.videoId === 'string' && typeof t.title === 'string')
      .slice(0, MAX_RECENT);
  } catch {
    return [];
  }
}

function saveRecent(tracks: Track[]) {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(tracks));
  } catch {
    // Storage full or disabled
  }
}

interface RecentTracksState {
  tracks: Track[];
  record: (track: Track) => void;
  clear: () => void;
}

export const useRecentTracks = create<RecentTracksState>()((set) => ({
  tracks: loadRecent(),
  record: (track) => {
    if (!track.videoId || !track.title) return;
    set((s) => {
      const next = [track, ...s.tracks.filter((t) => t.videoId !== track.videoId)].slice(0, MAX_RECENT);
      saveRecent(next);
      return { tracks: next };
    });
  },
  clear: () => {
    saveRecent([]);
    set({ tracks: [] });
  },
}));

// Keep local Recently Played synchronized automatically with every track played in Hello Music.
let lastRecordedKey = '';
usePlayer.subscribe((state) => {
  const np = state.nowPlaying;
  if (!np?.videoId || !np.title) return;
  const key = `${np.videoId}|${np.artworkUrl ?? ''}`;
  if (key === lastRecordedKey) return;
  lastRecordedKey = key;

  const entry = state.queue[state.index]?.track;
  const matched = entry && entry.videoId === np.videoId ? entry : null;
  useRecentTracks.getState().record({
    videoId: np.videoId,
    title: np.title,
    artists: matched?.artists?.length ? matched.artists : np.artist ? [{ name: np.artist, id: null }] : [],
    album: matched?.album ?? null,
    durationSec: np.durationSec || matched?.durationSec || null,
    explicit: matched?.explicit ?? false,
    thumbnail: np.artworkUrl ?? matched?.thumbnail ?? null,
    index: null,
    plays: null,
  });
});
