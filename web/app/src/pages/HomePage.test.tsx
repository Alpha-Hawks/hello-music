// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Shelf, Track } from '@/data/music/types';
import { extractIndividualSongsFromShelves } from '@/data/music/languageDiscovery';
import { useLanguage } from '@/state/language';
import { usePlayer } from '@/state/player';
import { useRecentTracks } from '@/state/recentTracks';
import { PlayerBar } from '@/shell/PlayerBar';
import HomePage from './HomePage';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const makeTrack = (id: string, title: string, artist: string): Track => ({
  videoId: id,
  title,
  artists: [{ name: artist, id: `UC_${id}` }],
  album: { name: `${title} Single`, id: `MPREb_${id}` },
  durationSec: 205,
  explicit: false,
  thumbnail: `https://lh3.googleusercontent.com/${id}=w226-h226-l90-rj`,
  index: null,
  plays: null,
});

const HOME_SHELVES: Shelf[] = [
  {
    title: 'Dancing on your own',
    strapline: null,
    layout: 'square',
    seeAll: null,
    items: [
      {
        kind: 'album',
        id: 'MPREb_album1',
        title: 'Band Baaja Baarat (Original Motion Picture Soundtrack)',
        subtitle: 'Album • Salim-Sulaiman',
        artists: [{ name: 'Salim-Sulaiman', id: 'UC_ss' }],
        album: null,
        thumbnail: 'https://lh3.googleusercontent.com/album1=w226-h226-l90-rj',
        wide: false,
        durationSec: null,
        explicit: false,
      },
      {
        kind: 'playlist',
        id: 'VL_pl1',
        title: 'Bollywood Party Hits',
        subtitle: 'Playlist • YouTube Music',
        artists: [],
        album: null,
        thumbnail: 'https://lh3.googleusercontent.com/pl1=w226-h226-l90-rj',
        wide: false,
        durationSec: null,
        explicit: false,
      },
    ],
  },
  {
    title: 'Quick picks',
    strapline: null,
    layout: 'tracks',
    seeAll: null,
    items: [
      {
        kind: 'song',
        id: 'mix-1',
        title: 'Arz Kiya Hai',
        subtitle: 'Anuv Jain',
        artists: [{ name: 'Anuv Jain', id: 'UC_anuv' }],
        album: null,
        thumbnail: 'https://lh3.googleusercontent.com/mix1=w226-h226-l90-rj',
        wide: false,
        durationSec: 210,
        explicit: false,
      },
      {
        kind: 'song',
        id: 'mix-2',
        title: 'Barsaat',
        subtitle: 'Banjaare & Roni',
        artists: [{ name: 'Banjaare & Roni', id: 'UC_banjaare' }],
        album: null,
        thumbnail: 'https://lh3.googleusercontent.com/mix2=w226-h226-l90-rj',
        wide: false,
        durationSec: 190,
        explicit: false,
      },
    ],
  },
];

const TELUGU_TRACKS = [
  makeTrack('te-1', 'Butta Bomma', 'Armaan Malik'),
  makeTrack('te-2', 'Samajavaragamana', 'Sid Sriram'),
];
const HINDI_TRACKS = [
  makeTrack('hi-1', 'Tum Hi Ho', 'Arijit Singh'),
  makeTrack('hi-2', 'Kesariya', 'Arijit Singh'),
];
const ENGLISH_TRACKS = [
  makeTrack('en-1', 'Blinding Lights', 'The Weeknd'),
  makeTrack('en-2', 'Midnight Velocity', 'Neon Skyline'),
];

const searchSongsMock = vi.fn(async (query: string): Promise<Track[]> => {
  const q = query.toLowerCase();
  if (q.includes('telugu')) return TELUGU_TRACKS;
  if (q.includes('hindi') || q.includes('bollywood')) return HINDI_TRACKS;
  if (q.includes('english')) return ENGLISH_TRACKS;
  if (q.includes('punjabi')) return [];
  return [makeTrack('glob-1', 'Global Hit Song', 'Global Artist')];
});

vi.mock('@/data/music/api', async (importOriginal) => {
  const orig = await importOriginal<typeof import('@/data/music/api')>();
  return {
    ...orig,
    fetchHome: vi.fn(async () => ({ data: HOME_SHELVES, next: null })),
    searchSongs: (q: string) => searchSongsMock(q),
    fetchLibrary: vi.fn(async () => ({
      data: { title: 'Recently Played', shelves: [], grid: [], tracks: [] },
      next: null,
    })),
  };
});

vi.mock('@/extension/useExtension', async (importOriginal) => {
  const orig = await importOriginal<typeof import('@/extension/useExtension')>();
  return {
    ...orig,
    useExtension: () => ({
      state: 'present' as const,
      extension: { info: { capabilities: ['yt'] } },
    }),
  };
});

vi.mock('@/extension/useYtAuth', () => ({
  useYtAuth: () => ({ state: 'ready', auth: { signedIn: false } }),
  ytAuthSnapshot: () => ({ signedIn: false }),
}));

describe('Language-based Song Discovery Home Screen', () => {
  let container: HTMLDivElement;
  let root: Root;
  let queryClient: QueryClient;

  beforeEach(() => {
    searchSongsMock.mockClear();
    useLanguage.setState({ selected: ['all'], multiSelect: false });
    useRecentTracks.getState().clear();
    usePlayer.setState({ nowPlaying: null, status: 'idle', queue: [], index: -1, error: null });
    queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
  });

  it('extracts ONLY individual songs from Home shelves, removing album and playlist collections', () => {
    const songs = extractIndividualSongsFromShelves(HOME_SHELVES);
    expect(songs.map((s) => s.title)).toEqual(['Arz Kiya Hai', 'Barsaat']);
  });

  it('renders the dark cinematic 8-actor transparent cutout hero without glass language cards, switches across Telugu/Hindi/English/Multi-select/All, handles empty states, and plays individual songs into the neutral mini-player', async () => {
    const playTracksSpy = vi.fn((tracks: Track[], startIndex: number) => {
      const picked = tracks[startIndex]!;
      usePlayer.setState({
        nowPlaying: {
          videoId: picked.videoId,
          title: picked.title,
          artist: picked.artists.map((a) => a.name).join(', '),
          artworkUrl: picked.thumbnail,
          durationSec: picked.durationSec ?? 200,
          streamInfo: null,
          stream: null,
        },
        status: 'playing',
      });
    });
    usePlayer.setState({ playTracks: playTracksSpy });

    await act(async () => {
      root.render(
        <QueryClientProvider client={queryClient}>
          <MemoryRouter>
            <HomePage />
            <PlayerBar />
          </MemoryRouter>
        </QueryClientProvider>,
      );
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 40));
    });

    // 1. Glass language cards are completely removed; minimal language pills + 7 transparent actor cutouts render in the OTT hero
    expect(container.querySelectorAll('.glass-lang-card').length).toBe(0);
    const langPills = container.querySelectorAll('.ott-lang-pill');
    expect(langPills.length).toBe(8);
    const heroActors = [...container.querySelectorAll('[data-hero-actor]')];
    expect(heroActors.length).toBe(7);
    expect(container.querySelector('[data-hero-actor="malayalam"]')?.getAttribute('data-actor-name')).toBe('Mohanlal');
    for (const actorBtn of heroActors) {
      const img = actorBtn.querySelector('img');
      expect(img?.getAttribute('src')).toMatch(/^\/actors\/cutouts\/.+\.(webp|png)$/);
      expect(actorBtn.getAttribute('data-actor-state')).toBe('ensemble');
    }

    // 2. Album-based Home sections ("Dancing on your own", "Band Baaja Baarat") are NOT displayed
    expect(container.textContent).not.toContain('Dancing on your own');
    expect(container.textContent).not.toContain('Band Baaja Baarat');
    // Mixed individual songs ARE displayed
    expect(container.textContent).toContain('Arz Kiya Hai');
    expect(container.textContent).toContain('Barsaat');

    // 3. Select Telugu -> illuminates Mahesh Babu, dims remaining 7 actors, and displays Telugu songs only
    await act(async () => {
      (container.querySelector('[data-language="telugu"]') as HTMLButtonElement).click();
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 40));
    });
    expect(container.querySelector('[data-language="telugu"]')?.getAttribute('data-active')).toBe('true');
    expect(container.querySelector('[data-hero-actor="telugu"]')?.getAttribute('data-actor-state')).toBe('illuminated');
    expect(container.querySelectorAll('[data-actor-state="dimmed"]').length).toBe(6);
    expect(container.textContent).toContain('Butta Bomma');
    expect(container.textContent).toContain('Samajavaragamana');
    expect(container.textContent).not.toContain('Blinding Lights');

    // 4. Click Anuv Jain directly in the hero -> selects Hindi & updates dynamically to Hindi songs
    await act(async () => {
      (container.querySelector('[data-hero-actor="hindi"]') as HTMLButtonElement).click();
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 40));
    });
    expect(container.querySelector('[data-hero-actor="hindi"]')?.getAttribute('data-actor-state')).toBe('illuminated');
    expect(container.querySelector('[data-language="hindi"]')?.getAttribute('data-active')).toBe('true');
    expect(container.textContent).toContain('Tum Hi Ho');
    expect(container.textContent).toContain('Kesariya');
    expect(container.textContent).not.toContain('Butta Bomma');

    // 5. Select English -> updates dynamically to English songs
    await act(async () => {
      (container.querySelector('[data-language="english"]') as HTMLButtonElement).click();
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 40));
    });
    expect(container.textContent).toContain('Blinding Lights');
    expect(container.textContent).not.toContain('Tum Hi Ho');

    // 6. Multi-select mode: combine English + Telugu simultaneously
    await act(async () => {
      (container.querySelector('[data-multi-select-toggle]') as HTMLButtonElement).click();
    });
    await act(async () => {
      (container.querySelector('[data-language="telugu"]') as HTMLButtonElement).click();
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 40));
    });
    expect(container.textContent).toContain('Blinding Lights');
    expect(container.textContent).toContain('Butta Bomma');

    // 7. Click individual song card -> plays directly & updates Recently Played + neutral mini-player
    const playBtn = container.querySelector('[data-song-card="te-1"] button[aria-label="Play Butta Bomma"]') as HTMLButtonElement;
    expect(playBtn).not.toBeNull();
    await act(async () => {
      playBtn.click();
    });
    expect(playTracksSpy).toHaveBeenCalled();
    const miniPlayer = container.querySelector('[role="region"][aria-label="Player"]') as HTMLElement;
    expect(miniPlayer.textContent).toContain('Butta Bomma');
    expect(miniPlayer.querySelector('.dab-root')).toBeNull();
    expect(container.querySelector('[data-song-section="Recently Played"]')).not.toBeNull();

    // 8. Empty language state when no songs returned (Punjabi mocked empty & clear recent)
    await act(async () => {
      useRecentTracks.getState().clear();
      useLanguage.setState({ multiSelect: false });
      (container.querySelector('[data-language="punjabi"]') as HTMLButtonElement).click();
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 40));
    });
    expect(container.querySelector('[data-empty-language-state]')).not.toBeNull();
    expect(container.textContent).toContain('No Punjabi songs found right now');

    // 9. All Languages restores mixed discovery and full 7-actor ensemble state
    await act(async () => {
      (container.querySelector('[data-language="all"]') as HTMLButtonElement).click();
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 40));
    });
    expect(container.textContent).toContain('Arz Kiya Hai');
    expect(container.querySelectorAll('[data-actor-state="ensemble"]').length).toBe(7);
  });
});
