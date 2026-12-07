// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AdaptiveAbrController,
  AV_SYNC_MAX_RATE_NUDGE,
  chooseOptimalCodecLadder,
  computeBufferProfile,
  computeSyncAdjustment,
  detectCodecFamily,
  normalizeSourceFps,
  probeDeviceVideoCapabilities,
  resetCapabilityCacheForTests,
  standardQualityTier,
  VideoDiagnosticsMonitor,
  type DeviceVideoCapabilities,
  type StandardQualityTier,
  type VideoRenditionInfo,
} from './videoPerformance';
import { VideoQuality } from '@/shell/VideoQuality';
import { FullScreenPlayer } from '@/shell/FullScreenPlayer';
import { getVideoElement, resetVideoForTrack, setVideoQuality, useVideo } from '@/state/video';
import { usePlayer } from '@/state/player';
import { useUi } from '@/state/ui';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ALL_TIERS: StandardQualityTier[] = [360, 480, 720, 1080, 1440, 2160];

function mockCapabilities(opts: {
  maxSmoothHeight: StandardQualityTier;
  maxSmoothFps: number;
  hwVp9?: boolean;
  hwAv1?: boolean;
  hwHevc?: boolean;
  isMobile?: boolean;
}): DeviceVideoCapabilities {
  const mk = (
    family: 'av01' | 'vp9' | 'hevc' | 'avc1',
    supported: boolean,
    hw: boolean,
    maxH: StandardQualityTier | 0,
    maxFps: number,
  ) => {
    const smoothMatrix: Record<string, boolean> = {};
    for (const h of [720, 1080, 1440, 2160] as StandardQualityTier[]) {
      for (const fps of [30, 60, 120]) {
        if (supported && h <= maxH && fps <= maxFps && (h < 1440 || hw)) {
          smoothMatrix[`${h}@${fps}`] = true;
        }
      }
    }
    return { family, supported, hardwareAccelerated: hw, maxSmoothHeight: maxH, maxSmoothFps: maxFps, smoothMatrix };
  };

  const vp9Hw = opts.hwVp9 ?? true;
  const av1Hw = opts.hwAv1 ?? false;
  const hevcHw = opts.hwHevc ?? false;
  return {
    codecs: {
      vp9: mk('vp9', true, vp9Hw, vp9Hw ? opts.maxSmoothHeight : 1080, opts.maxSmoothFps),
      av01: mk('av01', av1Hw, av1Hw, av1Hw ? opts.maxSmoothHeight : 0, opts.maxSmoothFps),
      hevc: mk('hevc', hevcHw, hevcHw, hevcHw ? opts.maxSmoothHeight : 0, opts.maxSmoothFps),
      avc1: mk('avc1', true, true, Math.min(opts.maxSmoothHeight, 1080) as StandardQualityTier, Math.min(opts.maxSmoothFps, 60)),
    },
    preferredCodecs: vp9Hw ? ['vp9', 'avc1'] : ['avc1', 'vp9'],
    maxSmoothHeight: opts.maxSmoothHeight,
    maxSmoothFps: opts.maxSmoothFps,
    hardwareAccelerated: true,
    isMobile: opts.isMobile ?? false,
    displayRefreshRateHz: opts.maxSmoothFps >= 120 ? 120 : 60,
  };
}

describe('Video resolution, codec, and native frame-rate normalization', () => {
  it('maps both standard 16:9 and 2.39:1 cinemascope music videos to true quality tiers (360p..2160p 4K)', () => {
    expect(standardQualityTier(640, 360)).toBe(360);
    expect(standardQualityTier(854, 480)).toBe(480);
    expect(standardQualityTier(1280, 720)).toBe(720);
    expect(standardQualityTier(1920, 1080)).toBe(1080);
    expect(standardQualityTier(1920, 804)).toBe(1080); // 2.39:1 cinemascope Full HD
    expect(standardQualityTier(2560, 1440)).toBe(1440);
    expect(standardQualityTier(2560, 1072)).toBe(1440); // 2.39:1 cinemascope QHD
    expect(standardQualityTier(3840, 2160)).toBe(2160);
    expect(standardQualityTier(3840, 1608)).toBe(2160); // 2.39:1 cinemascope 4K music video!
  });

  it('respects original source FPS (24/25/30/50/60/120) and NEVER fabricates 120 FPS from 30/60 FPS', () => {
    expect(normalizeSourceFps(23.976)).toBe(24);
    expect(normalizeSourceFps(24)).toBe(24);
    expect(normalizeSourceFps(25)).toBe(25);
    expect(normalizeSourceFps(29.97)).toBe(30);
    expect(normalizeSourceFps(30)).toBe(30);
    expect(normalizeSourceFps(50)).toBe(50);
    expect(normalizeSourceFps(59.94)).toBe(60);
    expect(normalizeSourceFps(60)).toBe(60);
    expect(normalizeSourceFps(120)).toBe(120);
    expect(normalizeSourceFps(undefined)).toBe(30);
  });

  it('detects H.264, H.265/HEVC, VP9, and AV1 codec families accurately', () => {
    expect(detectCodecFamily('video/mp4; codecs="avc1.640028"')).toBe('avc1');
    expect(detectCodecFamily('video/mp4; codecs="hvc1.1.6.L153.B0"')).toBe('hevc');
    expect(detectCodecFamily('video/webm; codecs="vp09.00.51.08"')).toBe('vp9');
    expect(detectCodecFamily('video/mp4; codecs="av01.0.12M.08"')).toBe('av01');
  });

  it('probes MediaCapabilities API to detect hardware-accelerated 4K / 120 FPS vs software-only devices', async () => {
    resetCapabilityCacheForTests();
    const decodingInfo = vi.fn().mockImplementation(async (cfg: { video: { contentType: string; height: number; framerate: number } }) => {
      const isVp9 = cfg.video.contentType.includes('vp09');
      const isAvc = cfg.video.contentType.includes('avc1');
      if (isVp9) {
        return { supported: true, smooth: true, powerEfficient: true };
      }
      if (isAvc && cfg.video.height <= 1080 && cfg.video.framerate <= 60) {
        return { supported: true, smooth: true, powerEfficient: true };
      }
      return { supported: false, smooth: false, powerEfficient: false };
    });

    const prevCaps = navigator.mediaCapabilities;
    Object.defineProperty(navigator, 'mediaCapabilities', {
      configurable: true,
      value: { decodingInfo },
    });

    const caps = await probeDeviceVideoCapabilities();
    expect(caps.hardwareAccelerated).toBe(true);
    expect(caps.codecs.vp9.hardwareAccelerated).toBe(true);
    expect(caps.codecs.vp9.maxSmoothHeight).toBe(2160);
    expect(caps.codecs.vp9.maxSmoothFps).toBe(120);
    expect(caps.preferredCodecs[0]).toBe('vp9');

    Object.defineProperty(navigator, 'mediaCapabilities', { configurable: true, value: prevCaps });
    resetCapabilityCacheForTests();
  });

  it('chooses a unified HW-accelerated codec ladder (VP9 360p..2160p on 4K GPU, H.264 on H.264-only device)', () => {
    const renditions: VideoRenditionInfo[] = [
      { tier: 360, width: 640, height: 360, fps: 30, bitrate: 600_000, codec: 'avc1', codecFamily: 'avc1' },
      { tier: 720, width: 1280, height: 720, fps: 60, bitrate: 2_800_000, codec: 'avc1', codecFamily: 'avc1' },
      { tier: 1080, width: 1920, height: 1080, fps: 60, bitrate: 5_500_000, codec: 'avc1', codecFamily: 'avc1' },
      { tier: 360, width: 640, height: 360, fps: 30, bitrate: 500_000, codec: 'vp09', codecFamily: 'vp9' },
      { tier: 720, width: 1280, height: 720, fps: 60, bitrate: 2_400_000, codec: 'vp09', codecFamily: 'vp9' },
      { tier: 1080, width: 1920, height: 1080, fps: 60, bitrate: 4_800_000, codec: 'vp09', codecFamily: 'vp9' },
      { tier: 1440, width: 2560, height: 1440, fps: 60, bitrate: 12_000_000, codec: 'vp09', codecFamily: 'vp9' },
      { tier: 2160, width: 3840, height: 2160, fps: 120, bitrate: 28_000_000, codec: 'vp09', codecFamily: 'vp9' },
    ];

    const desktop4K120 = mockCapabilities({ maxSmoothHeight: 2160, maxSmoothFps: 120, hwVp9: true });
    expect(chooseOptimalCodecLadder(renditions, desktop4K120, null)).toBe('vp9');

    // Device WITHOUT HW VP9 (only H.264 hardware accelerated): chooses H.264 in Auto so it never drops frames on software 4K!
    const oldDevice = mockCapabilities({ maxSmoothHeight: 1080, maxSmoothFps: 60, hwVp9: false });
    expect(chooseOptimalCodecLadder(renditions, oldDevice, null)).toBe('avc1');

    // Manual 2160p pick still switches cleanly to VP9 because only VP9 carries 2160p
    expect(chooseOptimalCodecLadder(renditions, oldDevice, 2160)).toBe('vp9');
  });
});

describe('Network-aware Adaptive ABR, Buffer Profiles & Frame-Drop Protection', () => {
  it('handles stable high-speed internet (100 Mbps fiber): reaches 4K smoothly without downloading full video', () => {
    const abr = new AdaptiveAbrController(2160);
    const network = { bandwidthBps: 100_000_000, rttMs: 12, effectiveType: '4g', saveData: false };

    const initial = abr.pickInitialTier(ALL_TIERS, network);
    expect(initial).toBe(2160);

    // 4K buffer profile is bounded (never downloads entire long music video!)
    const buf = computeBufferProfile(network, 2160, false);
    expect(buf.bufferingGoal).toBeLessThanOrEqual(22);
    expect(buf.rebufferingGoal).toBeGreaterThanOrEqual(1.8);
    expect(buf.bufferBehind).toBeLessThanOrEqual(15);
  });

  it('handles average broadband (12 Mbps): starts at 1080p and upgrades gradually only when headroom & buffer hold', () => {
    const abr = new AdaptiveAbrController(2160);
    const initial = abr.pickInitialTier(ALL_TIERS, {
      bandwidthBps: 12_000_000,
      rttMs: 35,
      effectiveType: '4g',
      saveData: false,
    });
    expect(initial).toBe(1080);

    // Bandwidth improves to 25 Mbps -> first healthy sample holds, second healthy sample after cooldown upgrades +1 tier to 1440p (NOT jumping straight to 4K!)
    const s1 = abr.evaluate({
      nowMs: 15_000,
      availableTiers: ALL_TIERS,
      currentTier: 1080,
      bandwidthBps: 25_000_000,
      rttMs: 25,
      bufferAheadSec: 14,
      windowDroppedRatio: 0,
      windowFrames: 90,
      isBuffering: false,
      saveData: false,
      manualLocked: false,
    });
    expect(s1.reason).toBe('hold');

    const s2 = abr.evaluate({
      nowMs: 17_000,
      availableTiers: ALL_TIERS,
      currentTier: 1080,
      bandwidthBps: 25_000_000,
      rttMs: 25,
      bufferAheadSec: 16,
      windowDroppedRatio: 0,
      windowFrames: 90,
      isBuffering: false,
      saveData: false,
      manualLocked: false,
    });
    expect(s2.reason).toBe('upgrade');
    expect(s2.targetTier).toBe(1440);
  });

  it('handles slow internet (1.4 Mbps / 3G / mobile Save-Data) without forcing 1080p or 4K', () => {
    const abr = new AdaptiveAbrController(1440); // mobile cap
    const slow = abr.pickInitialTier(ALL_TIERS, {
      bandwidthBps: 1_400_000,
      rttMs: 260,
      effectiveType: '3g',
      saveData: false,
    });
    expect(slow).toBe(360);

    const saveData = abr.pickInitialTier(ALL_TIERS, {
      bandwidthBps: 40_000_000,
      rttMs: 40,
      effectiveType: '4g',
      saveData: true,
    });
    expect(saveData).toBe(480);
  });

  it('handles unstable fluctuating networks: downgrades BEFORE buffering and prevents rapid ping-pong oscillation', () => {
    const abr = new AdaptiveAbrController(2160);

    // Sudden congestion while playing 1440p -> low buffer (2.8s) + low bandwidth -> steps down BEFORE stall
    const down = abr.evaluate({
      nowMs: 10_000,
      availableTiers: ALL_TIERS,
      currentTier: 1440,
      bandwidthBps: 7_000_000,
      rttMs: 400,
      bufferAheadSec: 2.8,
      windowDroppedRatio: 0,
      windowFrames: 60,
      isBuffering: false,
      saveData: false,
      manualLocked: false,
    });
    expect(down.reason).toBe('downgrade-buffer');
    expect(down.targetTier).toBe(1080);

    // Brief 3-second bandwidth spike right after downgrade -> MUST NOT ping-pong back up during cooldown!
    const spike1 = abr.evaluate({
      nowMs: 13_000,
      availableTiers: ALL_TIERS,
      currentTier: 1080,
      bandwidthBps: 40_000_000,
      rttMs: 30,
      bufferAheadSec: 15,
      windowDroppedRatio: 0,
      windowFrames: 60,
      isBuffering: false,
      saveData: false,
      manualLocked: false,
    });
    const spike2 = abr.evaluate({
      nowMs: 15_000,
      availableTiers: ALL_TIERS,
      currentTier: 1080,
      bandwidthBps: 40_000_000,
      rttMs: 30,
      bufferAheadSec: 16,
      windowDroppedRatio: 0,
      windowFrames: 60,
      isBuffering: false,
      saveData: false,
      manualLocked: false,
    });
    expect(spike1.reason).toBe('hold');
    expect(spike2.reason).toBe('hold');
  });

  it('protects devices that drop frames at 4K: steps down and lowers Auto ceiling so 4K is never forced again', () => {
    const abr = new AdaptiveAbrController(2160);

    // High bandwidth (90 Mbps) BUT device drops 32% of 4K frames -> immediate decoder downgrade & ceiling locked at 1440p!
    const res = abr.evaluate({
      nowMs: 10_000,
      availableTiers: ALL_TIERS,
      currentTier: 2160,
      bandwidthBps: 90_000_000,
      rttMs: 15,
      bufferAheadSec: 18,
      windowDroppedRatio: 0.32,
      windowFrames: 90,
      isBuffering: false,
      saveData: false,
      manualLocked: false,
    });

    expect(res.reason).toBe('downgrade-framedrops');
    expect(res.targetTier).toBe(1440);
    expect(res.autoCeiling).toBe(1440);
    expect(abr.ceiling).toBe(1440);
  });
});

describe('Vsync-friendly Audio-Video Sync & Internal Diagnostics Memory Hygiene', () => {
  it('keeps exact 1.0x frame pacing inside 60ms deadzone, nudges gently (<= 4%), avoids seeking while buffering, and seeks instantly on scrub', () => {
    // 35ms drift -> zero rate change (preserves perfect 60/120 FPS hardware frame cadence!)
    const deadzone = computeSyncAdjustment({
      audioTime: 42.0,
      videoTime: 42.035,
      audioRate: 1,
      audioPaused: false,
      videoReady: true,
      isBuffering: false,
      nowMs: 5000,
      lastSeekAtMs: 0,
    });
    expect(deadzone.action).toBe('none');
    expect(deadzone.playbackRate).toBe(1);

    // 200ms drift -> subtle proportional nudge <= ±4%
    const gentle = computeSyncAdjustment({
      audioTime: 42.0,
      videoTime: 42.2,
      audioRate: 1,
      audioPaused: false,
      videoReady: true,
      isBuffering: false,
      nowMs: 5000,
      lastSeekAtMs: 0,
    });
    expect(gentle.action).toBe('nudge');
    expect(Math.abs(gentle.playbackRate - 1)).toBeLessThanOrEqual(AV_SYNC_MAX_RATE_NUDGE);
    expect(gentle.playbackRate).toBeLessThan(1); // video was ahead -> gently slow down

    // 800ms drift WHILE buffering -> do NOT flush decode pipeline!
    const whileBuf = computeSyncAdjustment({
      audioTime: 42.0,
      videoTime: 41.2,
      audioRate: 1,
      audioPaused: false,
      videoReady: true,
      isBuffering: true,
      nowMs: 5000,
      lastSeekAtMs: 0,
    });
    expect(whileBuf.action).toBe('none');

    // Explicit user scrub (forceSeek: true) -> instant exact alignment
    const scrub = computeSyncAdjustment({
      audioTime: 115.4,
      videoTime: 42.0,
      audioRate: 1,
      audioPaused: false,
      videoReady: true,
      isBuffering: false,
      nowMs: 5000,
      lastSeekAtMs: 4900,
      forceSeek: true,
    });
    expect(scrub.action).toBe('seek');
    expect(scrub.targetTime).toBe(115.4);
  });

  it('tracks FPS, dropped frames, buffering time, and cancels requestVideoFrameCallback cleanly on detach (no leaks)', () => {
    const cancelSpy = vi.fn();
    let frameCb: VideoFrameRequestCallback | null = null;
    const video = document.createElement('video');
    video.requestVideoFrameCallback = vi.fn((cb: VideoFrameRequestCallback) => {
      frameCb = cb;
      return 77;
    });
    video.cancelVideoFrameCallback = cancelSpy;
    video.getVideoPlaybackQuality = () => ({
      droppedVideoFrames: 2,
      totalVideoFrames: 240,
      corruptedVideoFrames: 0,
      creationTime: 0,
    });

    const monitor = new VideoDiagnosticsMonitor(2160, true);
    monitor.attach(video);

    // Simulate 24 native 120 FPS frames (8.33ms apart, ~192ms span)
    for (let i = 0; i < 24; i++) {
      const cb = frameCb as VideoFrameRequestCallback | null;
      cb?.(1000 + i * (1000 / 120), {
        presentedFrames: i + 1,
        mediaTime: i / 120,
        presentationTime: 1000 + i * (1000 / 120),
        expectedDisplayTime: 1000 + i * (1000 / 120),
        width: 3840,
        height: 2160,
      });
    }

    monitor.noteBuffering(true, 2000);
    monitor.noteBuffering(false, 2450);
    monitor.noteQualitySwitch();
    const { snapshot } = monitor.sample({
      sourceFps: 120,
      height: 2160,
      width: 3840,
      tier: 2160,
      bitrateBps: 28_000_000,
      codec: 'vp09.00.51.08',
      bandwidthBps: 85_000_000,
      rttMs: 14,
      avDriftMs: 8,
      autoCeiling: 2160,
      nowMs: 3000,
    });

    expect(snapshot.averageFps).toBe(120);
    expect(snapshot.sourceFps).toBe(120);
    expect(snapshot.droppedFrames).toBe(2);
    expect(snapshot.totalFrames).toBe(240);
    expect(snapshot.totalBufferingMs).toBe(450);
    expect(snapshot.rebufferCount).toBe(1);
    expect(snapshot.qualitySwitches).toBe(1);
    expect(snapshot.currentTier).toBe(2160);

    monitor.detach();
    expect(cancelSpy).toHaveBeenCalledWith(77);
  });
});

describe('Quality Selection UI, GPU Compositor Layer & Fullscreen Theater Optimization', () => {
  let container: HTMLDivElement;
  let root: Root;
  let queryClient: QueryClient;

  beforeEach(() => {
    resetVideoForTrack();
    setVideoQuality('auto');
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
    setVideoQuality('auto');
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('promotes the persistent <video> element onto a GPU compositor layer without exposing debug metrics in UI', () => {
    const video = getVideoElement();
    expect(video.muted).toBe(true);
    expect(video.style.transform).toBe('translateZ(0)');
    expect(video.style.willChange).toBe('transform');
    expect(video.style.contain).toBe('strict');
  });

  it('renders only qualities available for the current video (Auto, 360p..2160p (4K)) and hides unavailable tiers', async () => {
    // Video with 4K..360p
    useVideo.setState({
      heights: [2160, 1440, 1080, 720, 480, 360],
      activeHeight: 2160,
      quality: 'auto',
    });

    await act(async () => {
      root.render(<VideoQuality />);
    });

    const trigger = container.querySelector('button[data-video-quality-trigger]') as HTMLButtonElement | null;
    expect(trigger).not.toBeNull();
    expect(trigger?.textContent).toBe('4K');

    // Open menu and verify all available standard options
    await act(async () => {
      trigger!.click();
    });
    const menuItems = [...document.body.querySelectorAll('[role="menuitemradio"], [role="menuitem"]')].map((el) =>
      el.textContent?.trim(),
    );
    expect(menuItems.some((t) => t?.includes('Auto'))).toBe(true);
    expect(menuItems.some((t) => t?.includes('2160p (4K)'))).toBe(true);
    expect(menuItems.some((t) => t?.includes('1440p'))).toBe(true);
    expect(menuItems.some((t) => t?.includes('1080p'))).toBe(true);
    expect(menuItems.some((t) => t?.includes('720p'))).toBe(true);
    expect(menuItems.some((t) => t?.includes('480p'))).toBe(true);
    expect(menuItems.some((t) => t?.includes('360p'))).toBe(true);

    // Switch to a 1080p-only video -> 1440p & 2160p MUST NOT appear!
    await act(async () => {
      useVideo.setState({ heights: [1080, 720, 480, 360], activeHeight: 1080 });
    });
    const updatedItems = [...document.body.querySelectorAll('[role="menuitemradio"], [role="menuitem"]')].map((el) =>
      el.textContent?.trim(),
    );
    expect(updatedItems.some((t) => t?.includes('2160p'))).toBe(false);
    expect(updatedItems.some((t) => t?.includes('1440p'))).toBe(false);
    expect(updatedItems.some((t) => t?.includes('1080p'))).toBe(true);
  });

  it('pauses and hides the 6-layer blurred DynamicAlbumBackground during fullscreen theater video for smooth 4K/120FPS GPU compositing', async () => {
    usePlayer.setState({
      nowPlaying: {
        videoId: 'mv-4k-song',
        title: '4K Test Song',
        artist: 'Test Artist',
        artworkUrl: 'https://lh3.googleusercontent.com/test4k=w544-h544-l90-rj',
        durationSec: 240,
        streamInfo: null,
        stream: null,
      },
      status: 'playing',
    });
    useVideo.setState({
      trackVideoId: 'mv-4k-song',
      availableVideoId: 'mv-4k-song',
      mediaVideoId: 'mv-4k-song',
      videoId: 'mv-4k-song',
      mode: 'video',
      heights: [2160, 1440, 1080, 720],
      activeHeight: 2160,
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

    const bg = container.querySelector('.dab-root');
    expect(bg?.getAttribute('data-paused')).toBe('true');
    expect(bg?.className).toContain('invisible');
    // Internal diagnostics MUST NOT be leaked into normal user UI
    expect(container.textContent).not.toContain('droppedFrames');
    expect(container.textContent).not.toContain('avDriftMs');
  });
});
