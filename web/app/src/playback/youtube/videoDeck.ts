import shaka from 'shaka-player/dist/shaka-player.compiled';
import { musicVideoDiscoveryService } from '@/data/video/musicVideoDiscovery';
import {
  getVideoElement,
  qualityLabel,
  registerVideoRetryHandler,
  resetVideoForTrack,
  setVideoQuality,
  UNAVAILABLE_VIDEO_MESSAGE,
  useVideo,
  type VideoQuality,
} from '@/state/video';
import { trackLog } from '../trackLog';
import type { VideoStream, YouTubeEngine } from './engine';
import {
  AdaptiveAbrController,
  canDeviceDecodeSmoothly,
  computeBufferProfile,
  computeSyncAdjustment,
  detectCodecFamily,
  normalizeSourceFps,
  probeDeviceVideoCapabilities,
  readNetworkSnapshot,
  shakaCodecOrder,
  standardQualityTier,
  VideoDiagnosticsMonitor,
  type CodecFamily,
  type DeviceVideoCapabilities,
  type StandardQualityTier,
  type VideoDiagnosticsSnapshot,
} from './videoPerformance';

export interface FollowTrackMeta {
  videoId: string;
  title: string;
  artist: string;
  album?: string | null;
  durationSec?: number | null;
  language?: string | null;
  releaseYear?: number | null;
}

/**
 * Hardware-accelerated, network-aware, muted video deck locked to the single active audio element.
 *
 * Key architecture guarantees:
 * - Album artwork is ALWAYS first; DASH video loads ONLY after the listener selects "Convert to Video".
 * - Single persistent Shaka player + single persistent <video> element (zero repeated initialization).
 * - Seamless in-place quality switching across 360p -> 480p -> 720p -> 1080p -> 1440p -> 2160p (4K)
 *   and native 24/25/30/50/60/120 FPS without reloading the stream or interrupting audio.
 * - Vsync-friendly A/V sync with 60ms deadzone so hardware frame pacing stays exact 1:1.
 * - Continuous internal diagnostics (FPS, dropped frames, buffer health, RTT, drift) guiding ABR.
 */

const SYNC_EVERY_MS = 200;
const TELEMETRY_EVERY_MS = 1_500;
const PREBUFFER_TIMEOUT_MS = 3_500;

let player: shaka.Player | null = null;
let source: { engine: YouTubeEngine; audio: HTMLAudioElement } | null = null;
let activeMeta: FollowTrackMeta | null = null;
let loadedMediaId: string | null = null;
let loadedCodecFamily: CodecFamily | null = null;
let loadedStream: VideoStream | null = null;
let loadedQuality: VideoQuality | null = null;
let generation = 0;
let discoveryRun = 0;
let syncTimer: ReturnType<typeof setInterval> | null = null;
let telemetryTimer: ReturnType<typeof setInterval> | null = null;
let listening: HTMLAudioElement | null = null;
let lastAutoSeekAt = 0;
let onlineHandler: (() => void) | null = null;
let videoErrorHandler: (() => void) | null = null;

let capabilities: DeviceVideoCapabilities | null = null;
let abrController = new AdaptiveAbrController(2160);
const diagnostics = new VideoDiagnosticsMonitor(2160, true);

/** Internal playback diagnostics snapshot (not displayed in normal user UI). */
export function getVideoDiagnostics(): VideoDiagnosticsSnapshot {
  return diagnostics.getSnapshot();
}

if (import.meta.env.DEV && typeof window !== 'undefined') {
  Object.assign(window, { __bcVideoDiag: getVideoDiagnostics });
}

function variantTier(track: shaka.extern.Track): StandardQualityTier | null {
  if (!track.width || !track.height) return null;
  return standardQualityTier(track.width, track.height);
}

function variantFps(track: shaka.extern.Track): number {
  return normalizeSourceFps(track.frameRate);
}

/**
 * Picks the smoothest native variant within [tier]: respects original 24/25/30/50/60/120 FPS
 * and prefers the highest native FPS the device can decode smoothly without dropping frames.
 */
function pickBestVariantForTier(
  tracks: readonly shaka.extern.Track[],
  tier: StandardQualityTier,
  caps: DeviceVideoCapabilities | null,
): shaka.extern.Track | null {
  const candidates = tracks.filter((t) => variantTier(t) === tier);
  if (!candidates.length) return null;

  const maxFps = caps?.maxSmoothFps ?? 60;
  const smoothCandidates = candidates.filter((t) => {
    const fps = variantFps(t);
    if (fps > maxFps) return false;
    if (!caps) return true;
    const family = detectCodecFamily(t.videoCodec) ?? 'avc1';
    return canDeviceDecodeSmoothly(caps, family, tier, fps);
  });

  const pool = smoothCandidates.length ? smoothCandidates : candidates;
  return [...pool].sort((a, b) => {
    // Prefer highest native source FPS within smooth hardware budget, then highest quality bitrate
    const fpsDiff = variantFps(b) - variantFps(a);
    if (fpsDiff !== 0) return fpsDiff;
    return (b.videoBandwidth ?? b.bandwidth) - (a.videoBandwidth ?? a.bandwidth);
  })[0] ?? null;
}

function collectAvailableVariantTiers(tracks: readonly shaka.extern.Track[]): {
  tiers: StandardQualityTier[];
  bitrates: Partial<Record<StandardQualityTier, number>>;
} {
  const bitrates: Partial<Record<StandardQualityTier, number>> = {};
  for (const t of tracks) {
    const tier = variantTier(t);
    if (!tier) continue;
    const bw = t.videoBandwidth ?? t.bandwidth;
    const prev = bitrates[tier];
    if (!prev || bw < prev) bitrates[tier] = bw;
  }
  const tiers = (Object.keys(bitrates).map(Number) as StandardQualityTier[]).sort((a, b) => a - b);
  return { tiers, bitrates };
}

async function ensurePlayer(caps: DeviceVideoCapabilities): Promise<shaka.Player> {
  if (player) return player;
  const created = new shaka.Player();
  const network = readNetworkSnapshot();
  const buffer = computeBufferProfile(network, null, false);

  created.configure({
    manifest: { disableAudio: true, disableText: true, disableThumbnails: true },
    preferredVideoCodecs: shakaCodecOrder(caps.preferredCodecs),
    preferredDecodingAttributes: ['smooth', 'powerEfficient'],
    streaming: {
      bufferingGoal: buffer.bufferingGoal,
      rebufferingGoal: buffer.rebufferingGoal,
      bufferBehind: buffer.bufferBehind,
      safeSeekOffset: buffer.safeSeekOffset,
      stallEnabled: buffer.stallEnabled,
      stallThreshold: buffer.stallThreshold,
      stallSkip: buffer.stallSkip,
      retryParameters: buffer.retryParameters,
    },
    abr: {
      enabled: true,
      defaultBandwidthEstimate: network.bandwidthBps,
      switchInterval: 8,
      bandwidthUpgradeTarget: 0.72,
      bandwidthDowngradeTarget: 0.92,
      restrictions: { maxHeight: caps.maxSmoothHeight },
    },
  });

  const video = getVideoElement();
  await created.attach(video);

  created.addEventListener('error', (event) => {
    const error = (event as unknown as { detail: shaka.util.Error }).detail;
    trackLog.d(`video: Shaka error ${error.code} (severity ${error.severity})`, loadedMediaId);
    if (error.category === shaka.util.Error.Category.MEDIA) {
      diagnostics.noteDecodeError();
    }
  });

  created.addEventListener('buffering', (event) => {
    const buffering = Boolean((event as unknown as { buffering?: boolean }).buffering);
    diagnostics.noteBuffering(buffering);
  });

  for (const event of ['adaptation', 'variantchanged'] as const) {
    created.addEventListener(event, () => reportActive(created));
  }

  player = created;
  return created;
}

function applyBufferProfile(target: shaka.Player, activeTier: StandardQualityTier | null, unstable: boolean) {
  const shakaBw = target.getStats().estimatedBandwidth;
  const network = readNetworkSnapshot(shakaBw);
  const profile = computeBufferProfile(network, activeTier, unstable);
  target.configure({
    streaming: {
      bufferingGoal: profile.bufferingGoal,
      rebufferingGoal: profile.rebufferingGoal,
      bufferBehind: profile.bufferBehind,
      safeSeekOffset: profile.safeSeekOffset,
      stallEnabled: profile.stallEnabled,
      stallThreshold: profile.stallThreshold,
      stallSkip: profile.stallSkip,
      retryParameters: profile.retryParameters,
    },
  });
}

function reportActive(target: shaka.Player) {
  const active = target.getVariantTracks().find((t) => t.active);
  if (!active) return;
  const tier = variantTier(active) ?? active.height ?? null;
  const fps = active.frameRate ? normalizeSourceFps(active.frameRate) : null;
  const prev = useVideo.getState();
  if (prev.activeHeight !== tier || prev.activeFps !== fps) {
    useVideo.setState({ activeHeight: tier, activeFps: fps });
  }
}

/**
 * Applies Auto or Manual quality seamlessly IN-PLACE on the already loaded Shaka stream
 * without unloading, flickering, or interrupting audio playback.
 * Returns false only if the manually chosen height requires reloading a different codec ladder.
 */
function applyQualityInPlace(target: shaka.Player, quality: VideoQuality, caps: DeviceVideoCapabilities): boolean {
  const tracks = target.getVariantTracks();
  const { tiers, bitrates } = collectAvailableVariantTiers(tracks);
  if (!tiers.length) return false;

  const network = readNetworkSnapshot(target.getStats().estimatedBandwidth);

  if (quality === 'auto') {
    const initialTier = abrController.pickInitialTier(tiers, network, bitrates);
    const best = pickBestVariantForTier(tracks, initialTier, caps);
    target.configure({
      abr: {
        // Our AdaptiveAbrController drives smooth hysteresis transitions; disable Shaka's raw ABR ping-pong
        enabled: false,
        defaultBandwidthEstimate: network.bandwidthBps,
        restrictions: { maxHeight: abrController.ceiling },
      },
    });
    if (best && !best.active) {
      target.selectVariantTrack(best, false);
      diagnostics.noteQualitySwitch();
    }
    applyBufferProfile(target, initialTier, abrController.isUnstable(Date.now()));
    reportActive(target);
    loadedQuality = 'auto';
    return true;
  }

  const wantedTier = quality as StandardQualityTier;
  const matched = pickBestVariantForTier(tracks, wantedTier, caps);
  if (!matched) {
    // Requested resolution isn't in the currently loaded codec ladder (e.g. 4K VP9 while H.264 loaded)
    return false;
  }

  target.configure({ abr: { enabled: false } });
  if (!matched.active) {
    // Smooth switch keeping 1.5s already-decoded safe margin so playback transitions cleanly without freezing
    target.selectVariantTrack(matched, true, 1.5);
    diagnostics.noteQualitySwitch();
  }
  applyBufferProfile(target, wantedTier, false);
  reportActive(target);
  loadedQuality = quality;
  return true;
}

/** Periodic network + buffer + decoder telemetry loop driving proactive ABR without ping-pong. */
function runTelemetryTick() {
  const shakaPlayer = player;
  const audio = source?.audio;
  const video = getVideoElement();
  const state = useVideo.getState();

  if (
    !shakaPlayer ||
    !audio ||
    !loadedMediaId ||
    state.mode !== 'video' ||
    !state.videoId ||
    state.videoId !== state.availableVideoId
  ) {
    return;
  }

  const nowMs = Date.now();
  const stats = shakaPlayer.getStats();
  const network = readNetworkSnapshot(stats.estimatedBandwidth);
  const tracks = shakaPlayer.getVariantTracks();
  const active = tracks.find((t) => t.active) ?? null;
  const currentTier = (active ? variantTier(active) : null) ?? (state.activeHeight as StandardQualityTier | null) ?? 720;
  const driftMs = (video.currentTime - audio.currentTime) * 1000;

  const { windowDroppedRatio, windowFrames, snapshot } = diagnostics.sample({
    sourceFps: active?.frameRate ? normalizeSourceFps(active.frameRate) : null,
    height: active?.height ?? null,
    width: active?.width ?? null,
    tier: currentTier,
    bitrateBps: active?.videoBandwidth ?? active?.bandwidth ?? null,
    codec: active?.videoCodec ?? null,
    bandwidthBps: network.bandwidthBps,
    rttMs: network.rttMs,
    avDriftMs: driftMs,
    autoCeiling: abrController.ceiling,
    nowMs,
  });

  const { tiers, bitrates } = collectAvailableVariantTiers(tracks);
  if (tiers.length < 2) return;

  const decision = abrController.evaluate({
    nowMs,
    availableTiers: tiers,
    tierBitrates: bitrates,
    currentTier,
    bandwidthBps: network.bandwidthBps,
    rttMs: network.rttMs,
    bufferAheadSec: snapshot.bufferAheadSec,
    windowDroppedRatio,
    windowFrames,
    isBuffering: shakaPlayer.isBuffering(),
    saveData: network.saveData,
    manualLocked: state.quality !== 'auto',
  });

  if (decision.reason !== 'hold' && decision.targetTier !== currentTier) {
    const targetTrack = pickBestVariantForTier(tracks, decision.targetTier, capabilities);
    if (targetTrack && !targetTrack.active) {
      // Downgrades clear only far-ahead segments (keeping 1.0s smooth margin) so we recover before buffering;
      // Upgrades never clear buffer (`clearBuffer = false`) so the transition is 100% seamless!
      const isDowngrade = decision.targetTier < currentTier;
      shakaPlayer.selectVariantTrack(targetTrack, isDowngrade, isDowngrade ? 1.0 : 0);
      diagnostics.noteQualitySwitch();
      applyBufferProfile(shakaPlayer, decision.targetTier, abrController.isUnstable(nowMs));
      reportActive(shakaPlayer);
      trackLog.d(
        `video: ABR ${decision.reason} ${currentTier}p -> ${decision.targetTier}p (${Math.round(network.bandwidthBps / 1_000_000)}Mbps, buf ${snapshot.bufferAheadSec.toFixed(1)}s, drop ${(windowDroppedRatio * 100).toFixed(1)}%)`,
        loadedMediaId,
      );
    }
  }
}

function runBackgroundDiscovery(
  engine: YouTubeEngine,
  meta: FollowTrackMeta,
  run: number,
  forceRefresh = false,
): void {
  useVideo.setState({
    trackVideoId: meta.videoId,
    availableVideoId: null,
    mediaVideoId: null,
    videoSource: null,
    videoChannel: null,
    discoveryStatus: 'discovering',
    retryAttempted: forceRefresh,
    discovering: true,
    aspect: 16 / 9,
    heights: [],
    maxFps: null,
    activeFps: null,
    mode: 'artwork',
    loading: false,
    error: null,
    videoId: null,
    activeHeight: null,
  });

  // Non-blocking background discovery: audio is already playing; never auto-switches to video mode.
  void musicVideoDiscoveryService
    .discover(
      {
        trackVideoId: meta.videoId,
        title: meta.title,
        artist: meta.artist,
        album: meta.album ?? null,
        durationSec: meta.durationSec ?? null,
        language: meta.language ?? null,
        releaseYear: meta.releaseYear ?? null,
      },
      { forceRefresh },
    )
    .then((verified) => {
      if (run !== discoveryRun || source?.engine !== engine) return;
      if (!verified) {
        trackLog.i('video: no verified official music video found; staying in audio-only artwork mode', meta.videoId);
        useVideo.setState({
          trackVideoId: meta.videoId,
          availableVideoId: null,
          mediaVideoId: null,
          videoSource: null,
          videoChannel: null,
          discoveryStatus: 'unavailable',
          retryAttempted: forceRefresh,
          discovering: false,
          mode: 'artwork',
          error: forceRefresh ? null : UNAVAILABLE_VIDEO_MESSAGE,
        });
        return;
      }
      trackLog.i(
        `video: verified official MV ${verified.videoId} (${verified.source}, ${verified.confidence}%) via ${verified.channel || 'YouTube'}`,
        meta.videoId,
      );
      useVideo.setState({
        trackVideoId: meta.videoId,
        availableVideoId: meta.videoId,
        mediaVideoId: verified.videoId,
        videoSource: verified.source,
        videoChannel: verified.channel || null,
        discoveryStatus: 'available',
        discovering: false,
        // Strictly album-first: only reveals the "Convert to Video" control; never auto-plays video.
        mode: 'artwork',
        error: null,
      });
    })
    .catch(() => {
      if (run !== discoveryRun) return;
      useVideo.setState({
        trackVideoId: meta.videoId,
        discoveryStatus: 'unavailable',
        retryAttempted: forceRefresh,
        discovering: false,
        error: forceRefresh ? null : UNAVAILABLE_VIDEO_MESSAGE,
      });
    });
}

registerVideoRetryHandler(() => {
  if (!source || !activeMeta || !activeMeta.title.trim()) return;
  const run = ++discoveryRun;
  runBackgroundDiscovery(source.engine, activeMeta, run, true);
});

/**
 * The deck in front changed track, or recovered it.
 *
 * 1. If the playing track already carries an embedded widescreen video, registers it immediately.
 * 2. Otherwise (standard audio-only album tracks), asynchronously searches in the background for
 *    the song's strictly verified original official music video without delaying or interrupting audio.
 * 3. Always keeps album artwork as the default presentation until the user clicks "Convert to Video".
 */
export function followVideo(engine: YouTubeEngine, audio: HTMLAudioElement, meta?: FollowTrackMeta): void {
  source = { engine, audio };
  activeMeta = meta ?? null;
  listen(audio);
  const run = ++discoveryRun;
  const available = engine.availableVideo();
  const prev = useVideo.getState();

  if (available) {
    const trackId = meta?.videoId ?? available.videoId;
    const sameTrack = prev.availableVideoId === trackId;
    useVideo.setState({
      trackVideoId: trackId,
      availableVideoId: trackId,
      mediaVideoId: available.videoId,
      videoSource: 'embedded',
      videoChannel: meta?.artist ?? null,
      discoveryStatus: 'available',
      discovering: false,
      aspect: available.aspect,
      heights: available.heights,
      maxFps: available.maxFps,
      mode: sameTrack ? prev.mode : 'artwork',
      loading: sameTrack ? prev.loading : false,
      error: null,
      ...(sameTrack ? {} : { videoId: null, activeHeight: null, activeFps: null }),
    });
    void refresh();
    return;
  }

  // Stream recovery on the same audio-only track that already has a discovered official video
  if (meta?.videoId && prev.availableVideoId === meta.videoId && prev.mediaVideoId) {
    void refresh();
    return;
  }

  const canDiscover = !!(meta?.videoId && meta.title.trim());
  if (!canDiscover || !meta) {
    useVideo.setState({
      trackVideoId: meta?.videoId ?? null,
      availableVideoId: null,
      mediaVideoId: null,
      videoSource: null,
      videoChannel: null,
      discoveryStatus: meta?.videoId ? 'unavailable' : 'idle',
      discovering: false,
      aspect: 16 / 9,
      heights: [],
      maxFps: null,
      activeFps: null,
      mode: 'artwork',
      loading: false,
      error: meta?.videoId ? UNAVAILABLE_VIDEO_MESSAGE : null,
      videoId: null,
      activeHeight: null,
    });
    void refresh();
    return;
  }

  runBackgroundDiscovery(engine, meta, run, false);
  void refresh();
}

/** Nothing is playing: cancel discovery, drop the picture, and clean up all timers & callbacks. */
export function stopVideo(): void {
  discoveryRun++;
  source = null;
  activeMeta = null;
  resetVideoForTrack();
  void refresh();
}

useVideo.subscribe((state, previous) => {
  if (
    state.mode !== previous.mode ||
    state.surfaces > 0 !== previous.surfaces > 0 ||
    state.quality !== previous.quality
  ) {
    void refresh();
  }
});

/** Waits for initial frames + small pre-buffer before revealing the surface (bounded so startup stays snappy). */
function waitForInitialPrebuffer(video: HTMLVideoElement, isCurrent: () => boolean): Promise<void> {
  if (video.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA) return Promise.resolve();
  return new Promise<void>((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      video.removeEventListener('canplay', finish);
      video.removeEventListener('loadeddata', onLoadedData);
      resolve();
    };
    const onLoadedData = () => {
      if (!isCurrent()) {
        finish();
        return;
      }
      if (video.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA) finish();
    };
    const timer = setTimeout(finish, PREBUFFER_TIMEOUT_MS);
    video.addEventListener('canplay', finish, { once: true });
    video.addEventListener('loadeddata', onLoadedData, { once: true });
  });
}

async function refresh(): Promise<void> {
  const run = ++generation;
  const state = useVideo.getState();
  const quality = state.quality;
  const targetTrackId = state.availableVideoId;
  const targetMediaId = state.mediaVideoId ?? state.availableVideoId;
  const wanted = source && state.mode === 'video' && targetTrackId && targetMediaId && state.surfaces > 0 ? source : null;

  if (!wanted || !targetTrackId || !targetMediaId) {
    await unload();
    return;
  }

  const caps = (capabilities ??= await probeDeviceVideoCapabilities());
  if (run !== generation) return;

  // Fast path: same video is already loaded -> switch quality IN-PLACE without restarting the stream!
  if (player && loadedMediaId === targetMediaId && loadedStream) {
    if (quality === loadedQuality) {
      useVideo.setState({ videoId: targetTrackId, loading: false, error: null });
      sync(false);
      return;
    }
    if (applyQualityInPlace(player, quality, caps)) {
      useVideo.setState({ videoId: targetTrackId, loading: false, error: null });
      sync(false);
      return;
    }
  }

  const stream = await wanted.engine
    .videoStreamForId(targetMediaId, quality === 'auto' ? null : quality, caps)
    .catch(() => null);
  if (run !== generation) return;
  if (!stream) {
    if (targetMediaId !== targetTrackId) {
      musicVideoDiscoveryService.invalidateByVideoId(targetMediaId);
      wanted.engine.invalidateVideoCache(targetMediaId);
    }
    await unload();
    useVideo.setState({
      availableVideoId: targetMediaId === targetTrackId ? targetTrackId : null,
      mediaVideoId: targetMediaId === targetTrackId ? targetMediaId : null,
      discoveryStatus: 'unavailable',
      mode: 'artwork',
      loading: false,
      error: UNAVAILABLE_VIDEO_MESSAGE,
    });
    return;
  }

  const sameMedia = stream.videoId === loadedMediaId;
  if (sameMedia && stream.codecFamily === loadedCodecFamily && player && applyQualityInPlace(player, quality, caps)) {
    useVideo.setState({ videoId: targetTrackId, loading: false, error: null });
    sync(false);
    return;
  }

  const resumeAt = wanted.audio.currentTime;
  await unload(sameMedia);
  if (run !== generation) return;

  loadedMediaId = stream.videoId;
  loadedCodecFamily = stream.codecFamily;
  loadedStream = stream;
  loadedQuality = quality;
  lastAutoSeekAt = 0;
  abrController = new AdaptiveAbrController(caps.maxSmoothHeight);
  diagnostics.resetForNewStream(caps.maxSmoothHeight, caps.hardwareAccelerated);

  const video = getVideoElement();
  video.muted = true;

  try {
    const shakaPlayer = await ensurePlayer(caps);
    const network = readNetworkSnapshot(shakaPlayer.getStats().estimatedBandwidth);
    const initialTier =
      quality === 'auto'
        ? abrController.pickInitialTier(stream.heights, network)
        : (quality as StandardQualityTier);

    applyBufferProfile(shakaPlayer, initialTier, false);
    shakaPlayer.configure({
      preferredVideoCodecs: shakaCodecOrder(caps.preferredCodecs),
      abr: {
        enabled: quality === 'auto',
        defaultBandwidthEstimate: network.bandwidthBps,
        restrictions: { maxHeight: quality === 'auto' ? initialTier : Infinity },
      },
    });

    await shakaPlayer.load(
      `data:application/dash+xml;base64,${btoa(stream.manifest)}`,
      resumeAt,
      'application/dash+xml',
    );
    if (run !== generation) return;

    // Select the optimal native-FPS rendition within the chosen quality tier cleanly before first frame
    applyQualityInPlace(shakaPlayer, quality, caps);

    await waitForInitialPrebuffer(video, () => run === generation);
    if (run !== generation) return;

    diagnostics.attach(video);
    bindRecoveryListeners(shakaPlayer, video);

    const active = shakaPlayer.getVariantTracks().find((t) => t.active);
    const activeTier = (active ? variantTier(active) : null) ?? active?.height ?? null;
    const activeFps = active?.frameRate ? normalizeSourceFps(active.frameRate) : null;
    trackLog.i(
      `video: ${activeTier ?? '?'}p${activeFps ? `@${activeFps}fps` : ''} ${active?.videoCodec ?? ''} (${quality === 'auto' ? 'auto' : qualityLabel(quality)}, HW=${caps.hardwareAccelerated})`,
      stream.videoId,
    );

    useVideo.setState({
      videoId: targetTrackId,
      loading: false,
      error: null,
      aspect: stream.aspect,
      heights: stream.heights,
      maxFps: stream.maxFps,
      activeHeight: activeTier,
      activeFps,
    });

    sync(true);
    syncTimer ??= setInterval(() => sync(false), SYNC_EVERY_MS);
    telemetryTimer ??= setInterval(runTelemetryTick, TELEMETRY_EVERY_MS);
  } catch (error) {
    if (run !== generation) return;
    trackLog.w(`video: couldn't load the picture: ${error instanceof Error ? error.message : String(error)}`, stream.videoId);
    loadedMediaId = null;
    loadedCodecFamily = null;
    loadedStream = null;
    loadedQuality = null;
    if (quality !== 'auto') {
      useVideo.setState({ videoId: null, loading: true });
      trackLog.w(`video: ${qualityLabel(quality)} wouldn't play; back to Auto`, stream.videoId);
      setVideoQuality('auto');
      return;
    }
    wanted.engine.invalidateVideoCache(stream.videoId);
    if (stream.videoId !== targetTrackId) {
      musicVideoDiscoveryService.invalidateByVideoId(stream.videoId);
    }
    useVideo.setState({
      availableVideoId: stream.videoId === targetTrackId ? targetTrackId : null,
      mediaVideoId: stream.videoId === targetTrackId ? stream.videoId : null,
      discoveryStatus: 'unavailable',
      mode: 'artwork',
      loading: false,
      videoId: null,
      activeFps: null,
      error: UNAVAILABLE_VIDEO_MESSAGE,
    });
  }
}

function bindRecoveryListeners(shakaPlayer: shaka.Player, video: HTMLVideoElement) {
  unbindRecoveryListeners(video);
  if (typeof window !== 'undefined') {
    onlineHandler = () => {
      if (loadedMediaId && useVideo.getState().mode === 'video') {
        shakaPlayer.retryStreaming();
      }
    };
    window.addEventListener('online', onlineHandler);
  }
  videoErrorHandler = () => {
    diagnostics.noteDecodeError();
  };
  video.addEventListener('error', videoErrorHandler);
}

function unbindRecoveryListeners(video: HTMLVideoElement) {
  if (onlineHandler && typeof window !== 'undefined') {
    window.removeEventListener('online', onlineHandler);
    onlineHandler = null;
  }
  if (videoErrorHandler) {
    video.removeEventListener('error', videoErrorHandler);
    videoErrorHandler = null;
  }
}

/** Stops the picture stream & clears all monitoring timers without destroying the reusable Shaka instance. */
async function unload(keepPicture = false): Promise<void> {
  if (syncTimer) clearInterval(syncTimer);
  syncTimer = null;
  if (telemetryTimer) clearInterval(telemetryTimer);
  telemetryTimer = null;
  diagnostics.detach();
  loadedMediaId = null;
  loadedCodecFamily = null;
  loadedStream = null;
  loadedQuality = null;
  const video = getVideoElement();
  unbindRecoveryListeners(video);
  if (!video.paused) video.pause();
  if (!keepPicture) useVideo.setState({ videoId: null, loading: false, activeHeight: null, activeFps: null });
  await player?.unload().catch(() => {});
}

const onAudioEvent = () => sync(false);
const onAudioSeeked = () => sync(true);

function listen(audio: HTMLAudioElement) {
  if (listening === audio) return;
  if (listening) {
    for (const type of ['play', 'pause', 'ratechange'] as const) {
      listening.removeEventListener(type, onAudioEvent);
    }
    listening.removeEventListener('seeked', onAudioSeeked);
  }
  for (const type of ['play', 'pause', 'ratechange'] as const) {
    audio.addEventListener(type, onAudioEvent);
  }
  audio.addEventListener('seeked', onAudioSeeked);
  listening = audio;
}

/**
 * Holds the muted picture smoothly to the single active audio clock:
 * - Preserves exact 1:1 native frame cadence inside the 60ms deadzone (zero artificial drops on 24/30/60/120 FPS).
 * - Uses subtle proportional nudging (<= ±4%) for small drift.
 * - Avoids flushing the decode buffer with repeated seeks while buffering.
 */
function sync(forceSeek = false) {
  const audio = source?.audio;
  const video = getVideoElement();
  const state = useVideo.getState();
  if (
    !audio ||
    state.mode !== 'video' ||
    !loadedMediaId ||
    !state.videoId ||
    state.videoId !== state.availableVideoId ||
    video.readyState < HTMLMediaElement.HAVE_METADATA
  ) {
    if (!video.paused) video.pause();
    return;
  }
  if (!video.muted) video.muted = true;

  // If an official MV is slightly shorter than the album audio cut, hold cleanly on its last frame while audio finishes.
  if (Number.isFinite(video.duration) && video.duration > 0 && audio.currentTime >= video.duration - 0.15) {
    if (!video.paused) video.pause();
    return;
  }

  const nowMs = Date.now();
  const adjustment = computeSyncAdjustment({
    audioTime: audio.currentTime,
    videoTime: video.currentTime,
    audioRate: audio.playbackRate,
    audioPaused: audio.paused,
    videoReady: video.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA,
    isBuffering: Boolean(player?.isBuffering()),
    nowMs,
    lastSeekAtMs: lastAutoSeekAt,
    forceSeek,
  });

  if (adjustment.action === 'seek' && adjustment.targetTime !== undefined) {
    video.currentTime = adjustment.targetTime;
    if (!forceSeek) lastAutoSeekAt = nowMs;
  }
  if (Math.abs(video.playbackRate - adjustment.playbackRate) > 0.001) {
    video.playbackRate = adjustment.playbackRate;
  }

  if (audio.paused && !video.paused) {
    video.pause();
  } else if (!audio.paused && video.paused && video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
    void video.play().catch(() => {});
  }
}
