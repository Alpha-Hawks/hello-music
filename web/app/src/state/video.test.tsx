// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getPlayhead, usePlayer } from '@/state/player';
import { useUi } from '@/state/ui';
import {
  getVideoElement,
  isVideoAudioActive,
  registerExitVideoHandoff,
  registerVideoRetryHandler,
  resetVideoForTrack,
  setVideoMode,
  toggleVideoMode,
  UNAVAILABLE_VIDEO_MESSAGE,
  useVideo,
} from '@/state/video';
import { FullScreenPlayer } from '@/shell/FullScreenPlayer';
import { PlayerBar } from '@/shell/PlayerBar';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const SONG_WITH_VIDEO = {
  videoId: 'vid-with-mv',
  title: 'Song With Music Video',
  artist: 'Test Artist',
  artworkUrl: 'https://lh3.googleusercontent.com/test1=w544-h544-l90-rj',
  durationSec: 210,
  streamInfo: null,
  stream: null,
};

const SONG_WITHOUT_VIDEO = {
  videoId: 'vid-audio-only',
  title: 'Audio Only Track',
  artist: 'Another Artist',
  artworkUrl: 'https://lh3.googleusercontent.com/test2=w544-h544-l90-rj',
  durationSec: 185,
  streamInfo: null,
  stream: null,
};

describe('Album-first video state & Convert to Video controls', () => {
  let container: HTMLDivElement;
  let root: Root;
  let queryClient: QueryClient;

  beforeEach(() => {
    resetVideoForTrack();
    usePlayer.setState({ nowPlaying: null, status: 'idle', queue: [], index: -1, error: null });
    useUi.setState({ fullScreen: false, sidePanel: null });
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline in test')));
    if (!document.fonts) {
      Object.defineProperty(document, 'fonts', {
        configurable: true,
        value: { load: () => Promise.resolve([]) },
      });
    }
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

  it('defaults to album artwork mode even when a song has an available music video, and keeps <video> muted', () => {
    usePlayer.setState({ nowPlaying: SONG_WITH_VIDEO, status: 'playing' });
    useVideo.setState({ availableVideoId: SONG_WITH_VIDEO.videoId, heights: [1080, 720] });

    const s = useVideo.getState();
    expect(s.mode).toBe('artwork');
    expect(s.videoId).toBeNull();
    expect(s.availableVideoId).toBe(SONG_WITH_VIDEO.videoId);
    expect(getVideoElement().muted).toBe(true);
  });

  it('prevents entering video mode when the current track has no available video', () => {
    usePlayer.setState({ nowPlaying: SONG_WITHOUT_VIDEO, status: 'playing' });
    setVideoMode('video');
    expect(useVideo.getState().mode).toBe('artwork');
    expect(useVideo.getState().loading).toBe(false);
  });

  it('toggles cleanly between Convert to Video and Show Album Art and resets to artwork on song switch', () => {
    usePlayer.setState({ nowPlaying: SONG_WITH_VIDEO, status: 'playing' });
    useVideo.setState({ availableVideoId: SONG_WITH_VIDEO.videoId, heights: [1080, 720] });

    // User clicks Convert to Video
    toggleVideoMode();
    expect(useVideo.getState().mode).toBe('video');
    expect(useVideo.getState().loading).toBe(true);

    // Simulate first frame ready
    useVideo.setState({ videoId: SONG_WITH_VIDEO.videoId, loading: false });
    expect(useVideo.getState().mode).toBe('video');
    expect(useVideo.getState().videoId).toBe(SONG_WITH_VIDEO.videoId);

    // Switching to another song immediately returns to album artwork mode
    usePlayer.setState({ nowPlaying: SONG_WITHOUT_VIDEO, status: 'loading' });
    expect(useVideo.getState().mode).toBe('artwork');
    expect(useVideo.getState().availableVideoId).toBeNull();
    expect(useVideo.getState().videoId).toBeNull();
  });

  it('hides Convert to Video on audio-only songs and displays [Lyrics] [Convert to Video] -> [Show Album Art] when video is available', async () => {
    usePlayer.setState({ nowPlaying: SONG_WITHOUT_VIDEO, status: 'playing' });

    await act(async () => {
      root.render(
        <QueryClientProvider client={queryClient}>
          <MemoryRouter>
            <FullScreenPlayer />
          </MemoryRouter>
        </QueryClientProvider>,
      );
    });

    // Audio-only track: Lyrics button exists, Convert to Video button is hidden
    const lyricsBtn = container.querySelector('button[aria-label="Lyrics"]');
    expect(lyricsBtn).not.toBeNull();
    expect(container.querySelector('button[data-video-toggle]')).toBeNull();

    // Switch to song with video available: starts in artwork mode, button says "Convert to Video"
    await act(async () => {
      usePlayer.setState({ nowPlaying: SONG_WITH_VIDEO, status: 'playing' });
      useVideo.setState({ availableVideoId: SONG_WITH_VIDEO.videoId, heights: [1080, 720] });
    });

    const toggleBtn = container.querySelector('button[data-video-toggle]') as HTMLButtonElement | null;
    expect(toggleBtn).not.toBeNull();
    expect(toggleBtn?.getAttribute('aria-label')).toBe('Convert to Video');
    expect(toggleBtn?.textContent).toContain('Convert to Video');

    // Click Convert to Video -> switches mode to video and keeps Lyrics usable alongside video
    await act(async () => {
      toggleBtn!.click();
    });
    expect(useVideo.getState().mode).toBe('video');

    await act(async () => {
      useVideo.setState({ videoId: SONG_WITH_VIDEO.videoId, loading: false });
    });
    expect(toggleBtn?.getAttribute('aria-label')).toBe('Show Album Art');
    expect(toggleBtn?.textContent).toContain('Show Album Art');

    // Open Lyrics alongside active video mode
    await act(async () => {
      (container.querySelector('button[aria-label="Lyrics"]') as HTMLButtonElement).click();
    });
    expect(container.querySelector('button[aria-label="Lyrics"]')?.getAttribute('aria-pressed')).toBe('true');
    expect(useVideo.getState().mode).toBe('video');

    // Click Show Album Art -> returns to album artwork mode while keeping Lyrics & playback intact
    await act(async () => {
      (container.querySelector('button[data-video-toggle]') as HTMLButtonElement).click();
    });
    expect(useVideo.getState().mode).toBe('artwork');
    expect(container.querySelector('button[data-video-toggle]')?.getAttribute('aria-label')).toBe('Convert to Video');
  });

  it('shows video-unavailable status gracefully without breaking playback when video fails to load', async () => {
    usePlayer.setState({ nowPlaying: SONG_WITH_VIDEO, status: 'playing' });
    useVideo.setState({
      availableVideoId: SONG_WITH_VIDEO.videoId,
      mode: 'artwork',
      loading: false,
      error: 'Couldn’t load music video',
    });

    await act(async () => {
      root.render(
        <QueryClientProvider client={queryClient}>
          <MemoryRouter>
            <FullScreenPlayer />
          </MemoryRouter>
        </QueryClientProvider>,
      );
    });

    expect(container.querySelector('[role="status"]')?.textContent).toContain('Couldn’t load music video');
    expect(usePlayer.getState().status).toBe('playing');
  });

  it('keeps Convert to Video and any unavailable notice hidden when discovery finds no verified video', async () => {
    usePlayer.setState({ nowPlaying: SONG_WITHOUT_VIDEO, status: 'playing' });
    useVideo.setState({
      trackVideoId: SONG_WITHOUT_VIDEO.videoId,
      availableVideoId: null,
      mediaVideoId: null,
      discoveryStatus: 'unavailable',
      mode: 'artwork',
      error: UNAVAILABLE_VIDEO_MESSAGE,
    });

    await act(async () => {
      root.render(
        <QueryClientProvider client={queryClient}>
          <MemoryRouter>
            <FullScreenPlayer />
          </MemoryRouter>
        </QueryClientProvider>,
      );
    });

    expect(container.querySelector('button[data-video-toggle]')).toBeNull();
    expect(container.querySelector('[role="status"]')).toBeNull();
    expect(container.querySelector('button[data-video-retry]')).toBeNull();
    expect(usePlayer.getState().status).toBe('playing');
  });

  it('conditionally renders Convert to Video beside Lyrics in the mini PlayerBar pill', async () => {
    usePlayer.setState({ nowPlaying: SONG_WITHOUT_VIDEO, status: 'playing' });

    await act(async () => {
      root.render(
        <QueryClientProvider client={queryClient}>
          <MemoryRouter>
            <PlayerBar />
          </MemoryRouter>
        </QueryClientProvider>,
      );
    });

    expect(container.querySelector('button[aria-label="Lyrics"]')).not.toBeNull();
    expect(container.querySelector('button[data-video-toggle]')).toBeNull();

    await act(async () => {
      usePlayer.setState({ nowPlaying: SONG_WITH_VIDEO, status: 'playing' });
      useVideo.setState({ availableVideoId: SONG_WITH_VIDEO.videoId, heights: [1080, 720] });
    });

    const pillToggle = container.querySelector('button[data-video-toggle]') as HTMLButtonElement | null;
    expect(pillToggle).not.toBeNull();
    expect(pillToggle?.getAttribute('aria-label')).toBe('Convert to Video');

    await act(async () => {
      pillToggle!.click();
    });
    expect(useVideo.getState().mode).toBe('video');
    expect(useUi.getState().fullScreen).toBe(true);
  });

  it('uses <video> as the sole audio, seek, playhead, and volume source in Video Song mode and hands off cleanly back to Audio mode', () => {
    const video = getVideoElement();
    Object.defineProperty(video, 'duration', { configurable: true, value: 210 });
    let handoffCalled = 0;
    registerExitVideoHandoff(() => {
      handoffCalled++;
    });

    usePlayer.setState({ nowPlaying: SONG_WITH_VIDEO, status: 'playing', volume: 0.8, muted: false });
    useVideo.setState({
      availableVideoId: SONG_WITH_VIDEO.videoId,
      videoId: SONG_WITH_VIDEO.videoId,
      mode: 'video',
      videoOwnsPlayback: true,
      loading: false,
    });

    expect(isVideoAudioActive()).toBe(true);

    // Volume & mute controls apply directly to <video>
    usePlayer.getState().setVolume(0.45);
    expect(video.volume).toBeCloseTo(0.45, 2);
    expect(video.muted).toBe(false);

    usePlayer.getState().toggleMute();
    expect(video.muted).toBe(true);
    usePlayer.getState().toggleMute();
    expect(video.muted).toBe(false);

    // Seeking & playhead read/write directly on <video>
    usePlayer.getState().seek(92);
    expect(video.currentTime).toBe(92);
    expect(getPlayhead()?.sec).toBe(92);

    // Switching back to Audio mode invokes handoff, mutes & pauses <video>, and releases videoOwnsPlayback
    setVideoMode('artwork');
    expect(handoffCalled).toBe(1);
    expect(video.muted).toBe(true);
    expect(video.paused).toBe(true);
    expect(isVideoAudioActive()).toBe(false);

    registerExitVideoHandoff(null);
  });
});
