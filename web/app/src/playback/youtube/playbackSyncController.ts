import {
  computeSyncAdjustment,
  computeTargetVideoTime,
} from './videoPerformance';

export type SyncStatus = 'idle' | 'syncing' | 'synced' | 'correcting' | 'buffering' | 'resyncing';
export type SyncPlaybackState = 'idle' | 'playing' | 'paused' | 'buffering';
export type SyncMode = 'artwork' | 'video';

export interface SyncSnapshot {
  trackId: string | null;
  videoId: string | null;
  mode: SyncMode;
  playbackState: SyncPlaybackState;
  syncStatus: SyncStatus;
  audioTime: number;
  videoTime: number;
  duration: number;
  syncOffsetSec: number;
  driftMs: number;
}

export interface PlaybackSyncControllerOptions {
  /** Fallback monitoring interval when requestVideoFrameCallback is unavailable (ms). */
  pollIntervalMs?: number;
  /** Maximum wait for seeked + canplay readiness during coordinated seek/resync (ms). */
  seekReadyTimeoutMs?: number;
  /** Returns whether the underlying video MSE/Shaka player is currently buffering. */
  isVideoBuffering?: () => boolean;
  /** Invoked whenever synchronization status or snapshot changes. */
  onSnapshot?: (snapshot: SyncSnapshot) => void;
  /** Injectable clock for deterministic testing. */
  now?: () => number;
}

const DEFAULT_POLL_INTERVAL_MS = 150;
const DEFAULT_SEEK_READY_TIMEOUT_MS = 2_500;
const HAVE_METADATA = 1;
const HAVE_CURRENT_DATA = 2;
const HAVE_FUTURE_DATA = 3;

/**
 * Waits until [media] has finished seeking and has enough data to present the target frame
 * (`HAVE_FUTURE_DATA` or `canplay`), bounded by [timeoutMs] and cancellable via [isCurrent].
 */
function waitForMediaSeekReady(
  media: HTMLMediaElement,
  isCurrent: () => boolean,
  timeoutMs: number,
  targetTime?: number,
): Promise<void> {
  const readyNow =
    !media.seeking &&
    media.readyState >= HAVE_FUTURE_DATA &&
    (targetTime === undefined || Math.abs(media.currentTime - targetTime) <= 0.25);

  if (readyNow) return Promise.resolve();

  return new Promise<void>((resolve) => {
    let settled = false;
    let seekCompleted = !media.seeking;

    const cleanup = () => {
      clearTimeout(timer);
      media.removeEventListener('seeked', onSeeked);
      media.removeEventListener('canplay', onCanPlay);
      media.removeEventListener('canplaythrough', onCanPlay);
      media.removeEventListener('loadeddata', onCanPlay);
      media.removeEventListener('error', finish);
    };

    const finish = () => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve();
    };

    const check = () => {
      if (!isCurrent()) {
        finish();
        return;
      }
      if (seekCompleted && !media.seeking && media.readyState >= HAVE_FUTURE_DATA) {
        finish();
      }
    };

    const onSeeked = () => {
      seekCompleted = true;
      check();
    };

    const onCanPlay = () => {
      check();
    };

    const timer = setTimeout(finish, timeoutMs);
    media.addEventListener('seeked', onSeeked);
    media.addEventListener('canplay', onCanPlay);
    media.addEventListener('canplaythrough', onCanPlay);
    media.addEventListener('loadeddata', onCanPlay);
    media.addEventListener('error', finish, { once: true });
    check();
  });
}

function clampAudioTime(seconds: number, audio: HTMLAudioElement): number {
  const safe = Number.isFinite(seconds) ? Math.max(0, seconds) : 0;
  if (Number.isFinite(audio.duration) && audio.duration > 0) {
    return Math.min(safe, audio.duration);
  }
  return safe;
}

/**
 * Centralized Single Source of Playback Truth for audio + official music video synchronization.
 *
 * Guarantees:
 * - Audio timeline + verified track-video offset (`syncOffsetSec`) is the sole timeline authority.
 * - Audio-to-video switching reads the live audio timestamp AFTER video metadata loads, seeks
 *   video to the exact corresponding timestamp, waits until ready, and locks in together.
 * - Manual seeking pauses BOTH audio and video immediately, seeks BOTH to their exact target
 *   timestamps, waits for BOTH to become ready, and resumes BOTH together (or keeps both paused).
 * - Rapid consecutive seeks supersede prior in-flight seeks cleanly via a monotonic transaction ID
 *   while preserving the pre-seek play/pause intent.
 * - Continuous monitoring uses `requestVideoFrameCallback` (where supported) + `timeupdate` +
 *   interval fallback:
 *     * < 100ms drift: normal 1.0x playback
 *     * 100–250ms drift: gentle playbackRate correction (<= ±4%)
 *     * > 250ms drift: controlled seek / coordinated pause-and-resync with anti-loop cooldown
 * - Video is ALWAYS muted so overlapping audio is impossible.
 */
export class PlaybackSyncController {
  private audio: HTMLAudioElement | null = null;
  private video: HTMLVideoElement | null = null;
  private trackId: string | null = null;
  private videoId: string | null = null;
  private mode: SyncMode = 'artwork';
  private syncOffsetSec = 0;
  private syncStatus: SyncStatus = 'idle';
  private lastDriftMs = 0;

  private seekTx = 0;
  private inSeekTransaction = false;
  private pendingResumeAfterSeek = false;
  private internalPauseDepth = 0;
  private lastAutoSeekAt = 0;

  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private vfcHandle: number | null = null;
  private readonly pollIntervalMs: number;
  private readonly seekReadyTimeoutMs: number;
  private readonly isVideoBuffering: () => boolean;
  private readonly onSnapshot?: (snapshot: SyncSnapshot) => void;
  private readonly now: () => number;

  constructor(options: PlaybackSyncControllerOptions = {}) {
    this.pollIntervalMs = options.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;
    this.seekReadyTimeoutMs = options.seekReadyTimeoutMs ?? DEFAULT_SEEK_READY_TIMEOUT_MS;
    this.isVideoBuffering = options.isVideoBuffering ?? (() => false);
    this.onSnapshot = options.onSnapshot;
    this.now = options.now ?? (() => Date.now());
  }

  /** Binds the active audio and video elements for a track. */
  attach(params: {
    audio: HTMLAudioElement;
    video: HTMLVideoElement;
    trackId: string | null;
    videoId?: string | null;
    mode?: SyncMode;
    syncOffsetSec?: number;
  }): void {
    const audioChanged = this.audio !== params.audio;
    const videoChanged = this.video !== params.video;
    if (audioChanged) this.unbindAudio();
    if (videoChanged) this.unbindVideo();

    this.audio = params.audio;
    this.video = params.video;
    this.trackId = params.trackId;
    if (params.videoId !== undefined) this.videoId = params.videoId;
    if (params.mode !== undefined) this.mode = params.mode;
    if (params.syncOffsetSec !== undefined) {
      this.syncOffsetSec = Number.isFinite(params.syncOffsetSec) ? params.syncOffsetSec : 0;
    }

    if (audioChanged) this.bindAudio();
    if (videoChanged) this.bindVideo();
    this.video.muted = true;
    this.emitSnapshot();
  }

  /** Updates the active track / official video binding and verified sync offset. */
  setTrackContext(params: {
    trackId: string | null;
    videoId: string | null;
    syncOffsetSec?: number;
    mode?: SyncMode;
  }): void {
    const trackChanged = this.trackId !== params.trackId || this.videoId !== params.videoId;
    this.trackId = params.trackId;
    this.videoId = params.videoId;
    this.syncOffsetSec = Number.isFinite(params.syncOffsetSec) ? (params.syncOffsetSec ?? 0) : 0;
    if (params.mode !== undefined) this.mode = params.mode;
    if (trackChanged) {
      this.cancelPendingTransactions();
      this.lastAutoSeekAt = 0;
      this.lastDriftMs = 0;
      this.syncStatus = this.mode === 'video' ? 'syncing' : 'idle';
    }
    this.emitSnapshot();
  }

  /** Switches between artwork (audio-only) and active video mode without disturbing audio position. */
  setMode(mode: SyncMode): void {
    if (this.mode === mode) return;
    this.mode = mode;
    if (mode === 'artwork') {
      this.cancelPendingTransactions();
      this.stopMonitoring();
      if (this.video) {
        this.video.playbackRate = 1;
        if (!this.video.paused) this.video.pause();
      }
      this.lastDriftMs = 0;
      this.syncStatus = 'idle';
      this.emitSnapshot();
      return;
    }
    this.syncStatus = 'syncing';
    this.emitSnapshot();
  }

  /** Returns whether video mode is actively attached and ready to synchronize. */
  isVideoActive(): boolean {
    return (
      this.mode === 'video' &&
      this.audio !== null &&
      this.video !== null &&
      this.videoId !== null &&
      this.video.readyState >= HAVE_METADATA
    );
  }

  /** Returns the current single-source-of-truth synchronization snapshot. */
  getSnapshot(): SyncSnapshot {
    const audio = this.audio;
    const video = this.video;
    const audioTime = audio && Number.isFinite(audio.currentTime) ? audio.currentTime : 0;
    const videoTime = video && Number.isFinite(video.currentTime) ? video.currentTime : 0;
    const duration = audio && Number.isFinite(audio.duration) ? audio.duration : 0;
    let playbackState: SyncPlaybackState = 'idle';
    if (audio && this.trackId) {
      if (this.isVideoBuffering() || (this.mode === 'video' && video && video.readyState < HAVE_CURRENT_DATA)) {
        playbackState = 'buffering';
      } else {
        playbackState = audio.paused ? 'paused' : 'playing';
      }
    }
    return {
      trackId: this.trackId,
      videoId: this.videoId,
      mode: this.mode,
      playbackState,
      syncStatus: this.syncStatus,
      audioTime,
      videoTime,
      duration,
      syncOffsetSec: this.syncOffsetSec,
      driftMs: this.lastDriftMs,
    };
  }

  /**
   * Aligns a newly loaded or ready official video to the live audio timestamp.
   * Never uses a stale pre-load timestamp and never starts at 0 unless audio is at 0.
   */
  async alignVideoToAudio(): Promise<void> {
    const audio = this.audio;
    const video = this.video;
    if (!audio || !video || this.mode !== 'video' || !this.videoId) return;

    const tx = ++this.seekTx;
    const isCurrent = () => tx === this.seekTx && this.mode === 'video' && this.audio === audio && this.video === video;

    video.muted = true;
    video.playbackRate = audio.playbackRate;
    this.syncStatus = 'syncing';
    this.emitSnapshot();

    // Read the LIVE audio timestamp right now (after network load & metadata decode)
    const videoDur = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : null;
    const initialTarget = computeTargetVideoTime(audio.currentTime, this.syncOffsetSec, videoDur);

    if (this.isPastVideoEnd(audio.currentTime, videoDur)) {
      if (!video.paused) video.pause();
      if (videoDur !== null) {
        video.currentTime = Math.max(0, videoDur - 0.05);
      }
      this.syncStatus = 'synced';
      this.lastDriftMs = 0;
      this.startMonitoring();
      this.emitSnapshot();
      return;
    }

    if (Math.abs(video.currentTime - initialTarget) > 0.06) {
      if (!video.paused) video.pause();
      video.currentTime = initialTarget;
      await waitForMediaSeekReady(video, isCurrent, this.seekReadyTimeoutMs, initialTarget);
      if (!isCurrent()) return;
    }

    // Re-check live drift after video seek completed: if audio moved ahead while video buffered,
    // do a brief coordinated lock-in so both resume from the exact same frame.
    const liveTarget = computeTargetVideoTime(audio.currentTime, this.syncOffsetSec, videoDur);
    if (!audio.paused && Math.abs(video.currentTime - liveTarget) > 0.12) {
      await this.coordinatedLockAt(audio.currentTime, true, tx);
      if (!isCurrent()) return;
    } else if (!audio.paused) {
      if (video.paused && video.readyState >= HAVE_CURRENT_DATA) {
        await video.play().catch(() => {});
      }
    } else if (!video.paused) {
      video.pause();
    }

    if (!isCurrent()) return;
    this.lastAutoSeekAt = this.now();
    this.lastDriftMs = Math.round((video.currentTime - computeTargetVideoTime(audio.currentTime, this.syncOffsetSec, videoDur)) * 1000);
    this.syncStatus = Math.abs(this.lastDriftMs) <= 100 ? 'synced' : 'correcting';
    this.startMonitoring();
    this.emitSnapshot();
  }

  /**
   * Exact Seeking Synchronization:
   * 1. Immediately pauses BOTH audio and video.
   * 2. Seeks audio to exact target and video to exact corresponding timestamp (with verified offset).
   * 3. Waits until BOTH media elements are ready at their target positions.
   * 4. Resumes BOTH together if playback was active before seeking; keeps both paused otherwise.
   *
   * Safe under rapid consecutive seeks: earlier transactions are superseded cleanly while
   * preserving the original pre-seek playing/paused state.
   */
  async seekTo(targetAudioSec: number): Promise<void> {
    const audio = this.audio;
    if (!audio) return;

    const clampedAudio = clampAudioTime(targetAudioSec, audio);

    // Artwork mode (no active video): seek audio directly
    if (!this.isVideoActive() || !this.video) {
      audio.currentTime = clampedAudio;
      this.emitSnapshot();
      return;
    }

    const tx = ++this.seekTx;
    // Preserve play/pause intent from BEFORE the first seek in a rapid-seek burst
    if (!this.inSeekTransaction) {
      this.pendingResumeAfterSeek = !audio.paused;
    }
    this.inSeekTransaction = true;

    await this.coordinatedLockAt(clampedAudio, this.pendingResumeAfterSeek, tx);
  }

  /** Synchronized play: starts both audio and active video together. */
  async play(): Promise<void> {
    const audio = this.audio;
    if (!audio) return;
    if (this.inSeekTransaction) {
      this.pendingResumeAfterSeek = true;
      return;
    }
    await audio.play().catch(() => {});
    if (this.isVideoActive() && this.video) {
      this.video.muted = true;
      const videoDur = Number.isFinite(this.video.duration) && this.video.duration > 0 ? this.video.duration : null;
      if (!this.isPastVideoEnd(audio.currentTime, videoDur)) {
        const target = computeTargetVideoTime(audio.currentTime, this.syncOffsetSec, videoDur);
        if (Math.abs(this.video.currentTime - target) > 0.12) {
          this.video.currentTime = target;
        }
        await this.video.play().catch(() => {});
      }
      this.startMonitoring();
    }
    this.emitSnapshot();
  }

  /** Synchronized pause: pauses both audio and video immediately. */
  pause(): void {
    if (this.inSeekTransaction) {
      this.pendingResumeAfterSeek = false;
    }
    if (this.audio && !this.audio.paused) this.audio.pause();
    if (this.video && !this.video.paused) this.video.pause();
    this.emitSnapshot();
  }

  /** Starts continuous frame-accurate synchronization monitoring. */
  startMonitoring(): void {
    if (this.mode !== 'video' || !this.audio || !this.video) return;
    if (this.pollTimer === null) {
      this.pollTimer = setInterval(() => this.syncTick(false), this.pollIntervalMs);
    }
    this.scheduleVideoFrameCallback();
  }

  /** Stops continuous monitoring timers & frame callbacks. */
  stopMonitoring(): void {
    if (this.pollTimer !== null) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
    if (this.vfcHandle !== null && this.video && 'cancelVideoFrameCallback' in this.video) {
      try {
        this.video.cancelVideoFrameCallback(this.vfcHandle);
      } catch {
        // Ignore
      }
      this.vfcHandle = null;
    }
  }

  /** Detaches all listeners and stops monitoring cleanly. */
  destroy(): void {
    this.cancelPendingTransactions();
    this.stopMonitoring();
    this.unbindAudio();
    this.unbindVideo();
    this.audio = null;
    this.video = null;
    this.trackId = null;
    this.videoId = null;
    this.mode = 'artwork';
    this.syncStatus = 'idle';
    this.lastDriftMs = 0;
  }

  /** Runs a single continuous synchronization tick (exposed for deterministic testing). */
  syncTick(forceSeek = false): void {
    const audio = this.audio;
    const video = this.video;
    if (this.inSeekTransaction) return;
    if (!audio || !video || this.mode !== 'video' || !this.videoId || video.readyState < HAVE_METADATA) {
      if (video && !video.paused) video.pause();
      return;
    }

    if (!video.muted) video.muted = true;

    const videoDur = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : null;
    if (this.isPastVideoEnd(audio.currentTime, videoDur)) {
      if (!video.paused) video.pause();
      this.lastDriftMs = 0;
      this.syncStatus = 'synced';
      this.emitSnapshot();
      return;
    }

    const buffering = this.isVideoBuffering() || video.readyState < HAVE_FUTURE_DATA;
    const nowMs = this.now();
    const adjustment = computeSyncAdjustment({
      audioTime: audio.currentTime,
      videoTime: video.currentTime,
      audioRate: audio.playbackRate,
      audioPaused: audio.paused,
      videoReady: video.readyState >= HAVE_FUTURE_DATA,
      isBuffering: buffering,
      nowMs,
      lastSeekAtMs: this.lastAutoSeekAt,
      forceSeek,
      syncOffsetSec: this.syncOffsetSec,
      videoDurationSec: videoDur,
    });

    this.lastDriftMs = Math.round(adjustment.driftSec * 1000);

    if (adjustment.action === 'resync' && adjustment.targetTime !== undefined) {
      // Severe drift (> 600ms): perform coordinated pause-and-resync so audio doesn't race ahead
      this.lastAutoSeekAt = nowMs;
      this.syncStatus = 'resyncing';
      this.emitSnapshot();
      const tx = ++this.seekTx;
      const shouldResume = !audio.paused;
      this.inSeekTransaction = true;
      this.pendingResumeAfterSeek = shouldResume;
      void this.coordinatedLockAt(audio.currentTime, shouldResume, tx);
      return;
    }

    if (adjustment.action === 'seek' && adjustment.targetTime !== undefined) {
      video.currentTime = adjustment.targetTime;
      if (!forceSeek) this.lastAutoSeekAt = nowMs;
      this.syncStatus = 'resyncing';
    } else if (adjustment.action === 'nudge') {
      this.syncStatus = 'correcting';
    } else if (buffering) {
      this.syncStatus = 'buffering';
    } else {
      this.syncStatus = 'synced';
    }

    if (Math.abs(video.playbackRate - adjustment.playbackRate) > 0.001) {
      video.playbackRate = adjustment.playbackRate;
    }

    if (audio.paused && !video.paused) {
      video.pause();
    } else if (!audio.paused && video.paused && video.readyState >= HAVE_CURRENT_DATA) {
      void video.play().catch(() => {});
    }

    this.emitSnapshot();
  }

  // ---- Internal coordinated lock-in & event bindings ---------------------------------------

  private async coordinatedLockAt(targetAudioSec: number, shouldResume: boolean, tx: number): Promise<void> {
    const audio = this.audio;
    const video = this.video;
    if (!audio || !video) {
      this.inSeekTransaction = false;
      return;
    }
    const isCurrent = () => tx === this.seekTx && this.audio === audio && this.video === video && this.mode === 'video';

    this.syncStatus = 'syncing';
    this.emitSnapshot();

    // 1. Pause BOTH audio and video immediately
    this.internalPauseDepth++;
    try {
      if (!audio.paused) audio.pause();
      if (!video.paused) video.pause();
    } finally {
      this.internalPauseDepth--;
    }

    video.muted = true;
    video.playbackRate = audio.playbackRate;

    // 2. Seek BOTH to their exact corresponding timestamps
    const clampedAudio = clampAudioTime(targetAudioSec, audio);
    const videoDur = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : null;
    const pastEnd = this.isPastVideoEnd(clampedAudio, videoDur);
    const targetVideo = computeTargetVideoTime(clampedAudio, this.syncOffsetSec, videoDur);

    audio.currentTime = clampedAudio;
    if (video.readyState >= HAVE_METADATA) {
      video.currentTime = targetVideo;
    }

    // 3. Wait until BOTH media elements are ready at their target positions
    const waits: Promise<void>[] = [
      waitForMediaSeekReady(audio, isCurrent, this.seekReadyTimeoutMs, clampedAudio),
    ];
    if (video.readyState >= HAVE_METADATA) {
      waits.push(waitForMediaSeekReady(video, isCurrent, this.seekReadyTimeoutMs, targetVideo));
    }
    await Promise.all(waits);

    if (!isCurrent()) return;

    // 4. Final micro-alignment check before resuming
    const finalTargetVideo = computeTargetVideoTime(audio.currentTime, this.syncOffsetSec, videoDur);
    if (video.readyState >= HAVE_METADATA && Math.abs(video.currentTime - finalTargetVideo) > 0.05) {
      video.currentTime = finalTargetVideo;
    }

    this.inSeekTransaction = false;
    this.lastAutoSeekAt = this.now();
    this.lastDriftMs = Math.round((video.currentTime - finalTargetVideo) * 1000);
    this.syncStatus = 'synced';

    // 5. Resume BOTH together if playback was active; keep BOTH paused if it was paused
    if (shouldResume) {
      const plays: Promise<unknown>[] = [audio.play().catch(() => {})];
      if (!pastEnd && video.readyState >= HAVE_CURRENT_DATA) {
        plays.push(video.play().catch(() => {}));
      }
      await Promise.all(plays);
    } else {
      if (!audio.paused) audio.pause();
      if (!video.paused) video.pause();
    }

    if (isCurrent()) {
      this.startMonitoring();
      this.emitSnapshot();
    }
  }

  private cancelPendingTransactions(): void {
    this.seekTx++;
    this.inSeekTransaction = false;
    this.pendingResumeAfterSeek = false;
  }

  private isPastVideoEnd(audioTime: number, videoDur: number | null): boolean {
    if (videoDur === null || videoDur <= 0) return false;
    return audioTime + this.syncOffsetSec >= videoDur - 0.15;
  }

  private scheduleVideoFrameCallback(): void {
    const video = this.video;
    if (!video || this.vfcHandle !== null || !('requestVideoFrameCallback' in video)) return;
    const onFrame: VideoFrameRequestCallback = () => {
      this.vfcHandle = null;
      if (this.mode !== 'video' || this.video !== video) return;
      this.syncTick(false);
      this.scheduleVideoFrameCallback();
    };
    try {
      this.vfcHandle = video.requestVideoFrameCallback(onFrame);
    } catch {
      this.vfcHandle = null;
    }
  }

  private readonly onAudioPlay = () => {
    if (this.inSeekTransaction) return;
    this.syncTick(false);
  };

  private readonly onAudioPause = () => {
    if (this.internalPauseDepth > 0 || this.inSeekTransaction) return;
    if (this.video && !this.video.paused) this.video.pause();
    this.emitSnapshot();
  };

  private readonly onAudioRateChange = () => {
    if (this.inSeekTransaction) return;
    this.syncTick(false);
  };

  private readonly onAudioTimeUpdate = () => {
    if (this.inSeekTransaction) return;
    this.syncTick(false);
  };

  private readonly onAudioSeeking = () => {
    if (this.inSeekTransaction) return;
    // External seek on <audio>: pause video immediately so it NEVER continues playing from an old timestamp
    if (this.video && !this.video.paused) this.video.pause();
    this.syncStatus = 'syncing';
    this.emitSnapshot();
  };

  private readonly onAudioSeeked = () => {
    if (this.inSeekTransaction) return;
    if (this.isVideoActive()) {
      void this.alignVideoToAudio();
    }
  };

  private readonly onVideoCanPlay = () => {
    if (this.inSeekTransaction) return;
    if (this.mode === 'video') this.syncTick(false);
  };

  private readonly onVideoWaiting = () => {
    if (this.inSeekTransaction) return;
    if (this.mode === 'video') {
      this.syncStatus = 'buffering';
      this.emitSnapshot();
    }
  };

  private bindAudio(): void {
    if (!this.audio) return;
    this.audio.addEventListener('play', this.onAudioPlay);
    this.audio.addEventListener('pause', this.onAudioPause);
    this.audio.addEventListener('ratechange', this.onAudioRateChange);
    this.audio.addEventListener('timeupdate', this.onAudioTimeUpdate);
    this.audio.addEventListener('seeking', this.onAudioSeeking);
    this.audio.addEventListener('seeked', this.onAudioSeeked);
  }

  private unbindAudio(): void {
    if (!this.audio) return;
    this.audio.removeEventListener('play', this.onAudioPlay);
    this.audio.removeEventListener('pause', this.onAudioPause);
    this.audio.removeEventListener('ratechange', this.onAudioRateChange);
    this.audio.removeEventListener('timeupdate', this.onAudioTimeUpdate);
    this.audio.removeEventListener('seeking', this.onAudioSeeking);
    this.audio.removeEventListener('seeked', this.onAudioSeeked);
  }

  private bindVideo(): void {
    if (!this.video) return;
    this.video.addEventListener('canplay', this.onVideoCanPlay);
    this.video.addEventListener('waiting', this.onVideoWaiting);
  }

  private unbindVideo(): void {
    if (!this.video) return;
    this.video.removeEventListener('canplay', this.onVideoCanPlay);
    this.video.removeEventListener('waiting', this.onVideoWaiting);
  }

  private emitSnapshot(): void {
    this.onSnapshot?.(this.getSnapshot());
  }
}
