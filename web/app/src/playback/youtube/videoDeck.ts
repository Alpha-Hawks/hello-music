import shaka from 'shaka-player/dist/shaka-player.compiled';
import {
  getVerifiedSyncOffset,
  musicVideoDiscoveryService,
  verifyEmbeddedMusicVideo,
} from '@/data/video/musicVideoDiscovery';
import {
  getVideoElement,
  isVideoAudioActive,
  qualityLabel,
  registerExitVideoHandoff,
  registerVideoRetryHandler,
  registerVideoSeekHandler,
  resetVideoForTrack,
  setVideoQuality,
  UNAVAILABLE_VIDEO_MESSAGE,
  useVideo,
  type VideoQuality,
} from '@/state/video';
import { usePlayer } from '@/state/player';
import { trackLog } from '../trackLog';
import type { VideoStream, YouTubeEngine } from './engine';
import { PlaybackSyncController, type SyncSnapshot } from './playbackSyncController';
import {
  AdaptiveAbrController,
  canDeviceDecodeSmoothly,
  computeBufferProfile,
  computeTargetVideoTime,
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
  composer?: string | null;
  album?: string | null;
  durationSec?: number | null;
  language?: string | null;
  releaseYear?: number | null;
  isrc?: string | null;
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
let telemetryTimer: ReturnType<typeof setInterval> | null = null;
let onlineHandler: (() => void) | null = null;
let videoErrorHandler: (() => void) | null = null;

let capabilities: DeviceVideoCapabilities | null = null;
let abrController = new AdaptiveAbrController(2160);
const diagnostics = new VideoDiagnosticsMonitor(2160, true);

const syncController = new PlaybackSyncController({
  isVideoBuffering: () => Boolean(player?.isBuffering()),
  onSnapshot: (snap) => {
    const prev = useVideo.getState();
    if (
      prev.syncStatus !== snap.syncStatus ||
      prev.syncOffsetSec !== snap.syncOffsetSec ||
      Math.abs(prev.lastDriftMs - snap.driftMs) >= 15
    ) {
      useVideo.setState({
        syncStatus: snap.syncStatus,
        syncOffsetSec: snap.syncOffsetSec,
        lastDriftMs: snap.driftMs,
      });
    }
  },
});

registerVideoSeekHandler(async (seconds) => {
  if (isVideoAudioActive()) {
    const video = getVideoElement();
    const clamped = Number.isFinite(video.duration) && video.duration > 0
      ? Math.max(0, Math.min(seconds, video.duration))
      : Math.max(0, seconds);
    video.currentTime = clamped;
    return;
  }
  await syncController.seekTo(seconds);
});

registerExitVideoHandoff(() => {
  const audio = source?.audio;
  const video = getVideoElement();
  const state = useVideo.getState();
  const videoTime = Number.isFinite(video.currentTime) ? video.currentTime : 0;
  const wasPlaying = !video.paused;

  // Strictly stop & mute video BEFORE resuming separate audio (zero duplicate audio)
  video.muted = true;
  if (!video.paused) video.pause();

  if (audio) {
    const targetAudioSec = Math.max(0, videoTime - (state.syncOffsetSec || 0));
    const clampedAudio =
      Number.isFinite(audio.duration) && audio.duration > 0
        ? Math.min(targetAudioSec, audio.duration)
        : targetAudioSec;
    const { volume, muted } = usePlayer.getState();
    audio.currentTime = clampedAudio;
    audio.muted = muted;
    audio.volume = muted ? 0 : Math.min(1, Math.max(0, volume));
    if (wasPlaying) {
      void audio.play().catch(() => {});
    }
  }
});

/** Returns the current single-source-of-truth A/V synchronization snapshot. */
export function getSyncSnapshot(): SyncSnapshot {
  return syncController.getSnapshot();
}

/** Internal playback diagnostics snapshot (not displayed in normal user UI). */
export function getVideoDiagnostics(): VideoDiagnosticsSnapshot {
  return diagnostics.getSnapshot();
}

if (import.meta.env.DEV && typeof window !== 'undefined') {
  Object.assign(window, { __bcVideoDiag: getVideoDiagnostics, __bcSyncSnapshot: getSyncSnapshot });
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
    // Enable native audio inside the official video's DASH stream so Video Song mode
    // plays both picture and original audio directly from the official video.
    manifest: { disableAudio: false, disableText: true, disableThumbnails: true },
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
  // In native single-source Video Song mode, video and audio share the exact same media stream (0ms A/V drift).
  const driftMs = state.videoOwnsPlayback ? 0 : (video.currentTime - computeTargetVideoTime(audio.currentTime, state.syncOffsetSec, video.duration)) * 1000;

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
  excludeVideoIds?: readonly string[],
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
        composer: meta.composer ?? null,
        album: meta.album ?? null,
        durationSec: meta.durationSec ?? null,
        language: meta.language ?? null,
        releaseYear: meta.releaseYear ?? null,
        isrc: meta.isrc ?? null,
        excludeVideoIds,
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
      const verifiedOffset = verified.syncOffsetSec ?? getVerifiedSyncOffset(meta.videoId, verified.videoId);
      trackLog.i(
        `video: verified official MV ${verified.videoId} (${verified.source}, ${verified.confidence}%) via ${verified.channel || 'YouTube'}${verifiedOffset ? ` [offset ${verifiedOffset > 0 ? '+' : ''}${verifiedOffset}s]` : ''}`,
        meta.videoId,
      );
      syncController.destroy();
      useVideo.setState({
        trackVideoId: meta.videoId,
        availableVideoId: meta.videoId,
        mediaVideoId: verified.videoId,
        videoSource: verified.source,
        videoChannel: verified.channel || null,
        discoveryStatus: 'available',
        discovering: false,
        syncOffsetSec: verifiedOffset,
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
  // Ensure no legacy dual-element sync listeners remain attached in Native Video Audio mode.
  syncController.destroy();
  const available = engine.availableVideo();
  const run = ++discoveryRun;
  const prev = useVideo.getState();

  let excludedEmbeddedIds: string[] | undefined;
  if (available) {
    const trackId = meta?.videoId ?? available.videoId;
    const embeddedVerified = meta
      ? verifyEmbeddedMusicVideo(available, {
          trackVideoId: trackId,
          title: meta.title,
          artist: meta.artist,
          composer: meta.composer ?? null,
          album: meta.album ?? null,
          durationSec: meta.durationSec ?? null,
          language: meta.language ?? null,
          releaseYear: meta.releaseYear ?? null,
          isrc: meta.isrc ?? null,
        })
      : {
          videoId: available.videoId,
          channel: null,
        };

    if (embeddedVerified) {
      const sameTrack = prev.availableVideoId === trackId;
      const verifiedOffset = getVerifiedSyncOffset(trackId, available.videoId);
      syncController.destroy();
      useVideo.setState({
        trackVideoId: trackId,
        availableVideoId: trackId,
        mediaVideoId: available.videoId,
        videoSource: 'embedded',
        videoChannel: embeddedVerified.channel || meta?.artist || null,
        discoveryStatus: 'available',
        discovering: false,
        aspect: available.aspect,
        heights: available.heights,
        maxFps: available.maxFps,
        syncOffsetSec: verifiedOffset,
        mode: sameTrack ? prev.mode : 'artwork',
        loading: sameTrack ? prev.loading : false,
        error: null,
        ...(sameTrack ? {} : { videoId: null, activeHeight: null, activeFps: null }),
      });
      void refresh();
      return;
    }

    // Embedded widescreen stream failed official MV verification (e.g. it is a lyric video,
    // visualizer, audio-only, cover, or fan upload): exclude it and discover the true official MV.
    trackLog.i(
      `video: rejected non-official embedded stream (${available.title ?? available.videoId}); searching for official music video`,
      trackId,
    );
    excludedEmbeddedIds = [available.videoId];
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

  runBackgroundDiscovery(engine, meta, run, false, excludedEmbeddedIds);
  void refresh();
}

/** Nothing is playing: cancel discovery, drop the picture, and clean up all timers & callbacks. */
export function stopVideo(): void {
  discoveryRun++;
  source = null;
  activeMeta = null;
  syncController.setMode('artwork');
  syncController.setTrackContext({ trackId: null, videoId: null, syncOffsetSec: 0, mode: 'artwork' });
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

/** Waits for <video> to finish an explicit seek and have playable frames, bounded by timeout. */
function waitForVideoSeekReady(video: HTMLVideoElement, isCurrent: () => boolean): Promise<void> {
  if (!video.seeking && video.readyState >= 3) return Promise.resolve();
  return new Promise<void>((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      video.removeEventListener('seeked', check);
      video.removeEventListener('canplay', check);
      resolve();
    };
    const check = () => {
      if (!isCurrent() || (!video.seeking && video.readyState >= 3)) finish();
    };
    const timer = setTimeout(finish, 2_000);
    video.addEventListener('seeked', check);
    video.addEventListener('canplay', check);
    check();
  });
}

/**
 * Atomic Audio Mode -> Video Song Mode handoff:
 * 1. Reads live audio timestamp and play/pause state.
 * 2. Immediately pauses & mutes separate <audio> (prevents any duplicate audio).
 * 3. Aligns <video> to the exact corresponding timestamp.
 * 4. Unmutes <video> with the player's current volume/mute settings and resumes if playing.
 */
async function handoffToNativeVideoAudio(
  audio: HTMLAudioElement,
  video: HTMLVideoElement,
  syncOffsetSec: number,
  isCurrent: () => boolean,
): Promise<void> {
  const wasPlaying = !audio.paused || usePlayer.getState().status === 'playing';
  const liveAudioSec = Number.isFinite(audio.currentTime) ? audio.currentTime : 0;
  const videoDur = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : null;
  const targetVideoSec = computeTargetVideoTime(liveAudioSec, syncOffsetSec, videoDur);

  // Stop & mute separate audio source immediately so only the official video produces sound
  audio.muted = true;
  if (!audio.paused) audio.pause();

  if (Math.abs(video.currentTime - targetVideoSec) > 0.15) {
    video.currentTime = targetVideoSec;
    await waitForVideoSeekReady(video, isCurrent);
    if (!isCurrent()) return;
  }

  const { volume, muted } = usePlayer.getState();
  video.playbackRate = audio.playbackRate || 1;
  video.volume = muted ? 0 : Math.min(1, Math.max(0, volume));
  video.muted = muted;

  if (wasPlaying) {
    await video.play().catch(() => {});
  } else if (!video.paused) {
    video.pause();
  }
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
      if (!useVideo.getState().videoOwnsPlayback) {
        await handoffToNativeVideoAudio(wanted.audio, getVideoElement(), state.syncOffsetSec, () => run === generation);
        if (run !== generation) return;
      }
      useVideo.setState({ videoId: targetTrackId, videoOwnsPlayback: true, loading: false, error: null, syncStatus: 'synced', lastDriftMs: 0 });
      return;
    }
    if (applyQualityInPlace(player, quality, caps)) {
      if (!useVideo.getState().videoOwnsPlayback) {
        await handoffToNativeVideoAudio(wanted.audio, getVideoElement(), state.syncOffsetSec, () => run === generation);
        if (run !== generation) return;
      }
      useVideo.setState({ videoId: targetTrackId, videoOwnsPlayback: true, loading: false, error: null, syncStatus: 'synced', lastDriftMs: 0 });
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
    // Ensure separate audio remains unmuted & active in Audio Mode
    const { volume, muted } = usePlayer.getState();
    wanted.audio.muted = muted;
    wanted.audio.volume = muted ? 0 : Math.min(1, Math.max(0, volume));
    useVideo.setState({
      availableVideoId: targetMediaId === targetTrackId ? targetTrackId : null,
      mediaVideoId: targetMediaId === targetTrackId ? targetMediaId : null,
      discoveryStatus: 'failed',
      mode: 'artwork',
      videoOwnsPlayback: false,
      loading: false,
      error: UNAVAILABLE_VIDEO_MESSAGE,
    });
    return;
  }

  const sameMedia = stream.videoId === loadedMediaId;
  if (sameMedia && stream.codecFamily === loadedCodecFamily && player && applyQualityInPlace(player, quality, caps)) {
    if (!useVideo.getState().videoOwnsPlayback) {
      await handoffToNativeVideoAudio(wanted.audio, getVideoElement(), state.syncOffsetSec, () => run === generation);
      if (run !== generation) return;
    }
    useVideo.setState({ videoId: targetTrackId, videoOwnsPlayback: true, loading: false, error: null, syncStatus: 'synced', lastDriftMs: 0 });
    return;
  }

  const syncOffsetSec = getVerifiedSyncOffset(targetTrackId, stream.videoId);
  const initialHintSec = computeTargetVideoTime(wanted.audio.currentTime, syncOffsetSec);
  await unload(sameMedia);
  if (run !== generation) return;

  loadedMediaId = stream.videoId;
  loadedCodecFamily = stream.codecFamily;
  loadedStream = stream;
  loadedQuality = quality;
  abrController = new AdaptiveAbrController(caps.maxSmoothHeight);
  diagnostics.resetForNewStream(caps.maxSmoothHeight, caps.hardwareAccelerated);

  const video = getVideoElement();
  // Keep video muted ONLY while buffering so separate audio never overlaps during load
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
      initialHintSec,
      'application/dash+xml',
    );
    if (run !== generation) return;

    // Select the optimal native-FPS rendition within the chosen quality tier cleanly before first frame
    applyQualityInPlace(shakaPlayer, quality, caps);

    await waitForInitialPrebuffer(video, () => run === generation);
    if (run !== generation) return;

    diagnostics.attach(video);
    bindRecoveryListeners(shakaPlayer, video);

    // Detach any dual-element sync listeners completely — the official video drives both picture AND native audio!
    syncController.destroy();

    // Atomic handoff: pause & mute <audio>, align <video> to live timestamp, unmute & play <video>
    await handoffToNativeVideoAudio(wanted.audio, video, syncOffsetSec, () => run === generation);
    if (run !== generation) return;

    const active = shakaPlayer.getVariantTracks().find((t) => t.active);
    const activeTier = (active ? variantTier(active) : null) ?? active?.height ?? null;
    const activeFps = active?.frameRate ? normalizeSourceFps(active.frameRate) : null;
    trackLog.i(
      `video: ${activeTier ?? '?'}p${activeFps ? `@${activeFps}fps` : ''} ${active?.videoCodec ?? ''} [native video audio] (${quality === 'auto' ? 'auto' : qualityLabel(quality)}, HW=${caps.hardwareAccelerated})`,
      stream.videoId,
    );

    useVideo.setState({
      videoId: targetTrackId,
      videoOwnsPlayback: true,
      loading: false,
      error: null,
      aspect: stream.aspect,
      heights: stream.heights,
      maxFps: stream.maxFps,
      activeHeight: activeTier,
      activeFps,
      syncOffsetSec,
      syncStatus: 'synced',
      lastDriftMs: 0,
    });

    telemetryTimer ??= setInterval(runTelemetryTick, TELEMETRY_EVERY_MS);
  } catch (error) {
    if (run !== generation) return;
    trackLog.w(`video: couldn't load the picture: ${error instanceof Error ? error.message : String(error)}`, stream.videoId);
    loadedMediaId = null;
    loadedCodecFamily = null;
    loadedStream = null;
    loadedQuality = null;
    video.muted = true;
    if (!video.paused) video.pause();
    syncController.setMode('artwork');
    if (quality !== 'auto') {
      useVideo.setState({ videoId: null, videoOwnsPlayback: false, loading: true });
      trackLog.w(`video: ${qualityLabel(quality)} wouldn't play; back to Auto`, stream.videoId);
      setVideoQuality('auto');
      return;
    }
    wanted.engine.invalidateVideoCache(stream.videoId);
    if (stream.videoId !== targetTrackId) {
      musicVideoDiscoveryService.invalidateByVideoId(stream.videoId);
    }
    // Restore separate audio cleanly on failure
    const { volume, muted } = usePlayer.getState();
    wanted.audio.muted = muted;
    wanted.audio.volume = muted ? 0 : Math.min(1, Math.max(0, volume));
    useVideo.setState({
      availableVideoId: stream.videoId === targetTrackId ? targetTrackId : null,
      mediaVideoId: stream.videoId === targetTrackId ? stream.videoId : null,
      discoveryStatus: 'failed',
      mode: 'artwork',
      videoOwnsPlayback: false,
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
  syncController.setMode('artwork');
  syncController.stopMonitoring();
  if (telemetryTimer) clearInterval(telemetryTimer);
  telemetryTimer = null;
  diagnostics.detach();
  loadedMediaId = null;
  loadedCodecFamily = null;
  loadedStream = null;
  loadedQuality = null;
  const video = getVideoElement();
  unbindRecoveryListeners(video);
  video.muted = true;
  if (!video.paused) video.pause();
  if (!keepPicture) useVideo.setState({ videoId: null, videoOwnsPlayback: false, loading: false, activeHeight: null, activeFps: null });
  await player?.unload().catch(() => {});
}
