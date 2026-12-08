/**
 * Hardware-aware video capability probing, adaptive bitrate (ABR) intelligence,
 * vsync-friendly A/V synchronization, and internal playback diagnostics.
 *
 * Designed for smooth 360p -> 4K and native 24/25/30/50/60/120 FPS playback
 * without artificial frame interpolation, stream-restart stutters, or UI clutter.
 */

export const SUPPORTED_QUALITY_TIERS = [360, 480, 720, 1080, 1440, 2160] as const;
export type StandardQualityTier = (typeof SUPPORTED_QUALITY_TIERS)[number];

export const SUPPORTED_FRAME_RATES = [24, 25, 30, 50, 60, 120] as const;
export type StandardFrameRate = (typeof SUPPORTED_FRAME_RATES)[number];

export type CodecFamily = 'av01' | 'vp9' | 'hevc' | 'avc1';

export interface VideoRenditionInfo {
  /** Standard normalized quality bucket (360, 480, 720, 1080, 1440, 2160). */
  tier: StandardQualityTier;
  /** Exact encoded pixel dimensions (e.g. 3840x1608 for 4K cinemascope or 3840x2160 for 16:9). */
  width: number;
  height: number;
  /** Native source frame rate reported by the stream (never artificially upscaled). */
  fps: number;
  bitrate: number;
  codec: string;
  codecFamily: CodecFamily;
}

export interface CodecCapability {
  family: CodecFamily;
  supported: boolean;
  hardwareAccelerated: boolean;
  maxSmoothHeight: StandardQualityTier | 0;
  maxSmoothFps: number;
  /** Keyed by `${tier}@${fps}` -> true when smooth + powerEfficient (or supported smooth). */
  smoothMatrix: Record<string, boolean>;
}

export interface DeviceVideoCapabilities {
  codecs: Record<CodecFamily, CodecCapability>;
  /** Ranked codec preference for this device (hardware-accelerated high-tier codecs first). */
  preferredCodecs: CodecFamily[];
  /** Highest resolution tier this device can decode smoothly without frame drops. */
  maxSmoothHeight: StandardQualityTier;
  /** Highest native frame rate this device + display can smoothly present (up to 120 FPS). */
  maxSmoothFps: number;
  hardwareAccelerated: boolean;
  isMobile: boolean;
  displayRefreshRateHz: number;
}

export interface NetworkSnapshot {
  /** Estimated download throughput in bits/sec (Shaka live measurement blended with navigator.connection). */
  bandwidthBps: number;
  /** Observed or navigator-reported RTT in ms, or null if unknown. */
  rttMs: number | null;
  effectiveType: string | null;
  saveData: boolean;
}

export interface BufferProfile {
  bufferingGoal: number;
  rebufferingGoal: number;
  bufferBehind: number;
  safeSeekOffset: number;
  stallEnabled: boolean;
  stallThreshold: number;
  stallSkip: number;
  retryParameters: {
    maxAttempts: number;
    baseDelay: number;
    backoffFactor: number;
    fuzzFactor: number;
    timeout: number;
  };
}

export interface VideoDiagnosticsSnapshot {
  averageFps: number;
  sourceFps: number | null;
  droppedFrames: number;
  totalFrames: number;
  droppedFrameRatio: number;
  totalBufferingMs: number;
  rebufferCount: number;
  bufferAheadSec: number;
  currentHeight: number | null;
  currentWidth: number | null;
  currentTier: StandardQualityTier | null;
  currentBitrateBps: number | null;
  activeCodec: string | null;
  hardwareAccelerated: boolean;
  estimatedBandwidthBps: number;
  networkRttMs: number | null;
  avDriftMs: number;
  decodeErrors: number;
  autoCeilingHeight: StandardQualityTier;
  qualitySwitches: number;
  updatedAt: number;
}

/** Typical bitrate envelope (bps) per standard tier at 30fps (scaled for 60/120fps). */
export const TIER_REFERENCE_BITRATE_BPS: Record<StandardQualityTier, number> = {
  360: 750_000,
  480: 1_500_000,
  720: 3_200_000,
  1080: 6_500_000,
  1440: 14_000_000,
  2160: 28_000_000,
};

/** Maps encoded pixel dimensions (including 2.39:1 cinemascope 4K like 3840x1608) to standard quality tiers. */
export function standardQualityTier(width: number, height: number): StandardQualityTier | null {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return null;
  const effectiveHeight = Math.max(height, Math.round((width * 9) / 16));
  if (effectiveHeight >= 1980 || width >= 3520) return 2160;
  if (effectiveHeight >= 1320 || width >= 2350) return 1440;
  if (effectiveHeight >= 960 || width >= 1760) return 1080;
  if (effectiveHeight >= 660 || width >= 1180) return 720;
  if (effectiveHeight >= 440 || width >= 780) return 480;
  if (effectiveHeight >= 310 || width >= 560) return 360;
  return null;
}

/** Respects original video frame rate cleanly; never fabricates 120 FPS from 30/60 FPS streams. */
export function normalizeSourceFps(rawFps: number | null | undefined): StandardFrameRate {
  if (!rawFps || !Number.isFinite(rawFps) || rawFps <= 0) return 30;
  if (rawFps >= 110) return 120;
  if (rawFps >= 55) return 60;
  if (rawFps >= 45) return 50;
  if (rawFps >= 28) return 30;
  if (rawFps >= 24.5) return 25;
  return 24;
}

/** Identifies codec family from a MIME type or RFC 6381 codec string. */
export function detectCodecFamily(mimeOrCodec: string | null | undefined): CodecFamily | null {
  if (!mimeOrCodec) return null;
  const lower = mimeOrCodec.toLowerCase();
  if (lower.includes('av01')) return 'av01';
  if (lower.includes('vp09') || lower.includes('vp9')) return 'vp9';
  if (lower.includes('hvc1') || lower.includes('hev1') || lower.includes('hevc') || lower.includes('h265')) return 'hevc';
  if (lower.includes('avc1') || lower.includes('avc3') || lower.includes('h264')) return 'avc1';
  return null;
}

export function shakaCodecOrder(preferred: readonly CodecFamily[]): string[] {
  const out: string[] = [];
  for (const family of preferred) {
    if (family === 'av01') out.push('av01');
    else if (family === 'vp9') out.push('vp09', 'vp9');
    else if (family === 'hevc') out.push('hvc1', 'hev1');
    else if (family === 'avc1') out.push('avc1');
  }
  return out;
}

// ---- Hardware Capability Probing (MediaCapabilities + MediaSource fallback) ----------------

const PROBE_CODECS: Record<CodecFamily, { contentType: string; mime: string }> = {
  avc1: { contentType: 'video/mp4; codecs="avc1.640033"', mime: 'video/mp4; codecs="avc1.640028"' },
  vp9: { contentType: 'video/webm; codecs="vp09.00.51.08"', mime: 'video/webm; codecs="vp9"' },
  hevc: { contentType: 'video/mp4; codecs="hvc1.1.6.L153.B0"', mime: 'video/mp4; codecs="hvc1.1.6.L120.B0"' },
  av01: { contentType: 'video/mp4; codecs="av01.0.12M.08"', mime: 'video/mp4; codecs="av01.0.08M.08"' },
};

const PROBE_TIERS: { tier: StandardQualityTier; width: number; height: number }[] = [
  { tier: 720, width: 1280, height: 720 },
  { tier: 1080, width: 1920, height: 1080 },
  { tier: 1440, width: 2560, height: 1440 },
  { tier: 2160, width: 3840, height: 2160 },
];

const PROBE_FPS = [30, 60, 120] as const;

let cachedCapabilities: Promise<DeviceVideoCapabilities> | null = null;

export function resetCapabilityCacheForTests(): void {
  cachedCapabilities = null;
}

function detectIsMobile(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent ?? '';
  const coarsePointer = typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia('(pointer: coarse)').matches
    : false;
  return /Android|iPhone|iPad|iPod|Mobile/i.test(ua) || (coarsePointer && typeof window !== 'undefined' && window.innerWidth <= 900);
}

/**
 * Estimates display refresh rate cleanly (60 / 90 / 120 / 144 Hz) using a brief rAF sample
 * bounded to <= 120ms so playback never blocks waiting on it.
 */
function sampleDisplayRefreshHz(): Promise<number> {
  if (typeof window === 'undefined' || typeof requestAnimationFrame !== 'function') {
    return Promise.resolve(60);
  }
  return new Promise<number>((resolve) => {
    const deltas: number[] = [];
    let last = 0;
    let rafId = 0;
    const timeout = setTimeout(() => {
      cancelAnimationFrame(rafId);
      resolve(60);
    }, 150);

    const step = (ts: number) => {
      if (last > 0) {
        const dt = ts - last;
        if (dt >= 3 && dt <= 40) deltas.push(dt);
      }
      last = ts;
      if (deltas.length >= 6) {
        clearTimeout(timeout);
        const sorted = [...deltas].sort((a, b) => a - b);
        const median = sorted[Math.floor(sorted.length / 2)] ?? 16.67;
        const hz = Math.round(1000 / median);
        if (hz >= 110) resolve(120);
        else if (hz >= 80) resolve(90);
        else resolve(60);
        return;
      }
      rafId = requestAnimationFrame(step);
    };
    rafId = requestAnimationFrame(step);
  });
}

async function probeCodec(
  family: CodecFamily,
  isMobile: boolean,
): Promise<CodecCapability> {
  const { contentType, mime } = PROBE_CODECS[family];
  const smoothMatrix: Record<string, boolean> = {};
  let supported = false;
  let hardwareAccelerated = false;
  let maxSmoothHeight: StandardQualityTier | 0 = 0;
  let maxSmoothFps = 0;

  const hasMediaCaps =
    typeof navigator !== 'undefined' &&
    typeof navigator.mediaCapabilities?.decodingInfo === 'function';

  if (hasMediaCaps) {
    const checks: Promise<void>[] = [];
    for (const { tier, width, height } of PROBE_TIERS) {
      for (const fps of PROBE_FPS) {
        // H.264 YouTube ladders stop at 1080p; still probe cleanly
        const bitrate = Math.round(TIER_REFERENCE_BITRATE_BPS[tier] * (fps >= 110 ? 1.7 : fps >= 55 ? 1.35 : 1));
        checks.push(
          navigator.mediaCapabilities
            .decodingInfo({
              type: 'media-source',
              video: { contentType, width, height, bitrate, framerate: fps },
            })
            .then((info) => {
              if (!info.supported) return;
              supported = true;
              const isHw = Boolean(info.smooth && info.powerEfficient);
              // Require both smooth + powerEfficient at 1440p/4K or 120fps so software 4K never stutters
              const smoothEnough = tier >= 1440 || fps >= 110 ? isHw : Boolean(info.smooth);
              if (isHw) hardwareAccelerated = true;
              if (smoothEnough) {
                smoothMatrix[`${tier}@${fps}`] = true;
                if (tier > maxSmoothHeight) maxSmoothHeight = tier;
                if (fps > maxSmoothFps) maxSmoothFps = fps;
              }
            })
            .catch(() => undefined),
        );
      }
    }
    await Promise.all(checks);
  } else if (typeof MediaSource !== 'undefined' && typeof MediaSource.isTypeSupported === 'function') {
    supported = MediaSource.isTypeSupported(contentType) || MediaSource.isTypeSupported(mime);
    if (supported) {
      // Conservative fallback without MediaCapabilities API: avoid forcing 4K on mobile/unknown decoders
      const cap: StandardQualityTier = family === 'avc1' || isMobile ? 1080 : 1440;
      hardwareAccelerated = family === 'avc1' || family === 'vp9';
      maxSmoothHeight = cap;
      maxSmoothFps = 60;
      for (const { tier } of PROBE_TIERS) {
        if (tier <= cap) {
          smoothMatrix[`${tier}@30`] = true;
          smoothMatrix[`${tier}@60`] = true;
        }
      }
    }
  } else {
    // Non-browser test environment fallback
    supported = family === 'avc1' || family === 'vp9';
    hardwareAccelerated = supported;
    maxSmoothHeight = family === 'vp9' ? 2160 : 1080;
    maxSmoothFps = 60;
    if (supported) {
      for (const { tier } of PROBE_TIERS) {
        if (tier <= maxSmoothHeight) {
          smoothMatrix[`${tier}@30`] = true;
          smoothMatrix[`${tier}@60`] = true;
        }
      }
    }
  }

  return {
    family,
    supported,
    hardwareAccelerated,
    maxSmoothHeight,
    maxSmoothFps,
    smoothMatrix,
  };
}

/**
 * Probes device hardware decoding capabilities once per session via MediaCapabilities API
 * (with MediaSource fallback) to rank codecs and bound Auto quality to smooth HW tiers.
 */
export function probeDeviceVideoCapabilities(): Promise<DeviceVideoCapabilities> {
  cachedCapabilities ??= (async () => {
    const isMobile = detectIsMobile();
    const [av01, vp9, hevc, avc1, refreshHz] = await Promise.all([
      probeCodec('av01', isMobile),
      probeCodec('vp9', isMobile),
      probeCodec('hevc', isMobile),
      probeCodec('avc1', isMobile),
      sampleDisplayRefreshHz(),
    ]);

    const codecs: Record<CodecFamily, CodecCapability> = { av01, vp9, hevc, avc1 };
    const rankScore = (c: CodecCapability): number => {
      if (!c.supported) return -1;
      let score = c.hardwareAccelerated ? 1000 : 100;
      score += c.maxSmoothHeight;
      score += c.maxSmoothFps * 2;
      // Prefer VP9 / AV1 / HEVC over AVC when HW-accelerated because they carry 1440p/4K cleanly in one adaptive ladder
      if (c.hardwareAccelerated && c.family === 'vp9') score += 60;
      if (c.hardwareAccelerated && c.family === 'av01') score += 50;
      if (c.hardwareAccelerated && c.family === 'hevc') score += 45;
      if (c.hardwareAccelerated && c.family === 'avc1') score += 30;
      return score;
    };

    const preferredCodecs = (['vp9', 'av01', 'hevc', 'avc1'] as CodecFamily[])
      .filter((f) => codecs[f].supported)
      .sort((a, b) => rankScore(codecs[b]) - rankScore(codecs[a]));

    if (!preferredCodecs.length) preferredCodecs.push('avc1');

    const bestHeight = Math.max(
      ...Object.values(codecs).map((c) => c.maxSmoothHeight),
      720,
    ) as StandardQualityTier;

    const bestFps = Math.max(...Object.values(codecs).map((c) => c.maxSmoothFps), 30);
    const maxSmoothFps = Math.min(bestFps, refreshHz >= 110 ? 120 : refreshHz >= 55 ? 60 : 30);

    // On small mobile displays without high-DPR 4K need, cap Auto cleanly at 1440p (manual 4K remains selectable if HW supports it)
    const maxSmoothHeight: StandardQualityTier =
      isMobile && bestHeight > 1440 ? 1440 : bestHeight;

    return {
      codecs,
      preferredCodecs,
      maxSmoothHeight,
      maxSmoothFps,
      hardwareAccelerated: Object.values(codecs).some((c) => c.hardwareAccelerated),
      isMobile,
      displayRefreshRateHz: refreshHz,
    };
  })();
  return cachedCapabilities;
}

/** Whether [capabilities] confirms smooth hardware decoding for a specific codec, resolution tier, and frame rate. */
export function canDeviceDecodeSmoothly(
  capabilities: DeviceVideoCapabilities,
  codec: CodecFamily,
  tier: StandardQualityTier,
  fps: number,
): boolean {
  const cap = capabilities.codecs[codec];
  if (!cap?.supported) return false;
  if (tier <= 480) return true;
  const probeFps = fps >= 110 ? 120 : fps >= 55 ? 60 : 30;
  const key = `${tier}@${probeFps}`;
  if (cap.smoothMatrix[key]) return true;
  // If matrix wasn't populated for exact key, fall back to cap bounds
  return cap.maxSmoothHeight >= tier && cap.maxSmoothFps >= probeFps;
}

/**
 * Selects the single best codec family from a video's available renditions so Shaka receives ONE
 * coherent adaptive ladder (e.g. VP9 360p -> 2160p) and switches quality seamlessly with ZERO reload.
 *
 * When [forcedHeight] is provided (manual selection), ensures the chosen codec actually offers
 * that height (even if Auto preferred a different codec family).
 */
export function chooseOptimalCodecLadder(
  renditions: readonly VideoRenditionInfo[],
  capabilities: DeviceVideoCapabilities | null,
  forcedHeight: StandardQualityTier | null = null,
): CodecFamily | null {
  if (!renditions.length) return null;

  const byFamily = new Map<CodecFamily, VideoRenditionInfo[]>();
  for (const r of renditions) {
    const list = byFamily.get(r.codecFamily) ?? [];
    list.push(r);
    byFamily.set(r.codecFamily, list);
  }

  let families = [...byFamily.keys()];
  if (forcedHeight !== null) {
    const withForced = families.filter((f) => byFamily.get(f)!.some((r) => r.tier === forcedHeight));
    if (withForced.length) families = withForced;
  }

  const scoreFamily = (family: CodecFamily): number => {
    const list = byFamily.get(family) ?? [];
    const cap = capabilities?.codecs[family];
    if (capabilities && cap && !cap.supported) return -10_000;

    const distinctTiers = new Set(list.map((r) => r.tier));
    const highestTier = Math.max(...distinctTiers, 0);
    const highestFps = Math.max(...list.map((r) => r.fps), 0);
    const smoothCap = cap?.maxSmoothHeight ?? 2160;
    const reachableSmoothTier = Math.max(
      ...[...distinctTiers].filter((t) => t <= smoothCap),
      0,
    );

    let score = 0;
    // Hardware acceleration is the single biggest driver of zero frame drops
    if (!capabilities || cap?.hardwareAccelerated) score += 2000;
    // Reachable smooth resolution ceiling (rewards VP9/AV1 ladders that cover 360p -> 2160p in one manifest!)
    score += reachableSmoothTier;
    // Ladder breadth (having 360p..1080p..2160p in one codec avoids reloads on ABR downshift!)
    score += distinctTiers.size * 90;
    // Native high-FPS availability (60/120fps) when device smoothly supports it
    const fpsCap = capabilities?.maxSmoothFps ?? 60;
    if (highestFps >= 110 && fpsCap >= 110) score += 160;
    else if (highestFps >= 55 && fpsCap >= 55) score += 80;
    // Tie-breaker using probed codec ranking
    if (capabilities) {
      const prefIdx = capabilities.preferredCodecs.indexOf(family);
      if (prefIdx >= 0) score += (4 - prefIdx) * 35;
    } else if (family === 'vp9') {
      score += 40;
    } else if (family === 'avc1') {
      score += 20;
    }
    // Manual high-res pick fallback if device has no HW cap for that tier
    if (forcedHeight !== null && highestTier >= forcedHeight) score += 500;
    return score;
  };

  families.sort((a, b) => scoreFamily(b) - scoreFamily(a));
  return families[0] ?? null;
}

// ---- Network & Buffer Intelligence -------------------------------------------------------

interface NavigatorConnectionLike {
  downlink?: number;
  rtt?: number;
  effectiveType?: string;
  saveData?: boolean;
}

export function readNetworkSnapshot(shakaBandwidthBps?: number | null): NetworkSnapshot {
  const conn =
    typeof navigator !== 'undefined'
      ? ((navigator as unknown as { connection?: NavigatorConnectionLike }).connection ?? null)
      : null;

  const navDownlinkBps =
    conn?.downlink && Number.isFinite(conn.downlink) && conn.downlink > 0
      ? conn.downlink * 1_000_000
      : null;

  let effectiveEstimate = 6_000_000;
  if (shakaBandwidthBps && Number.isFinite(shakaBandwidthBps) && shakaBandwidthBps > 50_000) {
    effectiveEstimate = navDownlinkBps
      ? Math.round(shakaBandwidthBps * 0.8 + navDownlinkBps * 0.2)
      : Math.round(shakaBandwidthBps);
  } else if (navDownlinkBps) {
    effectiveEstimate = Math.round(navDownlinkBps * 0.85);
  } else if (conn?.effectiveType === 'slow-2g' || conn?.effectiveType === '2g') {
    effectiveEstimate = 450_000;
  } else if (conn?.effectiveType === '3g') {
    effectiveEstimate = 1_800_000;
  }

  return {
    bandwidthBps: Math.max(250_000, effectiveEstimate),
    rttMs: conn?.rtt && Number.isFinite(conn.rtt) ? conn.rtt : null,
    effectiveType: conn?.effectiveType ?? null,
    saveData: Boolean(conn?.saveData),
  };
}

/**
 * Computes intelligent Shaka buffering parameters matched to active quality and network conditions.
 * Never downloads an entire 4K video up front; keeps memory bounded while preventing micro-stalls.
 */
export function computeBufferProfile(
  network: NetworkSnapshot,
  targetTier: StandardQualityTier | null,
  unstable = false,
): BufferProfile {
  const isHighRes = (targetTier ?? 1080) >= 1440;
  const isSlow = network.bandwidthBps < 2_500_000 || network.saveData || network.effectiveType === '3g' || network.effectiveType === '2g';

  // Cap 4K forward buffer to ~18s (avoids downloading >100MB ahead) while preserving smooth segment headroom
  const bufferingGoal = network.saveData
    ? 12
    : isHighRes
      ? unstable ? 22 : 18
      : isSlow
        ? 16
        : unstable
          ? 26
          : 22;

  // 1.5s–2.5s rebufferingGoal prevents 0.5s micro-stall thrashing on 4K/1440p segments
  const rebufferingGoal = unstable ? 2.5 : isHighRes ? 2.0 : 1.5;

  // Keep back-buffer lean on 4K so long music videos stay memory-stable
  const bufferBehind = isHighRes ? 12 : 18;

  return {
    bufferingGoal,
    rebufferingGoal,
    bufferBehind,
    safeSeekOffset: 3,
    stallEnabled: true,
    stallThreshold: 1,
    stallSkip: 0.1,
    retryParameters: {
      maxAttempts: 4,
      baseDelay: 500,
      backoffFactor: 1.8,
      fuzzFactor: 0.4,
      timeout: 20_000,
    },
  };
}

// ---- Adaptive Bitrate & Anti-Oscillation Decision Controller -----------------------------

export interface AbrSample {
  nowMs: number;
  availableTiers: readonly StandardQualityTier[];
  /** Actual bitrate per tier from the loaded manifest when known. */
  tierBitrates?: Partial<Record<StandardQualityTier, number>>;
  currentTier: StandardQualityTier;
  bandwidthBps: number;
  rttMs: number | null;
  bufferAheadSec: number;
  /** Fraction of frames dropped in the latest window (0..1). */
  windowDroppedRatio: number;
  /** Number of frames observed in the latest window. */
  windowFrames: number;
  isBuffering: boolean;
  saveData: boolean;
  /** True when user picked a manual fixed quality rather than Auto. */
  manualLocked: boolean;
}

export interface AbrDecision {
  targetTier: StandardQualityTier;
  reason: 'hold' | 'upgrade' | 'downgrade-buffer' | 'downgrade-bandwidth' | 'downgrade-framedrops' | 'cap-applied';
  /** Dynamic ceiling enforced when decoder consistently drops frames at higher resolutions. */
  autoCeiling: StandardQualityTier;
}

const UPGRADE_COOLDOWN_MS = 12_000;
const UNSTABLE_UPGRADE_COOLDOWN_MS = 22_000;
const DOWNGRADE_COOLDOWN_MS = 3_000;

/**
 * Stateful network + buffer + decoder-aware ABR controller with strict hysteresis.
 * - Downgrades BEFORE buffer runs dry or when decoder drops frames.
 * - Upgrades gradually one tier at a time with bandwidth headroom and stability confirmation.
 * - Prevents rapid ping-pong oscillation between quality tiers.
 */
export class AdaptiveAbrController {
  private autoCeiling: StandardQualityTier;
  private lastSwitchAt = 0;
  private consecutiveHealthy = 0;
  private consecutivePoor = 0;
  private switchTimestamps: number[] = [];
  private frameDropStrikes = new Map<StandardQualityTier, number>();

  constructor(initialCeiling: StandardQualityTier = 2160) {
    this.autoCeiling = initialCeiling;
  }

  get ceiling(): StandardQualityTier {
    return this.autoCeiling;
  }

  /** Whether recent switch frequency indicates an unstable/fluctuating connection. */
  isUnstable(nowMs: number): boolean {
    this.switchTimestamps = this.switchTimestamps.filter((t) => nowMs - t <= 60_000);
    return this.switchTimestamps.length >= 3;
  }

  /** Chooses the best initial starting quality tier before playback begins (avoids stalling on 4K over slow links). */
  pickInitialTier(
    availableTiers: readonly StandardQualityTier[],
    network: NetworkSnapshot,
    tierBitrates?: Partial<Record<StandardQualityTier, number>>,
  ): StandardQualityTier {
    const sorted = [...new Set(availableTiers)].sort((a, b) => a - b);
    if (!sorted.length) return 720;

    const maxAllowed = Math.min(this.autoCeiling, network.saveData ? 480 : 2160) as StandardQualityTier;
    const eligible = sorted.filter((t) => t <= maxAllowed);
    if (!eligible.length) return sorted[0]!;

    // Start conservatively with 1.35x safety margin so first frame starts fast and ramps up smoothly
    let chosen = eligible[0]!;
    for (const tier of eligible) {
      const needed = (tierBitrates?.[tier] ?? TIER_REFERENCE_BITRATE_BPS[tier]) * 1.35;
      if (network.bandwidthBps >= needed) {
        chosen = tier;
      }
    }
    // Cap cold-start on unknown high bandwidth to 1440p unless confirmed fiber (>= 45 Mbps) so startup stays instant
    if (chosen === 2160 && network.bandwidthBps < 45_000_000 && eligible.includes(1440)) {
      return 1440;
    }
    return chosen;
  }

  evaluate(sample: AbrSample): AbrDecision {
    const sorted = [...new Set(sample.availableTiers)].sort((a, b) => a - b);
    if (!sorted.length) {
      return { targetTier: sample.currentTier, reason: 'hold', autoCeiling: this.autoCeiling };
    }

    const bitrateOf = (tier: StandardQualityTier) =>
      sample.tierBitrates?.[tier] ?? TIER_REFERENCE_BITRATE_BPS[tier];

    const currentIdx = Math.max(0, sorted.indexOf(sample.currentTier));
    const currentTier = sorted[currentIdx] ?? sample.currentTier;

    // 1. Decoder frame-drop protection (even if bandwidth is huge, never torture a struggling decoder)
    if (sample.windowFrames >= 25 && sample.windowDroppedRatio > 0.12 && currentIdx > 0) {
      const strikes = (this.frameDropStrikes.get(currentTier) ?? 0) + 1;
      this.frameDropStrikes.set(currentTier, strikes);
      if (sample.windowDroppedRatio > 0.25 || strikes >= 2) {
        const lowerTier = sorted[currentIdx - 1]!;
        if (!sample.manualLocked && lowerTier < this.autoCeiling) {
          this.autoCeiling = lowerTier;
        }
        if (!sample.manualLocked && sample.nowMs - this.lastSwitchAt >= DOWNGRADE_COOLDOWN_MS) {
          return this.recordSwitch(lowerTier, 'downgrade-framedrops', sample.nowMs);
        }
      }
    }

    if (sample.manualLocked) {
      return { targetTier: currentTier, reason: 'hold', autoCeiling: this.autoCeiling };
    }

    const effectiveCap = Math.min(this.autoCeiling, sample.saveData ? 480 : 2160) as StandardQualityTier;
    if (currentTier > effectiveCap) {
      const capped = [...sorted].reverse().find((t) => t <= effectiveCap) ?? sorted[0]!;
      return this.recordSwitch(capped, 'cap-applied', sample.nowMs);
    }

    const unstable = this.isUnstable(sample.nowMs);
    const highLatency = (sample.rttMs ?? 0) >= 350;
    const sinceSwitch = sample.nowMs - this.lastSwitchAt;

    // 2. Proactive downgrade BEFORE buffering occurs
    const lowBuffer = sample.bufferAheadSec < (unstable ? 5.0 : 3.5);
    const criticalBuffer = sample.bufferAheadSec < 1.8 || sample.isBuffering;
    const currentNeed = bitrateOf(currentTier);
    const bandwidthShort = sample.bandwidthBps < currentNeed * (highLatency ? 1.1 : 0.92);

    if ((lowBuffer || bandwidthShort || criticalBuffer) && currentIdx > 0) {
      this.consecutiveHealthy = 0;
      this.consecutivePoor++;
      const stepDownAllowed = sinceSwitch >= DOWNGRADE_COOLDOWN_MS || criticalBuffer;
      if (stepDownAllowed && (criticalBuffer || this.consecutivePoor >= 2 || (lowBuffer && bandwidthShort))) {
        const dropSteps = criticalBuffer && currentIdx >= 2 && sample.bandwidthBps < bitrateOf(sorted[currentIdx - 1]!) ? 2 : 1;
        const nextTier = sorted[Math.max(0, currentIdx - dropSteps)]!;
        return this.recordSwitch(
          nextTier,
          lowBuffer || criticalBuffer ? 'downgrade-buffer' : 'downgrade-bandwidth',
          sample.nowMs,
        );
      }
      return { targetTier: currentTier, reason: 'hold', autoCeiling: this.autoCeiling };
    }

    this.consecutivePoor = 0;

    // 3. Gradual step-up (max +1 tier) only with healthy buffer, low drops, headroom & cooldown
    const nextIdx = currentIdx + 1;
    const nextTier = sorted[nextIdx];
    const upgradeCooldown = unstable ? UNSTABLE_UPGRADE_COOLDOWN_MS : UPGRADE_COOLDOWN_MS;
    const headroomFactor = unstable || highLatency ? 1.65 : 1.42;

    if (
      nextTier &&
      nextTier <= effectiveCap &&
      sample.bufferAheadSec >= (unstable ? 14 : 10) &&
      sample.windowDroppedRatio < 0.02 &&
      sample.bandwidthBps >= bitrateOf(nextTier) * headroomFactor
    ) {
      this.consecutiveHealthy++;
      if (this.consecutiveHealthy >= 2 && sinceSwitch >= upgradeCooldown) {
        return this.recordSwitch(nextTier, 'upgrade', sample.nowMs);
      }
    } else {
      this.consecutiveHealthy = 0;
    }

    return { targetTier: currentTier, reason: 'hold', autoCeiling: this.autoCeiling };
  }

  private recordSwitch(targetTier: StandardQualityTier, reason: AbrDecision['reason'], nowMs: number): AbrDecision {
    this.lastSwitchAt = nowMs;
    this.consecutiveHealthy = 0;
    this.consecutivePoor = 0;
    this.switchTimestamps.push(nowMs);
    this.switchTimestamps = this.switchTimestamps.filter((t) => nowMs - t <= 60_000);
    return { targetTier, reason, autoCeiling: this.autoCeiling };
  }
}

// ---- Smooth Vsync-Friendly Audio-Video Synchronization ------------------------------------

/** Imperceptible deadzone (100ms): preserves exact 1:1 display frame cadence on 24/30/60/120 FPS video. */
export const AV_SYNC_DEADZONE_SEC = 0.1;
/** Past this threshold (250ms), perform a controlled resynchronization seek instead of stretching playbackRate. */
export const AV_SYNC_SEEK_THRESHOLD_SEC = 0.25;
/** Past this threshold (600ms), pause both briefly and resync until both media elements are ready. */
export const AV_SYNC_HARD_RESYNC_SEC = 0.6;
/** Minimum spacing between automatic drift-recovery seeks to prevent decode pipeline flushing loops. */
export const AV_SYNC_SEEK_COOLDOWN_MS = 1_200;
/** Max subtle rate adjustment (±4%) so frame pacing stays smooth without audible/visual judder. */
export const AV_SYNC_MAX_RATE_NUDGE = 0.04;

/** Maps an audio timeline position to the corresponding video timeline position using a verified offset. */
export function computeTargetVideoTime(
  audioTime: number,
  syncOffsetSec = 0,
  videoDurationSec?: number | null,
): number {
  const safeAudio = Number.isFinite(audioTime) ? Math.max(0, audioTime) : 0;
  const safeOffset = Number.isFinite(syncOffsetSec) ? syncOffsetSec : 0;
  const raw = Math.max(0, safeAudio + safeOffset);
  if (videoDurationSec !== undefined && videoDurationSec !== null && Number.isFinite(videoDurationSec) && videoDurationSec > 0) {
    return Math.min(raw, Math.max(0, videoDurationSec - 0.05));
  }
  return raw;
}

export interface SyncInput {
  audioTime: number;
  videoTime: number;
  audioRate: number;
  audioPaused: boolean;
  videoReady: boolean;
  isBuffering: boolean;
  nowMs: number;
  lastSeekAtMs: number;
  forceSeek?: boolean;
  /** Verified audio-to-video offset in seconds (videoTime = audioTime + syncOffsetSec). Defaults to 0. */
  syncOffsetSec?: number;
  /** Known video duration in seconds, used to clamp targets cleanly for shorter/longer official MVs. */
  videoDurationSec?: number | null;
}

export interface SyncAdjustment {
  action: 'none' | 'nudge' | 'seek' | 'resync';
  playbackRate: number;
  targetTime?: number;
  driftSec: number;
}

export function computeSyncAdjustment(input: SyncInput): SyncAdjustment {
  const targetVideoTime = computeTargetVideoTime(input.audioTime, input.syncOffsetSec ?? 0, input.videoDurationSec);
  const driftSec = input.videoTime - targetVideoTime;
  const absDrift = Math.abs(driftSec);

  if (input.audioPaused) {
    if (absDrift > AV_SYNC_DEADZONE_SEC) {
      return { action: 'seek', targetTime: targetVideoTime, playbackRate: input.audioRate, driftSec };
    }
    return { action: 'none', playbackRate: input.audioRate, driftSec };
  }

  // Explicit user seek (scrubbing): align immediately and accurately
  if (input.forceSeek) {
    if (absDrift > 0.03) {
      return { action: 'seek', targetTime: targetVideoTime, playbackRate: input.audioRate, driftSec };
    }
    return { action: 'none', playbackRate: input.audioRate, driftSec };
  }

  // Never flush the MSE decode pipeline while buffering or before video has future data
  if (!input.videoReady || input.isBuffering) {
    return { action: 'none', playbackRate: input.audioRate, driftSec };
  }

  // Within imperceptible deadzone (< 100ms): lock exact 1.0x native frame pacing
  if (absDrift <= AV_SYNC_DEADZONE_SEC) {
    return { action: 'none', playbackRate: input.audioRate, driftSec };
  }

  // Significant drift (> 250ms): controlled resynchronization with cooldown guard
  if (absDrift > AV_SYNC_SEEK_THRESHOLD_SEC) {
    if (input.nowMs - input.lastSeekAtMs >= AV_SYNC_SEEK_COOLDOWN_MS) {
      return {
        action: absDrift >= AV_SYNC_HARD_RESYNC_SEC ? 'resync' : 'seek',
        targetTime: targetVideoTime,
        playbackRate: input.audioRate,
        driftSec,
      };
    }
    const maxNudge = driftSec > 0 ? -AV_SYNC_MAX_RATE_NUDGE : AV_SYNC_MAX_RATE_NUDGE;
    return { action: 'nudge', playbackRate: input.audioRate * (1 + maxNudge), driftSec };
  }

  // Moderate drift (100ms..250ms): gentle proportional rate adjustment (max ±4%)
  const nudge = Math.max(-AV_SYNC_MAX_RATE_NUDGE, Math.min(AV_SYNC_MAX_RATE_NUDGE, -driftSec * 0.16));
  return { action: 'nudge', playbackRate: input.audioRate * (1 + nudge), driftSec };
}

// ---- Forward Buffer Helper ---------------------------------------------------------------

export function bufferedAheadSeconds(video: HTMLVideoElement): number {
  const ranges = video.buffered;
  if (!ranges || ranges.length === 0) return 0;
  const t = video.currentTime;
  for (let i = 0; i < ranges.length; i++) {
    const start = ranges.start(i);
    const end = ranges.end(i);
    if (t >= start - 0.15 && t <= end + 0.15) {
      return Math.max(0, end - t);
    }
  }
  return 0;
}

// ---- Internal Playback Diagnostics Monitor (Non-UI) --------------------------------------

export class VideoDiagnosticsMonitor {
  private video: HTMLVideoElement | null = null;
  private vfcHandle: number | null = null;
  private frameTimestamps: number[] = [];
  private lastSampleDropped = 0;
  private lastSampleTotal = 0;
  private bufferingStartedAt: number | null = null;
  private totalBufferingMs = 0;
  private rebufferCount = 0;
  private decodeErrors = 0;
  private qualitySwitches = 0;
  private snapshot: VideoDiagnosticsSnapshot;

  constructor(initialCeiling: StandardQualityTier = 2160, hardwareAccelerated = true) {
    this.snapshot = {
      averageFps: 0,
      sourceFps: null,
      droppedFrames: 0,
      totalFrames: 0,
      droppedFrameRatio: 0,
      totalBufferingMs: 0,
      rebufferCount: 0,
      bufferAheadSec: 0,
      currentHeight: null,
      currentWidth: null,
      currentTier: null,
      currentBitrateBps: null,
      activeCodec: null,
      hardwareAccelerated,
      estimatedBandwidthBps: 0,
      networkRttMs: null,
      avDriftMs: 0,
      decodeErrors: 0,
      autoCeilingHeight: initialCeiling,
      qualitySwitches: 0,
      updatedAt: Date.now(),
    };
  }

  attach(video: HTMLVideoElement): void {
    this.detach();
    this.video = video;
    this.frameTimestamps = [];
    this.resetWindowCounters();
    this.scheduleFrameCallback();
  }

  detach(): void {
    if (this.video && this.vfcHandle !== null && typeof this.video.cancelVideoFrameCallback === 'function') {
      this.video.cancelVideoFrameCallback(this.vfcHandle);
    }
    this.vfcHandle = null;
    this.video = null;
    this.bufferingStartedAt = null;
  }

  resetForNewStream(autoCeiling: StandardQualityTier, hardwareAccelerated: boolean): void {
    this.frameTimestamps = [];
    this.bufferingStartedAt = null;
    this.totalBufferingMs = 0;
    this.rebufferCount = 0;
    this.decodeErrors = 0;
    this.qualitySwitches = 0;
    this.resetWindowCounters();
    this.snapshot = {
      ...this.snapshot,
      averageFps: 0,
      droppedFrames: 0,
      totalFrames: 0,
      droppedFrameRatio: 0,
      totalBufferingMs: 0,
      rebufferCount: 0,
      decodeErrors: 0,
      qualitySwitches: 0,
      autoCeilingHeight: autoCeiling,
      hardwareAccelerated,
      updatedAt: Date.now(),
    };
  }

  private resetWindowCounters(): void {
    const q = this.readQualityCounters();
    this.lastSampleDropped = q.dropped;
    this.lastSampleTotal = q.total;
  }

  private scheduleFrameCallback(): void {
    const video = this.video;
    if (!video || typeof video.requestVideoFrameCallback !== 'function') return;
    const onFrame = (now: number) => {
      if (this.video !== video) return;
      this.frameTimestamps.push(now);
      const cutoff = now - 2000;
      while (this.frameTimestamps.length > 0 && this.frameTimestamps[0]! < cutoff) {
        this.frameTimestamps.shift();
      }
      if (this.frameTimestamps.length >= 2) {
        const spanMs = this.frameTimestamps[this.frameTimestamps.length - 1]! - this.frameTimestamps[0]!;
        if (spanMs > 100) {
          this.snapshot.averageFps = Math.round(((this.frameTimestamps.length - 1) * 1000) / spanMs);
        }
      }
      this.vfcHandle = video.requestVideoFrameCallback?.(onFrame) ?? null;
    };
    this.vfcHandle = video.requestVideoFrameCallback(onFrame);
  }

  private readQualityCounters(): { dropped: number; total: number } {
    if (!this.video) return { dropped: 0, total: 0 };
    if (typeof this.video.getVideoPlaybackQuality === 'function') {
      const q = this.video.getVideoPlaybackQuality();
      return { dropped: q.droppedVideoFrames ?? 0, total: q.totalVideoFrames ?? 0 };
    }
    return { dropped: 0, total: 0 };
  }

  noteBuffering(isBuffering: boolean, nowMs = Date.now()): void {
    if (isBuffering && this.bufferingStartedAt === null) {
      this.bufferingStartedAt = nowMs;
      this.rebufferCount++;
    } else if (!isBuffering && this.bufferingStartedAt !== null) {
      this.totalBufferingMs += Math.max(0, nowMs - this.bufferingStartedAt);
      this.bufferingStartedAt = null;
    }
  }

  noteDecodeError(): void {
    this.decodeErrors++;
    this.snapshot.decodeErrors = this.decodeErrors;
  }

  noteQualitySwitch(): void {
    this.qualitySwitches++;
    this.snapshot.qualitySwitches = this.qualitySwitches;
  }

  /** Samples latest window frame-drop ratio and updates internal diagnostics snapshot. */
  sample(metrics: {
    sourceFps?: number | null;
    height?: number | null;
    width?: number | null;
    tier?: StandardQualityTier | null;
    bitrateBps?: number | null;
    codec?: string | null;
    bandwidthBps: number;
    rttMs: number | null;
    avDriftMs: number;
    autoCeiling: StandardQualityTier;
    nowMs?: number;
  }): { windowDroppedRatio: number; windowFrames: number; snapshot: VideoDiagnosticsSnapshot } {
    const nowMs = metrics.nowMs ?? Date.now();
    const { dropped, total } = this.readQualityCounters();
    const deltaDropped = Math.max(0, dropped - this.lastSampleDropped);
    const deltaTotal = Math.max(0, total - this.lastSampleTotal);
    this.lastSampleDropped = dropped;
    this.lastSampleTotal = total;

    const windowDroppedRatio = deltaTotal > 0 ? deltaDropped / deltaTotal : 0;
    const ongoingBuf = this.bufferingStartedAt !== null ? Math.max(0, nowMs - this.bufferingStartedAt) : 0;

    this.snapshot = {
      ...this.snapshot,
      sourceFps: metrics.sourceFps ?? this.snapshot.sourceFps,
      droppedFrames: dropped,
      totalFrames: total,
      droppedFrameRatio: total > 0 ? dropped / total : 0,
      totalBufferingMs: this.totalBufferingMs + ongoingBuf,
      rebufferCount: this.rebufferCount,
      bufferAheadSec: this.video ? bufferedAheadSeconds(this.video) : 0,
      currentHeight: metrics.height ?? this.snapshot.currentHeight,
      currentWidth: metrics.width ?? this.snapshot.currentWidth,
      currentTier: metrics.tier ?? this.snapshot.currentTier,
      currentBitrateBps: metrics.bitrateBps ?? this.snapshot.currentBitrateBps,
      activeCodec: metrics.codec ?? this.snapshot.activeCodec,
      estimatedBandwidthBps: metrics.bandwidthBps,
      networkRttMs: metrics.rttMs,
      avDriftMs: Math.round(metrics.avDriftMs),
      decodeErrors: this.decodeErrors,
      autoCeilingHeight: metrics.autoCeiling,
      qualitySwitches: this.qualitySwitches,
      updatedAt: nowMs,
    };

    return { windowDroppedRatio, windowFrames: deltaTotal, snapshot: this.snapshot };
  }

  getSnapshot(): VideoDiagnosticsSnapshot {
    return { ...this.snapshot };
  }
}
