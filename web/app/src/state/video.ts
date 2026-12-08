import { create } from 'zustand';
import type { VideoSourceTier } from '@/data/video/musicVideoDiscovery';
import type { SyncStatus } from '@/playback/youtube/playbackSyncController';

/**
 * A music video's picture (playback/youtube/videoDeck.ts plays it).
 *
 * Album artwork is ALWAYS the default mode for every track. A muted <video>
 * element streams and follows the audio ONLY after the user explicitly chooses
 * "Convert to Video", and immediately pauses/unloads when returning to album
 * artwork or switching to another song.
 */
export type VideoQuality = 'auto' | number;
export type PlayerVisualMode = 'artwork' | 'video';
export type VideoDiscoveryStatus = 'idle' | 'discovering' | 'available' | 'unavailable' | 'failed';

export const UNAVAILABLE_VIDEO_MESSAGE = 'Official video song unavailable.';

interface VideoState {
  /** The playing track currently tracked by video discovery (even when no official video is available). */
  trackVideoId: string | null;
  /** The playing track's videoId when a verified music video is available (controls Convert to Video visibility). */
  availableVideoId: string | null;
  /** The actual YouTube videoId to stream in Shaka (equals availableVideoId for embedded videos, or the discovered official MV id). */
  mediaVideoId: string | null;
  /** Verified origin of the current track's music video (embedded, official counterpart, label, artist, etc.). */
  videoSource: VideoSourceTier | null;
  /** Verified uploader/channel name for the discovered music video, if known. */
  videoChannel: string | null;
  /** Current verification lifecycle state for the active track. */
  discoveryStatus: VideoDiscoveryStatus;
  /** True once the user has tapped Retry for the current track, suppressing further unavailable notices. */
  retryAttempted: boolean;
  /** True while background music-video discovery is running for an audio-only track. */
  discovering: boolean;
  /** Active visual presentation: always resets to 'artwork' on every new song. */
  mode: PlayerVisualMode;
  /** True while transitioning into video mode and waiting for the first frame. */
  loading: boolean;
  /** Human-readable error if video failed to load (audio continues uninterrupted). */
  error: string | null;
  /** The track whose picture is loaded and ready to render in video mode. */
  videoId: string | null;
  /** Width over height, e.g. 16/9. */
  aspect: number;
  /** How many surfaces want the picture; with none it isn't streamed. */
  surfaces: number;
  /** The standard quality tiers the available/loaded picture offers (360..2160), largest first. */
  heights: number[];
  /** Highest native source frame rate offered by the current video (never upscaled). */
  maxFps: number | null;
  /** The listener's choice, remembered across sessions. */
  quality: VideoQuality;
  /** The quality tier actually on screen, as Shaka reports the active rendition. */
  activeHeight: number | null;
  /** The native frame rate currently playing on screen (24/25/30/50/60/120). */
  activeFps: number | null;
  /** Live audio-video synchronization status from PlaybackSyncController. */
  syncStatus: SyncStatus;
  /** Verified track-to-video offset in seconds (0 unless confirmed for this exact mapping). */
  syncOffsetSec: number;
  /** Latest measured audio-video drift in milliseconds. */
  lastDriftMs: number;
  /** True while Video Song mode is the sole active playback & audio output source (separate <audio> is paused & muted). */
  videoOwnsPlayback: boolean;
}

const QUALITY_KEY = 'hellomusic:video-quality';

function storedQuality(): VideoQuality {
  if (typeof localStorage === 'undefined') return 'auto';
  const stored = localStorage.getItem(QUALITY_KEY);
  const height = Number(stored);
  return stored && Number.isFinite(height) && height > 0 ? height : 'auto';
}

export const useVideo = create<VideoState>()(() => ({
  trackVideoId: null,
  availableVideoId: null,
  mediaVideoId: null,
  videoSource: null,
  videoChannel: null,
  discoveryStatus: 'idle',
  retryAttempted: false,
  discovering: false,
  mode: 'artwork',
  loading: false,
  error: null,
  videoId: null,
  aspect: 16 / 9,
  surfaces: 0,
  heights: [],
  maxFps: null,
  quality: storedQuality(),
  activeHeight: null,
  activeFps: null,
  syncStatus: 'idle',
  syncOffsetSec: 0,
  lastDriftMs: 0,
  videoOwnsPlayback: false,
}));

let retryHandler: (() => void) | null = null;
let seekHandler: ((seconds: number) => Promise<void>) | null = null;
let exitVideoHandoffHandler: (() => void) | null = null;

/** Returns true when Video Song mode is actively driving both visuals and native audio output. */
export function isVideoAudioActive(): boolean {
  const s = useVideo.getState();
  return s.videoOwnsPlayback && s.mode === 'video' && !!s.videoId;
}

/** Registers the playback deck's retry hook so UI controls can re-run verified discovery without circular imports. */
export function registerVideoRetryHandler(handler: (() => void) | null): void {
  retryHandler = handler;
}

/** Registers the playback sync controller's coordinated seek handler without circular imports. */
export function registerVideoSeekHandler(handler: ((seconds: number) => Promise<void>) | null): void {
  seekHandler = handler;
}

/** Registers the atomic handoff callback invoked when switching from Video Song mode back to Audio mode. */
export function registerExitVideoHandoff(handler: (() => void) | null): void {
  exitVideoHandoffHandler = handler;
}

/**
 * Performs a coordinated audio+video seek when video mode is active.
 * Returns true if the sync controller handled the seek, or false if caller should seek audio directly.
 */
export function requestSynchronizedSeek(seconds: number): boolean {
  const state = useVideo.getState();
  if (!seekHandler || state.mode !== 'video' || !state.videoId) return false;
  void seekHandler(seconds);
  return true;
}

/** Purges the current track's cached result and re-runs official music video discovery once without interrupting audio. */
export function retryVideoDiscovery(): void {
  useVideo.setState({ retryAttempted: true, error: null });
  retryHandler?.();
}

/** Holds the picture at [quality] from now on; the deck reloads it at the same moment. */
export function setVideoQuality(quality: VideoQuality): void {
  if (typeof localStorage !== 'undefined') {
    if (quality === 'auto') localStorage.removeItem(QUALITY_KEY);
    else localStorage.setItem(QUALITY_KEY, String(quality));
  }
  useVideo.setState({ quality });
}

/** Switches between album artwork mode and explicit music video playback for the current track. */
export function setVideoMode(mode: PlayerVisualMode): void {
  const state = useVideo.getState();
  if (mode === 'video') {
    if (!state.availableVideoId) return;
    useVideo.setState({
      mode: 'video',
      loading: state.videoId !== state.availableVideoId,
      error: null,
    });
    return;
  }
  // Switching back to Audio mode: hand off the live video timestamp & play state to <audio>, then mute & pause <video>.
  if (state.videoOwnsPlayback) {
    exitVideoHandoffHandler?.();
  }
  if (element) {
    element.muted = true;
    if (!element.paused) element.pause();
  }
  useVideo.setState({
    mode: 'artwork',
    videoOwnsPlayback: false,
    loading: false,
    error: null,
  });
}

/** Toggles between album artwork mode and music video mode when the current song has a playable video. */
export function toggleVideoMode(): void {
  const { mode, availableVideoId } = useVideo.getState();
  if (mode === 'video') {
    setVideoMode('artwork');
  } else if (availableVideoId) {
    setVideoMode('video');
  }
}

/** Immediately restores album artwork mode and clears video availability when switching or stopping tracks. */
export function resetVideoForTrack(): void {
  if (element) {
    element.muted = true;
    if (!element.paused) element.pause();
  }
  useVideo.setState({
    trackVideoId: null,
    availableVideoId: null,
    mediaVideoId: null,
    videoSource: null,
    videoChannel: null,
    discoveryStatus: 'idle',
    retryAttempted: false,
    discovering: false,
    mode: 'artwork',
    videoOwnsPlayback: false,
    loading: false,
    error: null,
    videoId: null,
    heights: [],
    maxFps: null,
    activeHeight: null,
    activeFps: null,
    syncStatus: 'idle',
    syncOffsetSec: 0,
    lastDriftMs: 0,
  });
}

/** Whether [videoId] has an associated playable music video (controls "Convert to Video" button visibility). */
export const useCanShowVideo = (videoId: string | null | undefined) =>
  useVideo((s) => !!videoId && s.availableVideoId === videoId);

/** Current discovery verification status for [videoId] ('idle' | 'discovering' | 'available' | 'unavailable'). */
export const useVideoStatus = (videoId: string | null | undefined): VideoDiscoveryStatus =>
  useVideo((s) => (!!videoId && (s.trackVideoId === videoId || s.availableVideoId === videoId) ? s.discoveryStatus : 'idle'));

/** Whether the user has already tapped Retry once for [videoId] (hides the unavailable notice afterward). */
export const useVideoRetryAttempted = (videoId: string | null | undefined): boolean =>
  useVideo((s) => !!videoId && (s.trackVideoId === videoId || s.availableVideoId === videoId) && s.retryAttempted);

/** Current visual mode ('artwork' by default, 'video' only after user opt-in). */
export const useVideoMode = () => useVideo((s) => s.mode);

/** Whether [videoId] is currently buffering after clicking "Convert to Video". */
export const useVideoLoading = (videoId: string | null | undefined) =>
  useVideo((s) => !!videoId && s.availableVideoId === videoId && s.mode === 'video' && s.loading);

/** Non-null when [videoId]'s official video is unavailable or failed to load and fell back to album artwork. */
export const useVideoError = (videoId: string | null | undefined) =>
  useVideo((s) => (!!videoId && (s.trackVideoId === videoId || s.availableVideoId === videoId) ? s.error : null));

/** Whether [videoId]'s picture is actively ready and displayed in video mode. */
export const useHasVideo = (videoId: string | null | undefined) =>
  useVideo((s) => !!videoId && s.mode === 'video' && s.videoId === videoId);

/** Compact badge label for the quality pill (e.g. 4K, 1440p, 1080p, 720p, 480p, 360p). */
export function qualityLabel(height: number): string {
  if (height >= 4320) return '8K';
  if (height >= 2160) return '4K';
  return `${height}p`;
}

/** Explicit quality option label shown inside the quality selector menu. */
export function qualityOptionLabel(height: number): string {
  if (height >= 4320) return '4320p (8K)';
  if (height >= 2160) return '2160p (4K)';
  return `${height}p`;
}

let element: HTMLVideoElement | null = null;

export function getVideoElement(): HTMLVideoElement {
  if (!element) {
    element = document.createElement('video');
    element.muted = true;
    element.playsInline = true;
    element.preload = 'auto';
    element.disablePictureInPicture = true;
    element.setAttribute('aria-hidden', 'true');
    // Promote decoded video frames directly onto a GPU compositor layer for smooth 4K / 120 FPS scanout.
    element.style.transform = 'translateZ(0)';
    element.style.backfaceVisibility = 'hidden';
    element.style.willChange = 'transform';
    element.style.contain = 'strict';
    // For browser-driven tests, next to __bcAudio.
    if (import.meta.env.DEV) Object.assign(window, { __bcVideo: element });
  }
  return element;
}

export type VideoFit = 'cover' | 'contain';

const stack: { host: HTMLElement; fit: VideoFit }[] = [];

function place() {
  const top = stack[stack.length - 1];
  const video = getVideoElement();
  if (!top) {
    video.remove();
    return;
  }
  video.className = top.fit === 'contain' ? 'block size-full object-contain' : 'block size-full object-cover';
  if (video.parentElement !== top.host) top.host.append(video);
}

/** Puts the picture in [host] until the returned release is called. */
export function claimVideoSurface(host: HTMLElement, fit: VideoFit): () => void {
  const entry = { host, fit };
  stack.push(entry);
  place();
  useVideo.setState((s) => ({ surfaces: s.surfaces + 1 }));
  return () => {
    const at = stack.indexOf(entry);
    if (at >= 0) stack.splice(at, 1);
    place();
    useVideo.setState((s) => ({ surfaces: Math.max(0, s.surfaces - 1) }));
  };
}
