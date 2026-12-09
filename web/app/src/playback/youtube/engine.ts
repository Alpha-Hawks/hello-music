import { SabrStreamingAdapter } from 'googlevideo/sabr-streaming-adapter';
import { buildSabrFormat } from 'googlevideo/utils';
import shaka from 'shaka-player/dist/shaka-player.compiled';
import { Constants, Utils, YT, type Innertube } from 'youtubei.js/web';
import { timed, trackLog } from '../trackLog';
import { botguard } from './botguard';
import { ensureYtAuth, ytAuthSnapshot } from '@/extension/useYtAuth';
import { getInnertube, getSignedInnertube, resetSignedInnertube } from './innertube';
import {
  CLIENT_ATTEMPTS,
  usesWebPo,
  excludeClient,
  playerRequest,
  resolvePlayer,
  UnplayableError,
  type PlayerClientName,
  type ResolvedPlayer,
} from './resolver';
import { ShakaPlayerAdapter } from './ShakaPlayerAdapter';
import {
  chooseOptimalCodecLadder,
  detectCodecFamily,
  normalizeSourceFps,
  standardQualityTier,
  type CodecFamily,
  type DeviceVideoCapabilities,
  type StandardQualityTier,
  type VideoRenditionInfo,
} from './videoPerformance';

/** What the engine knows about the track it loaded. */
export interface LoadedTrack {
  videoId: string;
  title: string;
  author: string;
  durationSec: number;
  /** Largest first. */
  thumbnails: { url: string; width: number; height: number }[];
  client: PlayerClientName;
  /** The audio format actually selected, e.g. "251 opus 140kbps". */
  format: string;
  /** The same, field by field, for stats for nerds. */
  stream: StreamStats;
  loudnessDb: number | null;
}

/** What stats for nerds shows about the audio stream (the phone's NerdStats.Snapshot). */
export interface StreamStats {
  /** "Opus", "AAC". */
  codec: string | null;
  itag: string | null;
  bitrateKbps: number | null;
  sampleRateHz: number | null;
  channels: number | null;
  /** "direct" (googlevideo URLs, by range) or "SABR". */
  mode: 'direct' | 'SABR';
}

export interface AvailableVideo {
  videoId: string;
  /** Width over height of the largest rendition, e.g. 16/9. */
  aspect: number;
  /** Every standard quality tier the video offers (360..2160), largest first. */
  heights: StandardQualityTier[];
  /** Highest native source frame rate offered by the video (never artificially upscaled). */
  maxFps: number;
  /** Canonical YouTube metadata for strict official MV vs lyric/audio/visualizer verification. */
  title?: string | null;
  channel?: string | null;
  channelId?: string | null;
  description?: string | null;
  durationSec?: number | null;
  isLive?: boolean;
}

/** A music video's picture: a video-only DASH manifest over the same response's direct URLs. */
export interface VideoStream extends AvailableVideo {
  manifest: string;
  /** Unified hardware-optimal codec family packaged in this adaptive manifest. */
  codecFamily: CodecFamily | null;
  /** Parsed renditions across all available tiers (tier, native fps, bitrate, codec). */
  renditions: VideoRenditionInfo[];
}

/**
 * A square picture is YouTube's art track (a song): the album artwork as a
 * still video. Only a wider picture is a music video worth playing.
 */
const MIN_VIDEO_ASPECT = 1.2;

export class SupersededError extends Error {
  override readonly name = 'SupersededError';
}

/** How long to wait before re-asking after the server sent no media (its backoffs measured 0-2s). */
const RETRY_STREAMING_SECONDS = 2;

/** Waiting longer than this for the first audio means the client's stream isn't going to start. */
const FIRST_AUDIO_TIMEOUT_MS = 15_000;

/**
 * YouTube playback in the browser (prompt §5.2): a player request through
 * YouTube.js, then audio only through Shaka, from the response's direct URLs
 * when it has them (VISIONOS does, and that's what plays; see
 * web/docs/youtube-playback.md) and over SABR through googlevideo otherwise.
 *
 * One engine, one `<audio>` element. Loading a new track supersedes whatever
 * was loading before. A client that fails to stream is excluded for the track
 * and the next one in the walk is tried, at the same position.
 */
export class YouTubeEngine {
  readonly audio: HTMLAudioElement;
  private player: shaka.Player | null = null;
  private adapter: SabrStreamingAdapter | null = null;
  private yt: Innertube | null = null;
  private generation = 0;
  private loading = false;
  private current: { videoId: string; client: PlayerClientName; signed: boolean } | null = null;
  /** The response the playing track streams from, when it has direct URLs; the video picture comes from it too. */
  private direct: ResolvedPlayer | null = null;
  /** Short-lived cache of resolved external music videos discovered for audio-only tracks. */
  private videoResolvedCache = new Map<string, ResolvedPlayer>();
  private preferredCodecs: string[];

  /** Raised when a track can't be played at all, after every fallback. */
  onFatal: (videoId: string, message: string, permanent: boolean) => void = () => {};
  /** Raised when the engine moved a track to another client mid-playback. */
  onRecovered: (track: LoadedTrack) => void = () => {};

  constructor(audio: HTMLAudioElement) {
    this.audio = audio;
    // Opus (itag 251) when the browser can decode it in MSE, AAC (140)
    // otherwise, which is Safari: unsupported, but it must not crash.
    const opus = typeof MediaSource !== 'undefined' && MediaSource.isTypeSupported('audio/webm; codecs="opus"');
    this.preferredCodecs = opus ? ['opus', 'mp4a'] : ['mp4a'];
  }

  private async ensurePlayer(): Promise<shaka.Player> {
    if (this.player) return this.player;
    shaka.polyfill.installAll();
    if (!shaka.Player.isBrowserSupported()) throw new Error('This browser can’t play YouTube streams (no Media Source Extensions)');
    const player = new shaka.Player();
    player.configure({
      manifest: { disableVideo: true, disableText: true, disableThumbnails: true },
      abr: { enabled: false },
      preferredAudioCodecs: this.preferredCodecs,
      // Based on Kira's streaming settings, with one measured change.
      //
      // The SABR server paces delivery and answers requests past what it's
      // willing to send with no media; Shaka treats those as failures. Kira
      // lets Shaka retry them (8 attempts, exponential backoff), but a Shaka
      // retry re-sends the same request object, and googlevideo builds the
      // SABR body once, in a request filter. So every retry replays a stale
      // body: the old player time and the cold-start PO token minted before
      // the real one was ready (measured: retries a minute later still carried
      // the body built at 0.4s). With no Shaka-level retries, the failure
      // callback restarts streaming instead, which builds a fresh request.
      streaming: {
        bufferingGoal: 120,
        rebufferingGoal: 0.01,
        bufferBehind: 300,
        retryParameters: { maxAttempts: 1, baseDelay: 1000, backoffFactor: 1, fuzzFactor: 0.5, timeout: 30_000 },
        // A refusal is handled by moving to the next client (onShakaError);
        // retrying it would only collect more 403s.
        failureCallback: (error: shaka.util.Error) => {
          if (!isRefusal(error)) player.retryStreaming(RETRY_STREAMING_SECONDS);
        },
      },
    });
    await player.attach(this.audio);
    player.addEventListener('error', (event) => this.onShakaError((event as unknown as { detail: shaka.util.Error }).detail));
    this.player = player;
    return player;
  }

  /** Pays the cold costs before the first tap (InnerTubeXResolver.warm): the session, the player script, BotGuard. */
  async warm(): Promise<void> {
    this.yt ??= await getInnertube();
    await botguard.init().catch((error: unknown) => trackLog.w(`BotGuard warm-up failed: ${String(error)}`));
  }

  private async preferredSession(videoId: string): Promise<{ yt: Innertube; signed: boolean }> {
    const auth = await ensureYtAuth().catch(() => ytAuthSnapshot());
    if (auth.signedIn) {
      try {
        const signedYt = await timed('signed-in InnerTube session', videoId, getSignedInnertube);
        return { yt: signedYt, signed: true };
      } catch (error) {
        trackLog.w(`Signed InnerTube unavailable, falling back to anonymous: ${describe(error)}`, videoId);
      }
    }
    this.yt ??= await timed('InnerTube session', videoId, getInnertube);
    return { yt: this.yt, signed: false };
  }

  /**
   * Loads [videoId] and starts it at [startSec]. Resolves once audio is
   * actually flowing; rejects with [UnplayableError] for a settled "no",
   * [SupersededError] if another load replaced this one.
   */
  async load(videoId: string, { startSec = 0, autoplay = true } = {}): Promise<LoadedTrack> {
    const generation = ++this.generation;
    this.loading = true;
    const started = performance.now();
    trackLog.i(`loading at ${startSec.toFixed(1)}s`, videoId);
    try {
      const player = await this.ensurePlayer();
      void botguard.init().catch((error: unknown) => trackLog.w(`BotGuard init failed: ${String(error)}`, videoId));

      const skip = new Set<PlayerClientName>();
      let lastError: unknown = null;
      let { yt, signed } = await this.preferredSession(videoId);
      let switchedSession = false;
      let refreshedSignedSession = false;
      for (let attempt = 0; attempt < CLIENT_ATTEMPTS; attempt++) {
        let resolved: ResolvedPlayer;
        try {
          resolved = await timed('player request', videoId, () => resolvePlayer(yt, videoId, skip, signed));
        } catch (error) {
          const isAuthGate =
            (error instanceof UnplayableError && error.ageGated) ||
            /sign in|not a bot|login_required|age-restricted|confirm your age/i.test(describe(error));

          if (!signed && !switchedSession && isAuthGate) {
            const refreshed = await ensureYtAuth(true).catch(() => ytAuthSnapshot());
            if (refreshed.signedIn) {
              trackLog.i('auth/age gate encountered; retrying signed in', videoId);
              yt = await timed('signed-in InnerTube session', videoId, getSignedInnertube);
              signed = true;
              switchedSession = true;
              skip.clear();
              attempt = -1;
              continue;
            }
          }

          if (signed && isAuthGate && !refreshedSignedSession) {
            // Re-sync the active extension account/channel once in case cookies or brand channel changed.
            refreshedSignedSession = true;
            const refreshed = await ensureYtAuth(true).catch(() => ytAuthSnapshot());
            if (refreshed.signedIn) {
              trackLog.i('refreshing signed-in InnerTube session after auth/age gate', videoId);
              resetSignedInnertube();
              yt = await timed('signed-in InnerTube session (refreshed)', videoId, getSignedInnertube);
              skip.clear();
              attempt = -1;
              continue;
            }
          }

          if (signed && !switchedSession && !isAuthGate) {
            // Non-age-gated failure across signed-in clients: try anonymous clients once as fallback.
            trackLog.i('signed-in clients failed; trying anonymous fallback', videoId);
            this.yt ??= await timed('InnerTube session', videoId, getInnertube);
            yt = this.yt;
            signed = false;
            switchedSession = true;
            skip.clear();
            attempt = -1;
            continue;
          }

          throw error;
        }
        this.checkCurrent(generation);
        try {
          const track = await this.startStream(player, resolved, startSec, autoplay, generation);
          trackLog.i(
            `playing via ${track.client}${resolved.signed ? ' (signed in)' : ''}, ${track.format}, first audio after ${Math.round(performance.now() - started)}ms`,
            videoId,
          );
          return track;
        } catch (error) {
          if (error instanceof SupersededError) throw error;
          lastError = error;
          skip.add(resolved.client);
          excludeClient(videoId, resolved.client, `streaming failed: ${describe(error)}`, resolved.signed);
        }
      }
      throw lastError instanceof Error ? lastError : new Error('No YouTube client could stream this track');
    } catch (error) {
      if (!(error instanceof SupersededError)) {
        trackLog.e(`load failed: ${describe(error)}`, videoId);
      }
      throw error;
    } finally {
      if (generation === this.generation) this.loading = false;
    }
  }

  private checkCurrent(generation: number) {
    if (generation !== this.generation) throw new SupersededError('Replaced by a newer load');
  }

  private async startStream(
    player: shaka.Player,
    resolved: ResolvedPlayer,
    startSec: number,
    autoplay: boolean,
    generation: number,
  ): Promise<LoadedTrack> {
    const { videoId, client, info, signed } = resolved;
    await player.unload();
    this.adapter?.dispose();
    this.adapter = null;
    this.current = { videoId, client, signed };
    this.direct = null;

    const direct = hasDirectAudio(info);
    const manifest = direct ? await this.directManifest(resolved) : await this.sabrManifest(player, resolved);
    this.checkCurrent(generation);
    const mode = direct ? 'direct' : 'SABR';

    await timed(`${client} ${mode} load`, videoId, () =>
      player.load(`data:application/dash+xml;base64,${btoa(manifest)}`, startSec, 'application/dash+xml'),
    );
    this.checkCurrent(generation);
    const selected = this.selectAudio(player);
    const format = `${selected.label} ${mode}`;
    if (direct) this.direct = resolved;

    if (autoplay) {
      await this.audio.play().catch((error: unknown) => {
        // Autoplay without a gesture is refused; the track is loaded and the
        // play button will start it.
        if (error instanceof DOMException && error.name === 'NotAllowedError') {
          trackLog.w('autoplay was blocked by the browser; waiting for a tap', videoId);
        } else throw error;
      });
    }
    await this.firstAudio(generation);

    const basic = info.basic_info;
    return {
      videoId,
      title: basic.title ?? '',
      author: basic.author ?? '',
      durationSec: basic.duration ?? Math.round(player.seekRange().end),
      thumbnails: [...(basic.thumbnail ?? [])]
        .map((t) => ({ url: t.url, width: t.width, height: t.height }))
        .sort((a, b) => b.width - a.width),
      client,
      format,
      stream: { ...selected.stats, mode },
      loudnessDb: info.player_config?.audio_config?.loudness_db ?? null,
    };
  }

  /**
   * A plain DASH manifest over the response's own audio URLs, which Shaka
   * fetches by byte range. This is how Android plays YouTube: InnerTubeX runs
   * with SABR off and plays the direct URLs a client like VISIONOS returns.
   * YouTube.js deciphers each URL (signature and n parameter) with the player
   * script while rendering the manifest.
   */
  private async directManifest({ videoId, client, info }: ResolvedPlayer): Promise<string> {
    // The SABR adapter's dispose() unregisters Shaka's http(s) schemes
    // outright; put Shaka's own fetch plugin back before a plain load.
    for (const scheme of ['http', 'https']) {
      shaka.net.NetworkingEngine.registerScheme(
        scheme,
        shaka.net.HttpFetchPlugin.parse,
        shaka.net.NetworkingEngine.PluginPriority.FALLBACK,
      );
    }
    // BotGuard clients attach the streaming token to every media URL, as
    // InnerTubeX does on Android (`pot`, bound to the videoId).
    const pot = usesWebPo(client) ? await botguard.mint(videoId) : undefined;
    return info.toDash({
      format_filter: (format) => format.has_video || !format.has_audio,
      url_transformer: (url) => {
        if (pot) url.searchParams.set('pot', pot);
        return url;
      },
      manifest_options: { include_thumbnails: false },
    });
  }

  /**
   * The playing track's picture, if it's a music video: its video-only
   * renditions from the same response, as a DASH manifest for a second,
   * muted player. Null for a song (YouTube's square art track), for a track
   * that streams over SABR, and while nothing is loaded.
   *
   * [height] keeps only the renditions of that height, which is how a picked
   * quality is held: Shaka would otherwise drop every codec but the preferred
   * one (StreamUtils.chooseCodecsAndFilterManifest), and YouTube's H.264
   * ladder stops at 1080p, so 1440p and 2160p are only reachable with the
   * manifest cut down to them.
   */
  private inspectVideoFormats(info: YT.VideoInfo): {
    aspect: number;
    heights: StandardQualityTier[];
    maxFps: number;
    renditions: VideoRenditionInfo[];
  } | null {
    const pictures = (info.streaming_data?.adaptive_formats ?? []).filter(
      (f) => f.has_video && !f.has_audio && f.width && f.height && (f.url || f.signature_cipher || f.cipher),
    );
    const largest = [...pictures].sort((a, b) => b.width! * b.height! - a.width! * a.height!)[0];
    if (!largest || largest.width! / largest.height! < MIN_VIDEO_ASPECT) return null;

    const renditions: VideoRenditionInfo[] = [];
    for (const f of pictures) {
      const tier = standardQualityTier(f.width!, f.height!);
      if (!tier) continue;
      const mime = f.mime_type ?? '';
      const codecFamily = detectCodecFamily(mime) ?? 'avc1';
      renditions.push({
        tier,
        width: f.width!,
        height: f.height!,
        fps: normalizeSourceFps(f.fps),
        bitrate: f.bitrate ?? 0,
        codec: mime,
        codecFamily,
      });
    }
    if (!renditions.length) return null;

    const heights = [...new Set(renditions.map((r) => r.tier))].sort((a, b) => b - a);
    const maxFps = Math.max(...renditions.map((r) => r.fps), 24);
    return { aspect: largest.width! / largest.height!, heights, maxFps, renditions };
  }

  /**
   * Synchronously reports whether the currently loaded track has a playable
   * widescreen music video, without minting PoTokens or starting a video stream.
   */
  availableVideo(): AvailableVideo | null {
    const resolved = this.direct;
    if (!resolved) return null;
    const parsed = this.inspectVideoFormats(resolved.info);
    if (!parsed) return null;
    const basic = resolved.info.basic_info;
    return {
      videoId: resolved.videoId,
      aspect: parsed.aspect,
      heights: parsed.heights,
      maxFps: parsed.maxFps,
      title: basic?.title ?? null,
      channel: basic?.author ?? null,
      channelId: basic?.channel_id ?? null,
      description: basic?.short_description ?? null,
      durationSec: typeof basic?.duration === 'number' && basic.duration > 0 ? basic.duration : null,
      isLive: Boolean(basic?.is_live || basic?.is_live_content),
    };
  }

  private async buildVideoStream(
    resolved: ResolvedPlayer,
    height: number | null = null,
    capabilities: DeviceVideoCapabilities | null = null,
  ): Promise<VideoStream | null> {
    const { videoId, client, info } = resolved;
    const parsed = this.inspectVideoFormats(info);
    if (!parsed) return null;

    const wantedTier =
      height !== null && parsed.heights.includes(height as StandardQualityTier)
        ? (height as StandardQualityTier)
        : null;

    // Select a single hardware-optimal codec ladder so Shaka can seamlessly ABR-switch
    // across 360p -> 480p -> 720p -> 1080p -> 1440p -> 2160p in ONE manifest without reloading.
    const chosenFamily = chooseOptimalCodecLadder(parsed.renditions, capabilities, wantedTier);
    const ladderHasFormats =
      chosenFamily !== null && parsed.renditions.some((r) => r.codecFamily === chosenFamily);

    // Ensure Shaka's standard HTTP(S) fetch plugin stays registered as fallback for direct DASH video.
    for (const scheme of ['http', 'https']) {
      shaka.net.NetworkingEngine.registerScheme(
        scheme,
        shaka.net.HttpFetchPlugin.parse,
        shaka.net.NetworkingEngine.PluginPriority.FALLBACK,
      );
    }

    const pot = usesWebPo(client) ? await botguard.mint(videoId) : undefined;
    const manifest = await info.toDash({
      // YouTube.js drops formats this predicate returns true for.
      // Keep BOTH the official video's adaptive video ladder AND its own native audio tracks
      // so Video Song mode plays video + original audio directly from the same official video stream.
      format_filter: (format) => {
        if (format.has_audio && !format.has_video) {
          return false;
        }
        if (!format.has_video || format.has_audio || !format.width || !format.height) return true;
        const tier = standardQualityTier(format.width, format.height);
        if (!tier) return true;
        if (ladderHasFormats && chosenFamily) {
          const family = detectCodecFamily(format.mime_type) ?? 'avc1';
          if (family !== chosenFamily) return true;
        }
        return false;
      },
      url_transformer: (url) => {
        if (pot) url.searchParams.set('pot', pot);
        return url;
      },
      manifest_options: { include_thumbnails: false },
    });

    return {
      videoId,
      manifest,
      aspect: parsed.aspect,
      heights: parsed.heights,
      maxFps: parsed.maxFps,
      codecFamily: chosenFamily,
      renditions: parsed.renditions,
    };
  }

  async videoStream(
    height: number | null = null,
    capabilities: DeviceVideoCapabilities | null = null,
  ): Promise<VideoStream | null> {
    if (!this.direct) return null;
    return this.buildVideoStream(this.direct, height, capabilities);
  }

  /** Evicts a cached external video resolution (e.g. if Shaka fails to load an expired or deleted stream). */
  invalidateVideoCache(targetVideoId: string): void {
    this.videoResolvedCache.delete(targetVideoId);
  }

  /**
   * Builds a video-only muted DASH stream for any verified YouTube music video ID
   * (either the active track's own video or an official music video discovered for
   * an audio-only song), without touching or interrupting audio playback.
   */
  async videoStreamForId(
    targetVideoId: string,
    height: number | null = null,
    capabilities: DeviceVideoCapabilities | null = null,
  ): Promise<VideoStream | null> {
    if (this.direct?.videoId === targetVideoId) {
      return this.buildVideoStream(this.direct, height, capabilities);
    }
    let resolved = this.videoResolvedCache.get(targetVideoId) ?? null;
    if (!resolved) {
      const { yt, signed } = await this.preferredSession(targetVideoId);
      try {
        resolved = await resolvePlayer(yt, targetVideoId, new Set(), signed);
      } catch (error) {
        const isAuthGate =
          (error instanceof UnplayableError && error.ageGated) ||
          /sign in|not a bot|login_required|age-restricted|confirm your age/i.test(describe(error));
        if (!signed && isAuthGate) {
          const refreshed = await ensureYtAuth(true).catch(() => ytAuthSnapshot());
          if (refreshed.signedIn) {
            const signedYt = await getSignedInnertube();
            resolved = await resolvePlayer(signedYt, targetVideoId, new Set(), true).catch(() => null);
          }
        } else if (signed && !isAuthGate) {
          this.yt ??= await getInnertube();
          resolved = await resolvePlayer(this.yt, targetVideoId, new Set(), false).catch(() => null);
        } else {
          resolved = null;
        }
      }
      if (!resolved) return null;
      this.videoResolvedCache.set(targetVideoId, resolved);
      if (this.videoResolvedCache.size > 6) {
        const oldest = this.videoResolvedCache.keys().next().value;
        if (oldest !== undefined) this.videoResolvedCache.delete(oldest);
      }
    }
    const stream = await this.buildVideoStream(resolved, height, capabilities);
    if (!stream) this.videoResolvedCache.delete(targetVideoId);
    return stream;
  }

  /** The SABR session: googlevideo's adapter in front of Shaka (Kira, googlevideo's example). */
  private async sabrManifest(player: shaka.Player, { videoId, client, info, yt }: ResolvedPlayer): Promise<string> {
    const streaming = info.streaming_data!;
    const sessionClient = yt.session.context.client;
    // Kira and googlevideo's example describe the session's own client here.
    const adapter = new SabrStreamingAdapter({
      playerAdapter: new ShakaPlayerAdapter(),
      clientInfo: {
        osName: sessionClient.osName,
        osVersion: sessionClient.osVersion,
        clientName: parseInt(Constants.CLIENT_NAME_IDS[sessionClient.clientName as keyof typeof Constants.CLIENT_NAME_IDS]),
        clientVersion: sessionClient.clientVersion,
      },
    });

    // The GVS token is bound to the videoId. A cold-start token answers at
    // once and the real one is minted in the background, so a VOD never
    // waits on BotGuard (Kira).
    const coldStart = await botguard.coldStartToken(videoId);
    let webPoToken: string | undefined;
    let minting = false;
    adapter.onMintPoToken(async () => {
      if (!webPoToken && !minting) {
        minting = true;
        void botguard.mint(videoId).then((token) => {
          webPoToken = token;
          minting = false;
        });
      }
      return webPoToken ?? coldStart;
    });

    adapter.onReloadPlayerResponse(async (reloadContext) => {
      trackLog.d(`SABR asked for a fresh player response (${client})`, videoId);
      const response = await playerRequest(yt, videoId, client, reloadContext);
      const reloaded = new YT.VideoInfo([response], yt.actions, Utils.generateRandomString(16));
      adapter.setStreamingURL(await yt.session.player!.decipher(reloaded.streaming_data?.server_abr_streaming_url));
      adapter.setUstreamerConfig(
        (reloaded.player_config ?? info.player_config)?.media_common_config.media_ustreamer_request_config
          ?.video_playback_ustreamer_config,
      );
    });

    adapter.attach(player);
    this.adapter = adapter;

    adapter.setStreamingURL(await yt.session.player!.decipher(streaming.server_abr_streaming_url));
    adapter.setUstreamerConfig(info.player_config?.media_common_config.media_ustreamer_request_config?.video_playback_ustreamer_config);
    adapter.setServerAbrFormats(streaming.adaptive_formats.map(buildSabrFormat));

    return info.toDash({
      manifest_options: { is_sabr: true, captions_format: 'vtt', include_thumbnails: false },
    });
  }

  /** Picks Opus 251 (else AAC 140): the preferred codec's highest bitrate, avoiding DRC renditions. */
  private selectAudio(player: shaka.Player): { label: string; stats: Omit<StreamStats, 'mode'> } {
    const tracks = player.getVariantTracks().filter((t) => !/drc/i.test(t.originalAudioId ?? ''));
    const statsOf = (t: shaka.extern.Track) => ({
      codec: codecName(t.audioCodec),
      itag: (t.originalAudioId ?? '').split('-')[0] || null,
      bitrateKbps: Math.round((t.audioBandwidth ?? t.bandwidth) / 1000) || null,
      sampleRateHz: t.audioSamplingRate,
      channels: t.channelsCount,
    });
    for (const codec of this.preferredCodecs) {
      const best = tracks
        .filter((t) => t.audioCodec?.startsWith(codec))
        .sort((a, b) => (b.audioBandwidth ?? b.bandwidth) - (a.audioBandwidth ?? a.bandwidth))[0];
      if (best) {
        if (!best.active) player.selectVariantTrack(best, true);
        const itag = (best.originalAudioId ?? '').split('-')[0];
        return { label: `${itag} ${codec} ${Math.round((best.audioBandwidth ?? best.bandwidth) / 1000)}kbps`, stats: statsOf(best) };
      }
    }
    const active = player.getVariantTracks().find((t) => t.active);
    return active
      ? { label: `${active.originalAudioId} ${active.audioCodec}`, stats: statsOf(active) }
      : { label: 'unknown', stats: { codec: null, itag: null, bitrateKbps: null, sampleRateHz: null, channels: null } };
  }

  /** Resolves once the element has data to play, or rejects after the timeout. */
  private firstAudio(generation: number): Promise<void> {
    const audio = this.audio;
    if (audio.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const done = () => {
        clearTimeout(timer);
        audio.removeEventListener('canplay', done);
        if (generation !== this.generation) reject(new SupersededError('Replaced by a newer load'));
        else resolve();
      };
      const timer = setTimeout(() => {
        audio.removeEventListener('canplay', done);
        reject(new Error(`no audio within ${FIRST_AUDIO_TIMEOUT_MS / 1000}s`));
      }, FIRST_AUDIO_TIMEOUT_MS);
      audio.addEventListener('canplay', done);
    });
  }

  /**
   * After the track started: if googlevideo refused this client (HTTP 401/403,
   * or stream protection saying a token is required), exclude it and pick the
   * track up on the next client where it stopped. Anything else is the
   * server's pacing or a transient failure, which the failure callback retries.
   */
  private onShakaError(error: shaka.util.Error) {
    const current = this.current;
    const line = `Shaka error ${error.code} (severity ${error.severity}): ${describe(error)}`;
    if (!isRefusal(error)) {
      trackLog.d(line, current?.videoId ?? null);
      return;
    }
    trackLog.w(line, current?.videoId ?? null);
    if (this.loading || !current || error.severity !== shaka.util.Error.Severity.CRITICAL) return;
    // Recover once per track and client; later errors from the same stream are echoes.
    this.current = null;
    excludeClient(current.videoId, current.client, `stream error ${error.code}`, current.signed);
    const resumeAt = this.audio.currentTime;
    const wasPlaying = !this.audio.paused;
    this.load(current.videoId, { startSec: resumeAt, autoplay: wasPlaying })
      .then((track) => this.onRecovered(track))
      .catch((failure: unknown) => {
        if (failure instanceof SupersededError) return;
        void this.stop();
        this.onFatal(current.videoId, describe(failure), failure instanceof UnplayableError);
      });
  }

  async stop(): Promise<void> {
    this.generation++;
    this.current = null;
    this.direct = null;
    await this.player?.unload();
    this.adapter?.dispose();
    this.adapter = null;
  }
}

/** The codec under its usual name rather than its RFC 6381 string (the phone's codecLabel). */
function codecName(codec: string | null): string | null {
  if (!codec) return null;
  if (codec.startsWith('opus')) return 'Opus';
  if (codec.startsWith('mp4a')) return 'AAC';
  if (codec.startsWith('ec-3')) return 'E-AC-3';
  if (codec.startsWith('ac-3')) return 'AC-3';
  return codec.toUpperCase();
}

/** Whether the response carries audio URLs to fetch directly (VISIONOS does; the web clients only offer SABR). */
function hasDirectAudio(info: YT.VideoInfo): boolean {
  return !!info.streaming_data?.adaptive_formats.some((f) => f.has_audio && !f.has_video && (f.url || f.signature_cipher || f.cipher));
}

/** googlevideo saying no to this client, as opposed to pacing or a network blip. */
function isRefusal(error: shaka.util.Error): boolean {
  const status = error.data?.[1];
  if (error.code === shaka.util.Error.Code.BAD_HTTP_STATUS && (status === 401 || status === 403)) return true;
  // The adapter's "Server streaming error": stream protection status 3, a token is required.
  return error.code === shaka.util.Error.Code.HTTP_ERROR && error.data?.[0] === 'Server streaming error';
}

function describe(error: unknown): string {
  if (error instanceof shaka.util.Error) {
    const detail = error.data?.[1];
    const status = typeof detail === 'number' ? ` HTTP ${detail}` : detail instanceof Error ? ` (${detail.message})` : '';
    const uri = typeof error.data?.[0] === 'string' ? ` ${error.data[0].slice(0, 80)}` : '';
    return `Shaka ${error.code}${status}${uri}`;
  }
  return error instanceof Error ? error.message : String(error);
}
