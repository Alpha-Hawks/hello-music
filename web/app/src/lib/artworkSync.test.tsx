// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  artworkCandidates,
  bestTrackArtwork,
  highResArtwork,
  isYtPlaceholder,
  sizedArtwork,
} from '@/lib/artwork';
import { matches, normalizeForMatch } from '@/data/apple/motion';
import { usePlayer } from '@/state/player';
import { resetVideoForTrack } from '@/state/video';
import { FullScreenPlayer } from '@/shell/FullScreenPlayer';
import { PlayerBar } from '@/shell/PlayerBar';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const TEN_SONGS = [
  {
    videoId: 'song-01',
    title: 'Interval Bang (From "Jailer 2")',
    artist: 'Anirudh Ravichander',
    artworkUrl: 'https://lh3.googleusercontent.com/cover01=w60-h60-l90-rj',
    expectedBase: 'https://lh3.googleusercontent.com/cover01',
  },
  {
    videoId: 'song-02',
    title: 'Arz Kiya Hai',
    artist: 'Anuv Jain',
    artworkUrl: 'https://yt3.googleusercontent.com/cover02=w226-h226-l90-rj',
    expectedBase: 'https://yt3.googleusercontent.com/cover02',
  },
  {
    videoId: 'song-03',
    title: 'Barsaat',
    artist: 'Banjaare & Roni',
    artworkUrl: 'https://lh3.googleusercontent.com/cover03=w120-h120-l90-rj',
    expectedBase: 'https://lh3.googleusercontent.com/cover03',
  },
  {
    videoId: 'song-04',
    title: 'బుట్టబొమ్మ',
    artist: 'Armaan Malik',
    artworkUrl: 'https://lh3.googleusercontent.com/telugu04=w226-h226-l90-rj',
    expectedBase: 'https://lh3.googleusercontent.com/telugu04',
  },
  {
    videoId: 'song-05',
    title: 'तुम ही हो',
    artist: 'Arijit Singh',
    artworkUrl: 'https://lh3.googleusercontent.com/hindi05=w120-h120-l90-rj',
    expectedBase: 'https://lh3.googleusercontent.com/hindi05',
  },
  {
    videoId: 'song-06',
    title: 'Creep',
    artist: 'Radiohead',
    artworkUrl: 'https://i.ytimg.com/vi/XFkzRNyygfk/hqdefault.jpg?sqp=-oaymwEWCJADEOEBIAQqCggAEOADGC0guwJIWg&rs=AMzJL3n',
    expectedBase: 'https://i.ytimg.com/vi/XFkzRNyygfk/',
  },
  {
    videoId: 'song-07',
    title: 'No Surprises',
    artist: 'Radiohead',
    artworkUrl: 'https://i.ytimg.com/vi/u5CVsCnxyXg/mqdefault.jpg',
    expectedBase: 'https://i.ytimg.com/vi/u5CVsCnxyXg/',
  },
  {
    videoId: 'song-08',
    title: 'Om Namah Shivaya',
    artist: 'Krishna Das',
    artworkUrl: 'https://lh3.googleusercontent.com/cover08=w544-h544-l90-rj',
    expectedBase: 'https://lh3.googleusercontent.com/cover08',
  },
  {
    videoId: 'song-09',
    title: 'Vakratunda Mahakaya',
    artist: 'Shankar Mahadevan',
    artworkUrl: 'https://is1-ssl.mzstatic.com/image/thumb/Music126/v4/aa/bb/cc/cover09.jpg/100x100bb.jpg',
    expectedBase: 'https://is1-ssl.mzstatic.com/image/thumb/Music126/v4/aa/bb/cc/cover09.jpg/',
  },
  {
    videoId: 'song-10',
    title: 'Midnight Velocity',
    artist: 'Neon Skyline',
    artworkUrl: 'https://lh3.googleusercontent.com/cover10=w226-h226-s-l90-rj',
    expectedBase: 'https://lh3.googleusercontent.com/cover10',
  },
];

describe('Artwork resolution upgrades & regional Unicode matching', () => {
  it('upgrades low-res Google CDN, i.ytimg.com, and Apple CDN URLs to authentic high-res masters', () => {
    expect(highResArtwork('https://lh3.googleusercontent.com/abc=w60-h60-l90-rj')).toBe(
      'https://lh3.googleusercontent.com/abc=s0',
    );
    expect(sizedArtwork('https://lh3.googleusercontent.com/abc=w60-h60-l90-rj', 34)).toBe(
      'https://lh3.googleusercontent.com/abc=w226-h226-l95-rj',
    );
    expect(
      artworkCandidates(
        'https://i.ytimg.com/vi/XFkzRNyygfk/hqdefault.jpg?sqp=-oaymwEW&rs=abc',
      ),
    ).toEqual([
      'https://i.ytimg.com/vi/XFkzRNyygfk/maxresdefault.jpg',
      'https://i.ytimg.com/vi/XFkzRNyygfk/sddefault.jpg',
      'https://i.ytimg.com/vi/XFkzRNyygfk/hqdefault.jpg',
      'https://i.ytimg.com/vi/XFkzRNyygfk/hqdefault.jpg?sqp=-oaymwEW&rs=abc',
    ]);
    expect(highResArtwork('https://is1-ssl.mzstatic.com/image/thumb/Music1/v4/x/cover.jpg/100x100bb.jpg')).toBe(
      'https://is1-ssl.mzstatic.com/image/thumb/Music1/v4/x/cover.jpg/3000x3000bb-100.jpg',
    );
  });

  it('detects YouTube 120x90 missing-HD placeholders without rejecting real HD covers', () => {
    expect(
      isYtPlaceholder('https://i.ytimg.com/vi/abc/maxresdefault.jpg', { naturalWidth: 120, naturalHeight: 90 }),
    ).toBe(true);
    expect(
      isYtPlaceholder('https://i.ytimg.com/vi/abc/maxresdefault.jpg', { naturalWidth: 1280, naturalHeight: 720 }),
    ).toBe(false);
    expect(
      isYtPlaceholder('https://lh3.googleusercontent.com/abc=s0', { naturalWidth: 120, naturalHeight: 90 }),
    ).toBe(false);
  });

  it('prefers square Google album artwork over letterboxed ytimg video frames in bestTrackArtwork', () => {
    const picked = bestTrackArtwork('https://i.ytimg.com/vi/abc/hqdefault.jpg', [
      { url: 'https://i.ytimg.com/vi/abc/hqdefault.jpg', width: 480, height: 360 },
      { url: 'https://lh3.googleusercontent.com/square=w226-h226-l90-rj', width: 226, height: 226 },
    ]);
    expect(picked).toBe('https://lh3.googleusercontent.com/square=w226-h226-l90-rj');
  });

  it('never replaces a song’s original square cover with a different URL from thumbnails even if larger', () => {
    const original = 'https://lh3.googleusercontent.com/original-cover=w226-h226-l90-rj';
    const picked = bestTrackArtwork(original, [
      { url: 'https://lh3.googleusercontent.com/different-cover=w1200-h1200-l90-rj', width: 1200, height: 1200 },
      { url: 'https://i.ytimg.com/vi/xyz/maxresdefault.jpg', width: 1280, height: 720 },
    ]);
    expect(picked).toBe(original);
  });

  it('preserves Telugu and Hindi scripts in normalizeForMatch so regional songs never collide', () => {
    const telugu1 = normalizeForMatch('బుట్టబొమ్మ');
    const telugu2 = normalizeForMatch('సామజవరగమన');
    const hindi1 = normalizeForMatch('तुम ही हो');
    expect(telugu1.length).toBeGreaterThan(0);
    expect(hindi1.length).toBeGreaterThan(0);
    expect(telugu1).not.toBe(telugu2);
    expect(
      matches(
        { title: 'సామజవరగమన', artist: 'Sid Sriram', album: null },
        'బుట్టబొమ్మ',
        'Sid Sriram',
        null,
      ),
    ).toBe(false);
  });
});

class InstantDecodeImage {
  crossOrigin: string | null = null;
  referrerPolicy = '';
  decoding = '';
  naturalWidth = 1200;
  naturalHeight = 1200;
  complete = true;
  src = '';
  decode(): Promise<void> {
    return Promise.resolve();
  }
}

describe('Single artwork source across Mini Player & Fullscreen + Neutral Frosted Glass Mini Player', () => {
  let container: HTMLDivElement;
  let root: Root;
  let queryClient: QueryClient;

  beforeEach(() => {
    resetVideoForTrack();
    usePlayer.setState({ nowPlaying: null, status: 'idle', queue: [], index: -1, error: null });
    vi.stubGlobal('Image', InstantDecodeImage);
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('no external fetch expected')));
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

  it('keeps Mini Player and Fullscreen Player synchronized on the exact same album artwork across 10 songs while keeping Mini Player neutral frosted glass', async () => {
    await act(async () => {
      root.render(
        <QueryClientProvider client={queryClient}>
          <MemoryRouter>
            <PlayerBar />
            <FullScreenPlayer />
          </MemoryRouter>
        </QueryClientProvider>,
      );
    });

    for (const song of TEN_SONGS) {
      await act(async () => {
        usePlayer.setState({
          nowPlaying: {
            videoId: song.videoId,
            title: song.title,
            artist: song.artist,
            artworkUrl: song.artworkUrl,
            durationSec: 200,
            streamInfo: null,
            stream: null,
          },
          status: 'playing',
        });
      });
      await act(async () => {
        await Promise.resolve();
      });

      const miniPlayer = container.querySelector('[role="region"][aria-label="Player"]') as HTMLElement;
      const fullScreen = container.querySelector('[role="dialog"][aria-label="Now Playing"]') as HTMLElement;
      expect(miniPlayer).not.toBeNull();
      expect(fullScreen).not.toBeNull();

      // 1. Mini player MUST stay neutral frosted glass (NEVER has DynamicAlbumBackground)
      expect(miniPlayer.className).toContain('glass-pill');
      expect(miniPlayer.querySelector('.dab-root')).toBeNull();

      // 2. Fullscreen player retains its dynamic album-art animated background
      expect(fullScreen.querySelector('.dab-root[data-variant="fullscreen"]')).not.toBeNull();

      // 3. Mini player thumbnail & Fullscreen cover BOTH come from the exact same song artwork base URL
      const miniImg = miniPlayer.querySelector('img') as HTMLImageElement | null;
      const fsArt = fullScreen.querySelector('[data-art-url]') as HTMLElement | null;
      expect(miniImg?.getAttribute('src')?.startsWith(song.expectedBase)).toBe(true);
      expect(fsArt?.getAttribute('data-art-url')?.startsWith(song.expectedBase)).toBe(true);
    }
  });
});
