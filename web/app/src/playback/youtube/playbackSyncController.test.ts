// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clearVerifiedSyncOffsets,
  getVerifiedSyncOffset,
  setVerifiedSyncOffset,
} from '@/data/video/musicVideoDiscovery';
import { PlaybackSyncController, type SyncSnapshot } from './playbackSyncController';
import {
  AV_SYNC_DEADZONE_SEC,
  AV_SYNC_MAX_RATE_NUDGE,
  AV_SYNC_SEEK_THRESHOLD_SEC,
  computeSyncAdjustment,
  computeTargetVideoTime,
} from './videoPerformance';

interface FakeMediaControls {
  element: HTMLAudioElement | HTMLVideoElement;
  setReadyState: (rs: number) => void;
  setSeeking: (seeking: boolean) => void;
  setDuration: (dur: number) => void;
  completeSeek: () => void;
  playSpy: ReturnType<typeof vi.fn>;
  pauseSpy: ReturnType<typeof vi.fn>;
  eventLog: string[];
}

/**
 * Deterministic mock HTMLMediaElement that accurately models paused, currentTime,
 * seeking, readyState, playbackRate, muted, play(), pause(), and async seeked/canplay
 * completion so every race condition (rapid seeks, buffering, async ready) can be tested.
 */
function createFakeMedia(
  kind: 'audio' | 'video',
  opts: { duration?: number; initialTime?: number; asyncSeek?: boolean; paused?: boolean } = {},
): FakeMediaControls {
  const el = document.createElement(kind);
  let _paused = opts.paused ?? true;
  let _time = opts.initialTime ?? 0;
  let _duration = opts.duration ?? 240;
  let _readyState = 4; // HAVE_ENOUGH_DATA
  let _seeking = false;
  let _playbackRate = 1;
  let _muted = kind === 'video';
  const eventLog: string[] = [];

  Object.defineProperties(el, {
    paused: {
      configurable: true,
      get: () => _paused,
    },
    duration: {
      configurable: true,
      get: () => _duration,
    },
    readyState: {
      configurable: true,
      get: () => _readyState,
    },
    seeking: {
      configurable: true,
      get: () => _seeking,
    },
    playbackRate: {
      configurable: true,
      get: () => _playbackRate,
      set: (v: number) => {
        _playbackRate = v;
      },
    },
    muted: {
      configurable: true,
      get: () => _muted,
      set: (v: boolean) => {
        _muted = Boolean(v);
      },
    },
    currentTime: {
      configurable: true,
      get: () => _time,
      set: (v: number) => {
        _time = v;
        eventLog.push(`${kind}:seek(${v.toFixed(2)})`);
        if (opts.asyncSeek) {
          _seeking = true;
          _readyState = 1; // HAVE_METADATA
          el.dispatchEvent(new Event('seeking'));
        } else {
          _seeking = false;
          el.dispatchEvent(new Event('seeking'));
          el.dispatchEvent(new Event('seeked'));
        }
      },
    },
  });

  const playSpy = vi.fn(async () => {
    _paused = false;
    eventLog.push(`${kind}:play@${_time.toFixed(2)}`);
    el.dispatchEvent(new Event('play'));
  });

  const pauseSpy = vi.fn(() => {
    _paused = true;
    eventLog.push(`${kind}:pause@${_time.toFixed(2)}`);
    el.dispatchEvent(new Event('pause'));
  });

  el.play = playSpy as unknown as HTMLMediaElement['play'];
  el.pause = pauseSpy;

  return {
    element: el,
    setReadyState: (rs: number) => {
      _readyState = rs;
    },
    setSeeking: (s: boolean) => {
      _seeking = s;
    },
    setDuration: (d: number) => {
      _duration = d;
    },
    completeSeek: () => {
      _seeking = false;
      _readyState = 4; // HAVE_ENOUGH_DATA
      el.dispatchEvent(new Event('seeked'));
      el.dispatchEvent(new Event('canplay'));
    },
    playSpy,
    pauseSpy,
    eventLog,
  };
}

describe('PlaybackSyncController — Frame-Accurate Audio/Video Synchronization', () => {
  beforeEach(() => {
    clearVerifiedSyncOffsets();
  });

  afterEach(() => {
    clearVerifiedSyncOffsets();
    vi.restoreAllMocks();
  });

  it('Scenario 1: starts audio at 00:00 and switches to video aligned at 00:00', async () => {
    const audio = createFakeMedia('audio', { initialTime: 0, paused: false });
    const video = createFakeMedia('video', { initialTime: 0, paused: true });
    const controller = new PlaybackSyncController({ seekReadyTimeoutMs: 200 });

    controller.attach({
      audio: audio.element as HTMLAudioElement,
      video: video.element as HTMLVideoElement,
      trackId: 'track-1',
      videoId: 'mv-1',
      mode: 'video',
    });

    await controller.alignVideoToAudio();

    expect(video.element.currentTime).toBeCloseTo(0, 2);
    expect(video.element.paused).toBe(false);
    expect(video.element.muted).toBe(true);
    expect(controller.getSnapshot().syncStatus).toBe('synced');
    controller.destroy();
  });

  it('Scenario 2: switches to video at 01:25 (85s) and aligns to LIVE timestamp even if audio advances while loading', async () => {
    const audio = createFakeMedia('audio', { initialTime: 85, paused: false });
    // Simulate video element freshly loaded at 00:00 before alignment
    const video = createFakeMedia('video', { initialTime: 0, paused: true, asyncSeek: true });
    const controller = new PlaybackSyncController({ seekReadyTimeoutMs: 500 });

    controller.attach({
      audio: audio.element as HTMLAudioElement,
      video: video.element as HTMLVideoElement,
      trackId: 'track-2',
      videoId: 'mv-2',
      mode: 'video',
    });

    const alignPromise = controller.alignVideoToAudio();
    // Video was commanded to seek to 85s (never stayed at 0)
    expect(video.element.currentTime).toBeCloseTo(85, 2);
    // Simulate video finishing its seek to 85s
    video.completeSeek();
    await alignPromise;

    expect(video.element.currentTime).toBeCloseTo(85, 2);
    expect(video.element.paused).toBe(false);
    expect(video.element.muted).toBe(true);
    controller.destroy();
  });

  it('Scenarios 3 & 4: seeking forward to 02:35 (155s) and backward to 00:45 (45s) pauses both, waits until both ready, and resumes both together', async () => {
    const audio = createFakeMedia('audio', { initialTime: 60, paused: false, asyncSeek: true });
    const video = createFakeMedia('video', { initialTime: 60, paused: false, asyncSeek: true });
    const controller = new PlaybackSyncController({ seekReadyTimeoutMs: 500 });

    controller.attach({
      audio: audio.element as HTMLAudioElement,
      video: video.element as HTMLVideoElement,
      trackId: 'track-3',
      videoId: 'mv-3',
      mode: 'video',
    });

    // Seek forward to 02:35 (155s)
    const forwardSeek = controller.seekTo(155);

    // Immediately after calling seekTo: BOTH must be paused and seeked to 155s
    expect(audio.element.paused).toBe(true);
    expect(video.element.paused).toBe(true);
    expect(audio.element.currentTime).toBe(155);
    expect(video.element.currentTime).toBe(155);

    // Complete audio seek first -> neither must resume while video is still seeking!
    audio.completeSeek();
    await Promise.resolve();
    expect(audio.element.paused).toBe(true);
    expect(video.element.paused).toBe(true);

    // Complete video seek -> BOTH resume together at 155s!
    video.completeSeek();
    await forwardSeek;

    expect(audio.element.paused).toBe(false);
    expect(video.element.paused).toBe(false);
    expect(audio.element.currentTime).toBe(155);
    expect(video.element.currentTime).toBe(155);

    // Now seek backward to 00:45 (45s)
    const backwardSeek = controller.seekTo(45);
    expect(audio.element.paused).toBe(true);
    expect(video.element.paused).toBe(true);
    expect(audio.element.currentTime).toBe(45);
    expect(video.element.currentTime).toBe(45);

    audio.completeSeek();
    video.completeSeek();
    await backwardSeek;

    expect(audio.element.paused).toBe(false);
    expect(video.element.paused).toBe(false);
    expect(audio.element.currentTime).toBe(45);
    expect(video.element.currentTime).toBe(45);
    controller.destroy();
  });

  it('Scenario 5: pause pauses both immediately; seeking while paused keeps both paused at target; resume starts both together', async () => {
    const audio = createFakeMedia('audio', { initialTime: 50, paused: false });
    const video = createFakeMedia('video', { initialTime: 50, paused: false });
    const controller = new PlaybackSyncController({ seekReadyTimeoutMs: 200 });

    controller.attach({
      audio: audio.element as HTMLAudioElement,
      video: video.element as HTMLVideoElement,
      trackId: 'track-5',
      videoId: 'mv-5',
      mode: 'video',
    });

    controller.pause();
    expect(audio.element.paused).toBe(true);
    expect(video.element.paused).toBe(true);

    await controller.seekTo(120);
    expect(audio.element.currentTime).toBe(120);
    expect(video.element.currentTime).toBe(120);
    // Must stay paused because playback was paused before seeking
    expect(audio.element.paused).toBe(true);
    expect(video.element.paused).toBe(true);

    await controller.play();
    expect(audio.element.paused).toBe(false);
    expect(video.element.paused).toBe(false);
    controller.destroy();
  });

  it('Scenario 6: rapidly seeking multiple times supersedes earlier seeks cleanly and preserves playing state', async () => {
    const audio = createFakeMedia('audio', { initialTime: 10, paused: false, asyncSeek: true });
    const video = createFakeMedia('video', { initialTime: 10, paused: false, asyncSeek: true });
    const controller = new PlaybackSyncController({ seekReadyTimeoutMs: 500 });

    controller.attach({
      audio: audio.element as HTMLAudioElement,
      video: video.element as HTMLVideoElement,
      trackId: 'track-6',
      videoId: 'mv-6',
      mode: 'video',
    });

    // Rapid burst: 30s -> 90s -> 155s -> 45s without waiting for intermediate seeks to finish
    const p1 = controller.seekTo(30);
    const p2 = controller.seekTo(90);
    const p3 = controller.seekTo(155);
    const p4 = controller.seekTo(45);

    expect(audio.element.currentTime).toBe(45);
    expect(video.element.currentTime).toBe(45);
    expect(audio.element.paused).toBe(true);
    expect(video.element.paused).toBe(true);

    audio.completeSeek();
    video.completeSeek();
    await Promise.all([p1, p2, p3, p4]);

    // Both settle at final target (45s) and resume playing (original pre-burst state)
    expect(audio.element.currentTime).toBe(45);
    expect(video.element.currentTime).toBe(45);
    expect(audio.element.paused).toBe(false);
    expect(video.element.paused).toBe(false);
    controller.destroy();
  });

  it('Scenario 7: switching between audio and video repeatedly preserves exact position and prevents overlapping audio', async () => {
    const audio = createFakeMedia('audio', { initialTime: 72, paused: false });
    const video = createFakeMedia('video', { initialTime: 0, paused: true });
    const controller = new PlaybackSyncController({ seekReadyTimeoutMs: 200 });

    controller.attach({
      audio: audio.element as HTMLAudioElement,
      video: video.element as HTMLVideoElement,
      trackId: 'track-7',
      videoId: 'mv-7',
      mode: 'video',
    });

    await controller.alignVideoToAudio();
    expect(video.element.currentTime).toBe(72);
    expect(video.element.muted).toBe(true);
    expect(video.element.paused).toBe(false);

    // Switch back to artwork (audio-only): video stops immediately, audio continues uninterrupted
    controller.setMode('artwork');
    expect(video.element.paused).toBe(true);
    expect(audio.element.paused).toBe(false);
    expect(audio.element.currentTime).toBe(72);

    // Audio advances to 105s while in artwork mode, then user switches back to video
    audio.element.currentTime = 105;
    controller.setMode('video');
    await controller.alignVideoToAudio();
    expect(video.element.currentTime).toBe(105);
    expect(video.element.paused).toBe(false);
    expect(video.element.muted).toBe(true);
    controller.destroy();
  });

  it('Scenario 8 & 9: skipping tracks resets context cleanly and verified intro/outro offsets align accurately', async () => {
    // Verify offset registry defaults to 0 (never invents offsets) and stores confirmed offsets
    expect(getVerifiedSyncOffset('track-intro', 'mv-intro')).toBe(0);
    setVerifiedSyncOffset('track-intro', 'mv-intro', 3);
    expect(getVerifiedSyncOffset('track-intro', 'mv-intro')).toBe(3);

    const audio = createFakeMedia('audio', { initialTime: 30, duration: 220, paused: false });
    const video = createFakeMedia('video', { initialTime: 0, duration: 228, paused: true });
    const controller = new PlaybackSyncController({ seekReadyTimeoutMs: 200 });

    controller.attach({
      audio: audio.element as HTMLAudioElement,
      video: video.element as HTMLVideoElement,
      trackId: 'track-intro',
      videoId: 'mv-intro',
      mode: 'video',
      syncOffsetSec: getVerifiedSyncOffset('track-intro', 'mv-intro'),
    });

    await controller.alignVideoToAudio();
    // Audio at 00:30 + verified +3s intro offset -> Video at 00:33
    expect(video.element.currentTime).toBe(33);

    // Seek audio to 02:35 (155s) -> Video moves to 02:38 (158s)
    await controller.seekTo(155);
    expect(audio.element.currentTime).toBe(155);
    expect(video.element.currentTime).toBe(158);

    // Test shorter official video than audio: holds cleanly at end without error
    video.setDuration(190);
    await controller.seekTo(195);
    expect(audio.element.currentTime).toBe(195);
    expect(audio.element.paused).toBe(false);
    expect(video.element.paused).toBe(true);

    // Skip to next song: resets track context & offset cleanly
    controller.setTrackContext({
      trackId: 'track-next',
      videoId: 'mv-next',
      syncOffsetSec: 0,
      mode: 'artwork',
    });
    expect(controller.getSnapshot().trackId).toBe('track-next');
    expect(controller.getSnapshot().syncOffsetSec).toBe(0);
    controller.destroy();
  });

  it('Scenarios 10 & 11: continuous drift policy (<100ms normal, 100-250ms rate nudge, >250ms resync) & buffering safety', () => {
    expect(AV_SYNC_DEADZONE_SEC).toBe(0.1);
    expect(AV_SYNC_SEEK_THRESHOLD_SEC).toBe(0.25);

    // 70ms drift (< 100ms) -> normal 1.0x playback
    const withinDeadzone = computeSyncAdjustment({
      audioTime: 60,
      videoTime: 60.07,
      audioRate: 1,
      audioPaused: false,
      videoReady: true,
      isBuffering: false,
      nowMs: 10_000,
      lastSeekAtMs: 0,
    });
    expect(withinDeadzone.action).toBe('none');
    expect(withinDeadzone.playbackRate).toBe(1);

    // 180ms drift (100-250ms) -> gentle playbackRate correction
    const moderate = computeSyncAdjustment({
      audioTime: 60,
      videoTime: 60.18,
      audioRate: 1,
      audioPaused: false,
      videoReady: true,
      isBuffering: false,
      nowMs: 10_000,
      lastSeekAtMs: 0,
    });
    expect(moderate.action).toBe('nudge');
    expect(moderate.playbackRate).toBeLessThan(1);
    expect(Math.abs(moderate.playbackRate - 1)).toBeLessThanOrEqual(AV_SYNC_MAX_RATE_NUDGE);

    // 320ms drift (> 250ms) -> controlled seek
    const large = computeSyncAdjustment({
      audioTime: 60,
      videoTime: 59.68,
      audioRate: 1,
      audioPaused: false,
      videoReady: true,
      isBuffering: false,
      nowMs: 10_000,
      lastSeekAtMs: 0,
    });
    expect(large.action).toBe('seek');
    expect(large.targetTime).toBe(60);

    // 900ms severe drift -> coordinated pause-and-resync
    const severe = computeSyncAdjustment({
      audioTime: 60,
      videoTime: 59.1,
      audioRate: 1,
      audioPaused: false,
      videoReady: true,
      isBuffering: false,
      nowMs: 10_000,
      lastSeekAtMs: 0,
    });
    expect(severe.action).toBe('resync');
    expect(severe.targetTime).toBe(60);

    // Cooldown prevents repeated seek loops
    const inCooldown = computeSyncAdjustment({
      audioTime: 60,
      videoTime: 59.6,
      audioRate: 1,
      audioPaused: false,
      videoReady: true,
      isBuffering: false,
      nowMs: 10_500,
      lastSeekAtMs: 10_000,
    });
    expect(inCooldown.action).toBe('nudge');

    // Buffering suppresses seek loops until video is ready again
    const buffering = computeSyncAdjustment({
      audioTime: 60,
      videoTime: 58.5,
      audioRate: 1,
      audioPaused: false,
      videoReady: true,
      isBuffering: true,
      nowMs: 15_000,
      lastSeekAtMs: 0,
    });
    expect(buffering.action).toBe('none');

    // Verified offset math clamps cleanly
    expect(computeTargetVideoTime(30, 3, 220)).toBe(33);
    expect(computeTargetVideoTime(219, 3, 220)).toBeCloseTo(219.95, 2);
  });

  it('pauses video immediately on external audio seeking event and emits single-source-of-truth snapshots', async () => {
    const audio = createFakeMedia('audio', { initialTime: 40, paused: false, asyncSeek: true });
    const video = createFakeMedia('video', { initialTime: 40, paused: false });
    const snapshots: SyncSnapshot[] = [];
    const controller = new PlaybackSyncController({
      seekReadyTimeoutMs: 200,
      onSnapshot: (s) => snapshots.push(s),
    });

    controller.attach({
      audio: audio.element as HTMLAudioElement,
      video: video.element as HTMLVideoElement,
      trackId: 'track-ext',
      videoId: 'mv-ext',
      mode: 'video',
    });

    // External seek directly on <audio> (e.g. OS MediaSession)
    audio.element.currentTime = 110;
    // Video MUST pause immediately on audio 'seeking' so it never keeps playing from 40s
    expect(video.element.paused).toBe(true);
    expect(snapshots[snapshots.length - 1]?.syncStatus).toBe('syncing');

    audio.completeSeek();
    await new Promise((r) => setTimeout(r, 10));

    expect(video.element.currentTime).toBe(110);
    expect(video.element.paused).toBe(false);
    controller.destroy();
  });
});
