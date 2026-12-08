// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ANUV_JAIN_CATALOGUE_TITLES,
  FLOATING_TITLE_STREAMS,
  isExclusiveAnuvJainArzKiyaHai,
} from './anuvJainExclusive';
import { FullScreenPlayer } from '@/shell/FullScreenPlayer';
import { usePlayer } from '@/state/player';
import { resetVideoForTrack } from '@/state/video';

vi.mock('@/shell/LyricsPanel', () => ({
  LyricsPanel: () => <div data-testid="lyrics-panel-stub" />,
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe('isExclusiveAnuvJainArzKiyaHai strict activation', () => {
  it('activates ONLY for Arz Kiya Hai by Anuv Jain (Coke Studio Bharat)', () => {
    expect(
      isExclusiveAnuvJainArzKiyaHai({
        videoId: 'arz-csb-1',
        title: 'Arz Kiya Hai | Coke Studio Bharat',
        artist: 'Anuv Jain',
        album: 'Arz Kiya Hai - Coke Studio Bharat - Single',
      }),
    ).toBe(true);

    expect(
      isExclusiveAnuvJainArzKiyaHai({
        videoId: 'arz-csb-2',
        title: 'Arz Kiya Hai (Coke Studio Bharat)',
        artist: 'Anuv Jain, Coke Studio Bharat',
        album: null,
      }),
    ).toBe(true);

    expect(
      isExclusiveAnuvJainArzKiyaHai({
        videoId: 'arz-csb-3',
        title: 'Arz Kiya Hai',
        artist: 'Anuv Jain',
        album: 'Coke Studio Bharat',
      }),
    ).toBe(true);
  });

  it('strictly rejects other Anuv Jain songs, other artists, covers, and non-Coke-Studio-Bharat versions', () => {
    // Other Anuv Jain songs
    expect(isExclusiveAnuvJainArzKiyaHai({ title: 'Husn', artist: 'Anuv Jain', album: 'Husn' })).toBe(false);
    expect(isExclusiveAnuvJainArzKiyaHai({ title: 'Baarishein', artist: 'Anuv Jain', album: 'Baarishein' })).toBe(false);
    expect(isExclusiveAnuvJainArzKiyaHai({ title: 'Jo Tum Mere Ho', artist: 'Anuv Jain', album: 'Coke Studio Bharat' })).toBe(false);

    // Other artists singing Arz Kiya Hai
    expect(
      isExclusiveAnuvJainArzKiyaHai({
        title: 'Arz Kiya Hai (Coke Studio Bharat)',
        artist: 'Jibon Krishna Das',
        album: 'Arz Kiya Hai - Coke Studio Bharat',
      }),
    ).toBe(false);

    // Covers, remixes, slowed/reverb, karaoke
    expect(
      isExclusiveAnuvJainArzKiyaHai({
        title: 'Arz Kiya Hai (Coke Studio Bharat) [Slowed + Reverb]',
        artist: 'Anuv Jain',
        album: 'Coke Studio Bharat',
      }),
    ).toBe(false);
    expect(
      isExclusiveAnuvJainArzKiyaHai({
        title: 'Arz Kiya Hai (Cover Version) - Coke Studio Bharat',
        artist: 'Anuv Jain',
        album: null,
      }),
    ).toBe(false);

    // Missing Coke Studio Bharat version match
    expect(
      isExclusiveAnuvJainArzKiyaHai({
        title: 'Arz Kiya Hai',
        artist: 'Anuv Jain',
        album: null,
      }),
    ).toBe(false);
  });

  it('uses only verified Anuv Jain catalogue titles and positive left-to-right speeds', () => {
    const allowed = new Set<string>(ANUV_JAIN_CATALOGUE_TITLES);
    for (const stream of FLOATING_TITLE_STREAMS) {
      expect(allowed.has(stream.title)).toBe(true);
      expect(stream.speedPx).toBeGreaterThan(0);
      expect(stream.waveAmpPx).toBeGreaterThan(0);
    }
  });
});

describe('FullScreenPlayer exclusive Anuv Jain wave integration', () => {
  let container: HTMLDivElement;
  let root: Root;
  let queryClient: QueryClient;

  beforeEach(() => {
    resetVideoForTrack();
    usePlayer.setState({ nowPlaying: null, status: 'idle', queue: [], index: -1, error: null });
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('no network in unit test')));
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
    resetVideoForTrack();
    usePlayer.setState({ nowPlaying: null, status: 'idle', queue: [], index: -1, error: null });
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('activates only on Arz Kiya Hai (Coke Studio Bharat), tears down immediately on skip, and reactivates on return', async () => {
    const arzNowPlaying = {
      videoId: 'arz-csb-official',
      title: 'Arz Kiya Hai | Coke Studio Bharat',
      artist: 'Anuv Jain',
      artworkUrl: 'https://lh3.googleusercontent.com/arz-cover=w544-h544-l90-rj',
      durationSec: 218,
      streamInfo: null,
      stream: null,
    };
    const otherNowPlaying = {
      videoId: 'husn-official',
      title: 'Husn',
      artist: 'Anuv Jain',
      artworkUrl: 'https://lh3.googleusercontent.com/husn-cover=w544-h544-l90-rj',
      durationSec: 217,
      streamInfo: null,
      stream: null,
    };

    await act(async () => {
      usePlayer.setState({ nowPlaying: arzNowPlaying, status: 'playing' });
      root.render(
        <QueryClientProvider client={queryClient}>
          <MemoryRouter>
            <FullScreenPlayer />
          </MemoryRouter>
        </QueryClientProvider>,
      );
    });

    // Active exclusively for Arz Kiya Hai (Coke Studio Bharat)
    const exclusiveBg = container.querySelector('[data-exclusive-bg="anuv-jain-arz-kiya-hai"]') as HTMLElement | null;
    expect(exclusiveBg).not.toBeNull();
    expect(exclusiveBg?.getAttribute('aria-hidden')).toBe('true');
    expect(exclusiveBg?.className).toContain('-z-1');
    expect(exclusiveBg?.querySelectorAll('[data-wave-title]').length).toBe(FLOATING_TITLE_STREAMS.length);
    expect(container.querySelector('.dab-root')).toBeNull();

    // Switch to another song (even by Anuv Jain): immediately removed and DynamicAlbumBackground restored
    await act(async () => {
      usePlayer.setState({ nowPlaying: otherNowPlaying, status: 'playing' });
    });
    expect(container.querySelector('[data-exclusive-bg="anuv-jain-arz-kiya-hai"]')).toBeNull();
    expect(container.querySelectorAll('[data-wave-title]').length).toBe(0);
    expect(container.querySelector('.dab-root[data-variant="fullscreen"]')).not.toBeNull();

    // Return to Arz Kiya Hai (Coke Studio Bharat): reactivates cleanly
    await act(async () => {
      usePlayer.setState({ nowPlaying: arzNowPlaying, status: 'playing' });
    });
    expect(container.querySelector('[data-exclusive-bg="anuv-jain-arz-kiya-hai"]')).not.toBeNull();

    // Opening Lyrics removes the floating titles so they never disturb reading lyrics
    const lyricsBtn = container.querySelector('button[aria-label="Lyrics"]') as HTMLButtonElement | null;
    expect(lyricsBtn).not.toBeNull();
    await act(async () => {
      lyricsBtn!.click();
    });
    expect(container.querySelector('[data-exclusive-bg="anuv-jain-arz-kiya-hai"]')).toBeNull();
    expect(container.querySelectorAll('[data-wave-title]').length).toBe(0);
    expect(container.querySelector('.dab-root[data-variant="fullscreen"]')).not.toBeNull();

    // Closing Lyrics restores the exclusive floating-titles wave background
    await act(async () => {
      lyricsBtn!.click();
    });
    expect(container.querySelector('[data-exclusive-bg="anuv-jain-arz-kiya-hai"]')).not.toBeNull();
  });
});
