import type { YtmPlaybackCommand, YtmPlaybackState, YtmTabTrackState } from '@hellomusic/shared/bridge';

/**
 * Internal extension-only messages exchanged between `ytm.content.ts` (on
 * `https://music.youtube.com/*`) and the MV3 background service worker.
 */
export const YTM_INTERNAL_CHANNEL = 'hellomusic-ytm-internal';

export interface YtmContentStatePush {
  channel: typeof YTM_INTERNAL_CHANNEL;
  type: 'ytm.tabState';
  state: Omit<YtmTabTrackState, 'tabId'>;
}

export interface YtmContentCommandRequest {
  channel: typeof YTM_INTERNAL_CHANNEL;
  type: 'ytm.tabCommand';
  command: YtmPlaybackCommand;
}

/** Upgrades a Google/YouTube Music album artwork thumbnail URL to high-res without changing its identity. */
function upgradeExactArtworkUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.startsWith('data:')) return null;
  // lh3.googleusercontent.com / yt3.ggpht.com size parameters: preserve exact image asset, request w1200-h1200.
  if (/googleusercontent\.com|ggpht\.com/.test(trimmed)) {
    return trimmed.replace(/=w\d+-h\d+([^/?#]*)$/, '=w1200-h1200$1').replace(/=s\d+([^/?#]*)$/, '=s1200$1');
  }
  return trimmed;
}

function parseClockSeconds(clock: string): number {
  const parts = clock
    .trim()
    .split(':')
    .map((p) => Number(p.trim()));
  if (parts.some((n) => !Number.isFinite(n) || n < 0)) return 0;
  if (parts.length === 3) return parts[0]! * 3600 + parts[1]! * 60 + parts[2]!;
  if (parts.length === 2) return parts[0]! * 60 + parts[1]!;
  return parts[0] ?? 0;
}

function parsePlayerBarTimes(bar: Element | null): { positionSec: number; durationSec: number } {
  const raw = bar?.querySelector('.time-info')?.textContent ?? '';
  const [posRaw, durRaw] = raw.split('/');
  if (!posRaw || !durRaw) return { positionSec: 0, durationSec: 0 };
  return {
    positionSec: parseClockSeconds(posRaw),
    durationSec: parseClockSeconds(durRaw),
  };
}

function extractVideoId(bar: Element | null): string | null {
  try {
    const fromUrl = new URL(window.location.href).searchParams.get('v');
    if (fromUrl) return fromUrl;
  } catch {
    // Ignore malformed location
  }
  const watchAnchors = bar
    ? Array.from(bar.querySelectorAll<HTMLAnchorElement>('a[href*="watch?v="]'))
    : Array.from(document.querySelectorAll<HTMLAnchorElement>('ytmusic-player-bar a[href*="watch?v="], a.ytp-title-link[href*="watch?v="]'));
  for (const anchor of watchAnchors) {
    try {
      const id = new URL(anchor.href, window.location.origin).searchParams.get('v');
      if (id) return id;
    } catch {
      continue;
    }
  }
  const moviePlayer = document.querySelector<HTMLElement>('#movie_player');
  const videoDataId = moviePlayer?.getAttribute('video-id');
  return videoDataId?.trim() || null;
}

function extractBylineArtistAndAlbum(bar: Element | null): { artist: string; album: string | null } {
  const meta = navigator.mediaSession?.metadata;
  const mediaArtist = meta?.artist?.trim() ?? '';
  const mediaAlbum = meta?.album?.trim() || null;

  const byline = bar?.querySelector('.byline.ytmusic-player-bar, .subtitle.ytmusic-player-bar .byline');
  if (!byline) {
    return { artist: mediaArtist, album: mediaAlbum };
  }

  const anchors = Array.from(byline.querySelectorAll<HTMLAnchorElement>('a'));
  const artistParts: string[] = [];
  let album: string | null = mediaAlbum;

  for (const a of anchors) {
    const text = a.textContent?.trim() ?? '';
    if (!text) continue;
    const href = a.getAttribute('href') ?? '';
    if (href.includes('browse/MPREb_') || href.includes('browse/FEmusic_library_privately_owned_release')) {
      album ??= text;
    } else if (href.includes('channel/') || href.includes('browse/UC') || !href.includes('browse/')) {
      artistParts.push(text);
    }
  }

  const rawByline = (byline.textContent ?? '')
    .split(/•|\u2022/)
    .map((s) => s.trim())
    .filter(Boolean);

  const artist = mediaArtist || artistParts.join(', ') || rawByline[0] || '';
  if (!album && rawByline.length >= 2) {
    const candidate = rawByline[1]!;
    if (!/^\d{4}$/.test(candidate) && !/views|likes/i.test(candidate)) {
      album = candidate;
    }
  }
  return { artist, album };
}

function extractArtworkUrl(bar: Element | null): string | null {
  const meta = navigator.mediaSession?.metadata;
  if (meta?.artwork?.length) {
    // Pick the largest artwork entry provided by YouTube Music's own MediaSession metadata.
    const sorted = [...meta.artwork].sort((a, b) => {
      const sizeA = Number((a.sizes ?? '0x0').split('x')[0]) || 0;
      const sizeB = Number((b.sizes ?? '0x0').split('x')[0]) || 0;
      return sizeB - sizeA;
    });
    const best = upgradeExactArtworkUrl(sorted[0]?.src);
    if (best) return best;
  }
  const barImg = bar?.querySelector<HTMLImageElement>('img.image.ytmusic-player-bar, .thumbnail-image-wrapper img');
  return upgradeExactArtworkUrl(barImg?.src);
}

function detectYoutubeMusicSignedIn(): boolean {
  // Strictly UI/DOM-based detection (never reads cookies, tokens, or credentials):
  // When signed out, YouTube Music renders a visible `a.sign-in-link` pointing to accounts.google.com/ServiceLogin.
  // When signed in, YouTube Music renders the avatar button inside `ytmusic-settings-button`.
  const signInLink = document.querySelector<HTMLAnchorElement>(
    'ytmusic-nav-bar a.sign-in-link, a[href*="accounts.google.com/ServiceLogin"]',
  );
  if (signInLink && signInLink.offsetParent !== null) {
    return false;
  }
  const avatarImg = document.querySelector<HTMLImageElement>(
    'ytmusic-settings-button yt-img-shadow img#img, ytmusic-settings-button img',
  );
  if (avatarImg && Boolean(avatarImg.getAttribute('src'))) {
    return true;
  }
  const accountBtn = document.querySelector('ytmusic-settings-button tp-yt-paper-icon-button[aria-label]');
  return Boolean(accountBtn && !signInLink);
}

function readSnapshot(): Omit<YtmTabTrackState, 'tabId'> {
  const bar = document.querySelector('ytmusic-player-bar');
  const video = document.querySelector<HTMLVideoElement>('video.html5-main-video, video');
  const meta = navigator.mediaSession?.metadata;
  const userSignedIn = detectYoutubeMusicSignedIn();

  const domTitle = bar?.querySelector('.title.ytmusic-player-bar')?.textContent?.trim() ?? '';
  const title = (meta?.title?.trim() || domTitle).trim();
  const { artist, album } = extractBylineArtistAndAlbum(bar);
  const artworkUrl = extractArtworkUrl(bar);
  const videoId = extractVideoId(bar);

  const clock = parsePlayerBarTimes(bar);
  const rawDuration = video && Number.isFinite(video.duration) && video.duration > 0 ? video.duration : clock.durationSec;
  const rawPosition = video && Number.isFinite(video.currentTime) && video.currentTime >= 0 ? video.currentTime : clock.positionSec;

  const hasTrack = Boolean(title && (videoId || artist || rawDuration > 0));
  let playbackState: YtmPlaybackState = 'idle';
  if (hasTrack) {
    if (video) {
      if (video.paused || video.ended) {
        playbackState = 'paused';
      } else if (video.readyState < 2) {
        playbackState = 'buffering';
      } else {
        playbackState = 'playing';
      }
    } else if (navigator.mediaSession?.playbackState === 'playing') {
      playbackState = 'playing';
    } else {
      playbackState = 'paused';
    }
  }

  const playPauseBtn = bar?.querySelector<HTMLElement>('#play-pause-button');
  const nextBtn = bar?.querySelector<HTMLElement>('.next-button');
  const prevBtn = bar?.querySelector<HTMLElement>('.previous-button');

  return {
    available: true,
    userSignedIn,
    videoId: hasTrack ? videoId : null,
    title: hasTrack ? title : '',
    artist: hasTrack ? artist : '',
    album: hasTrack ? album : null,
    artworkUrl: hasTrack ? artworkUrl : null,
    durationSec: hasTrack ? Math.max(0, rawDuration) : 0,
    positionSec: hasTrack ? Math.max(0, Math.min(rawPosition, rawDuration || rawPosition)) : 0,
    playbackState,
    canPlayPause: hasTrack && Boolean(playPauseBtn || video),
    canNext: hasTrack && Boolean(nextBtn && !nextBtn.hasAttribute('disabled')),
    canPrevious: hasTrack && Boolean(prevBtn && !prevBtn.hasAttribute('disabled')),
    canSeek: hasTrack && Boolean(video && Number.isFinite(video.duration) && video.duration > 0),
    updatedAt: Date.now(),
  };
}

export default defineContentScript({
  matches: ['https://music.youtube.com/*'],
  runAt: 'document_idle',
  main() {
    let lastFingerprint = '';
    let lastPositionSent = -1;
    let lastSentAt = 0;
    let commandGuardUntil = 0;
    let boundVideo: HTMLVideoElement | null = null;

    function fingerprintOf(s: Omit<YtmTabTrackState, 'tabId'>): string {
      return [
        s.userSignedIn ? 'signed' : 'anon',
        s.videoId ?? '',
        s.title,
        s.artist,
        s.album ?? '',
        s.artworkUrl ?? '',
        s.playbackState,
        Math.round(s.durationSec),
        s.canPlayPause ? '1' : '0',
        s.canNext ? '1' : '0',
        s.canPrevious ? '1' : '0',
      ].join('|');
    }

    function pushState(force = false): void {
      const state = readSnapshot();
      const fp = fingerprintOf(state);
      const now = Date.now();
      const posDelta = Math.abs(state.positionSec - lastPositionSent);
      const changed = fp !== lastFingerprint;
      // Avoid duplicate events: send immediately on metadata/state change or seek jump (>1.6s),
      // and at most once every ~1s while actively playing.
      if (!force && !changed) {
        if (state.playbackState !== 'playing' && posDelta < 1.0) return;
        if (posDelta < 0.85 && now - lastSentAt < 950) return;
      }

      lastFingerprint = fp;
      lastPositionSent = state.positionSec;
      lastSentAt = now;

      const msg: YtmContentStatePush = {
        channel: YTM_INTERNAL_CHANNEL,
        type: 'ytm.tabState',
        state,
      };
      void browser.runtime.sendMessage(msg).catch(() => undefined);
    }

    function bindVideoListeners(): void {
      const video = document.querySelector<HTMLVideoElement>('video.html5-main-video, video');
      if (video === boundVideo) return;
      boundVideo = video;
      if (!video) return;

      const onImmediateEvent = () => pushState(true);
      const onSeeked = () => {
        if (Date.now() < commandGuardUntil) return;
        pushState(true);
      };

      for (const evt of ['play', 'pause', 'playing', 'waiting', 'durationchange', 'loadedmetadata', 'ended', 'emptied']) {
        video.addEventListener(evt, onImmediateEvent, { passive: true });
      }
      video.addEventListener('seeked', onSeeked, { passive: true });
    }

    function executeCommand(command: YtmPlaybackCommand): boolean {
      const bar = document.querySelector('ytmusic-player-bar');
      const video = document.querySelector<HTMLVideoElement>('video.html5-main-video, video');
      const playPauseBtn = bar?.querySelector<HTMLElement>('#play-pause-button');
      const nextBtn = bar?.querySelector<HTMLElement>('.next-button');
      const prevBtn = bar?.querySelector<HTMLElement>('.previous-button');

      switch (command.action) {
        case 'play': {
          if (video && video.paused) {
            if (playPauseBtn) playPauseBtn.click();
            else void video.play().catch(() => undefined);
          } else if (!video && playPauseBtn) {
            playPauseBtn.click();
          }
          setTimeout(() => pushState(true), 60);
          return true;
        }
        case 'pause': {
          if (video && !video.paused) {
            if (playPauseBtn) playPauseBtn.click();
            else video.pause();
          }
          setTimeout(() => pushState(true), 60);
          return true;
        }
        case 'togglePlay': {
          if (playPauseBtn) playPauseBtn.click();
          else if (video) {
            if (video.paused) void video.play().catch(() => undefined);
            else video.pause();
          }
          setTimeout(() => pushState(true), 60);
          return true;
        }
        case 'next': {
          if (!nextBtn) return false;
          nextBtn.click();
          setTimeout(() => pushState(true), 120);
          return true;
        }
        case 'previous': {
          if (!prevBtn) return false;
          prevBtn.click();
          setTimeout(() => pushState(true), 120);
          return true;
        }
        case 'seek': {
          if (!video || typeof command.seekSec !== 'number' || !Number.isFinite(command.seekSec)) return false;
          const max = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : command.seekSec;
          const clamped = Math.max(0, Math.min(command.seekSec, max));
          commandGuardUntil = Date.now() + 450;
          video.currentTime = clamped;
          lastPositionSent = clamped;
          setTimeout(() => pushState(true), 50);
          return true;
        }
        case 'requestState': {
          pushState(true);
          return true;
        }
        default:
          return false;
      }
    }

    browser.runtime.onMessage.addListener((message: unknown, sender, sendResponse) => {
      if (sender.id !== browser.runtime.id) return false;
      const msg = message as Partial<YtmContentCommandRequest> | null;
      if (!msg || msg.channel !== YTM_INTERNAL_CHANNEL || msg.type !== 'ytm.tabCommand' || !msg.command) {
        return false;
      }
      const ok = executeCommand(msg.command);
      sendResponse({ ok, state: readSnapshot() });
      return false;
    });

    bindVideoListeners();
    const observer = new MutationObserver(() => {
      bindVideoListeners();
      pushState(false);
    });
    observer.observe(document.documentElement, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
      attributeFilter: ['src', 'title', 'aria-label', 'video-id'],
    });

    const interval = window.setInterval(() => {
      bindVideoListeners();
      pushState(false);
    }, 1000);

    window.addEventListener('beforeunload', () => {
      window.clearInterval(interval);
      observer.disconnect();
    });

    // Initial push once the YouTube Music page settles.
    pushState(true);
  },
});
