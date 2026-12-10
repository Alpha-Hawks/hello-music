import {
  isBridgeEventMessage,
  isBridgeRequest,
  isBridgeResponse,
  type BridgeEvent,
  type BridgeRequest,
  type BridgeResponse,
} from './protocol';

/** Registered Windows & Chromium Native Messaging host identifier. */
export const NATIVE_HOST_NAME = 'com.hellomusic.desktop';

/** Versioned JSON Native Messaging envelope version. */
export const NATIVE_PROTOCOL_VERSION = 1 as const;

/** Deterministic Chrome Extension ID derived from web/extension/dev-key/public-key.txt. */
export const STABLE_CHROME_EXTENSION_ID = 'pkddffeebcmhhanjcigilehaeonkkfih';

export type YtmPlaybackState = 'playing' | 'paused' | 'buffering' | 'idle';

/**
 * Live playback & metadata snapshot read from the active YouTube Music tab in Chrome.
 * Uses only browser-supported DOM / HTMLMediaElement / MediaSession interfaces — never
 * extracts cookies, passwords, private tokens, or DRM streams.
 */
export interface YtmTabTrackState {
  /** True when at least one https://music.youtube.com tab is open in Chrome. */
  available: boolean;
  /** True when the user is signed in to YouTube Music (detected via visible page UI, never cookies). */
  userSignedIn?: boolean;
  /** Active YouTube Music tab ID in Chrome, or null when no tab is open. */
  tabId: number | null;
  /** YouTube track videoId (`?v=...`) when present, or null. */
  videoId: string | null;
  /** Exact currently playing song title. */
  title: string;
  /** Credited artist(s). */
  artist: string;
  /** Album or movie title when shown by YouTube Music. */
  album: string | null;
  /** High-resolution URL of the exact original album artwork. */
  artworkUrl: string | null;
  /** Track duration in seconds (0 when unknown/idle). */
  durationSec: number;
  /** Current playhead position in seconds. */
  positionSec: number;
  /** Current playback status of the YouTube Music player. */
  playbackState: YtmPlaybackState;
  /** Supported transport controls on the active YouTube Music player bar. */
  canPlayPause: boolean;
  canNext: boolean;
  canPrevious: boolean;
  canSeek: boolean;
  /** Epoch milliseconds when this snapshot was sampled. */
  updatedAt: number;
}

export const EMPTY_YTM_TAB_STATE: YtmTabTrackState = {
  available: false,
  userSignedIn: false,
  tabId: null,
  videoId: null,
  title: '',
  artist: '',
  album: null,
  artworkUrl: null,
  durationSec: 0,
  positionSec: 0,
  playbackState: 'idle',
  canPlayPause: false,
  canNext: false,
  canPrevious: false,
  canSeek: false,
  updatedAt: 0,
};

export type YtmCommandAction =
  | 'play'
  | 'pause'
  | 'togglePlay'
  | 'next'
  | 'previous'
  | 'seek'
  | 'openTab'
  | 'focusTab'
  | 'requestState';

export interface YtmPlaybackCommand {
  action: YtmCommandAction;
  /** Target timestamp in seconds when `action === 'seek'`. */
  seekSec?: number;
}

/** End-to-end connection snapshot exposed to the Desktop App UI. */
export interface DesktopConnectionSnapshot {
  /** Running inside the native Tauri 2 Windows Desktop application. */
  isDesktopApp: boolean;
  /** Windows Registry & Native Messaging host manifest are registered for Chrome. */
  nativeHostRegistered: boolean;
  /** Registered Chrome Extension IDs in `allowed_origins`. */
  allowedExtensionIds: string[];
  /** Chrome Extension is actively connected through the Native Messaging Host & Named Pipe. */
  extensionConnected: boolean;
  /** Connected Chrome Extension version, when connected. */
  extensionVersion: string | null;
  /** Last heartbeat timestamp received from the Chrome Extension. */
  lastHeartbeatAt: number | null;
  /** Latest YouTube Music tab playback snapshot reported by the Chrome Extension. */
  ytm: YtmTabTrackState;
}

// ---- Versioned JSON Messages (Extension <-> Native Host <-> Desktop App) ---------

export type ExtensionToNativeMessage =
  | {
      version: typeof NATIVE_PROTOCOL_VERSION;
      type: 'hello';
      extensionId: string;
      extensionVersion: string;
      sentAt: number;
    }
  | {
      version: typeof NATIVE_PROTOCOL_VERSION;
      type: 'heartbeat';
      seq: number;
      sentAt: number;
    }
  | {
      version: typeof NATIVE_PROTOCOL_VERSION;
      type: 'ytm.state';
      seq: number;
      state: YtmTabTrackState;
    }
  | {
      version: typeof NATIVE_PROTOCOL_VERSION;
      type: 'bridge.response';
      id: string;
      response: BridgeResponse;
    }
  | {
      version: typeof NATIVE_PROTOCOL_VERSION;
      type: 'bridge.event';
      payload: BridgeEvent;
    }
  | {
      version: typeof NATIVE_PROTOCOL_VERSION;
      type: 'desktop.launch';
      requestId?: string;
    };

export type NativeToExtensionMessage =
  | {
      version: typeof NATIVE_PROTOCOL_VERSION;
      type: 'host.status';
      hostVersion: string;
      desktopRunning: boolean;
      pipeConnected: boolean;
      appVersion?: string | null;
      sentAt: number;
    }
  | {
      version: typeof NATIVE_PROTOCOL_VERSION;
      type: 'heartbeat.ack';
      seq: number;
      desktopRunning: boolean;
      sentAt: number;
    }
  | {
      version: typeof NATIVE_PROTOCOL_VERSION;
      type: 'ytm.command';
      requestId: string;
      command: YtmPlaybackCommand;
    }
  | {
      version: typeof NATIVE_PROTOCOL_VERSION;
      type: 'bridge.request';
      id: string;
      request: BridgeRequest;
    }
  | {
      version: typeof NATIVE_PROTOCOL_VERSION;
      type: 'desktop.launchResult';
      requestId?: string;
      launched: boolean;
      error?: string;
    };

/** Validates a 32-character lowercase Chrome Extension ID (`a`–`p`). */
export function isValidChromeExtensionId(id: string): boolean {
  return /^[a-p]{32}$/.test(id.trim());
}

export function isValidYtmTabTrackState(value: unknown): value is YtmTabTrackState {
  if (!value || typeof value !== 'object') return false;
  const s = value as Partial<YtmTabTrackState>;
  return (
    typeof s.available === 'boolean' &&
    (s.tabId === null || typeof s.tabId === 'number') &&
    (s.videoId === null || typeof s.videoId === 'string') &&
    typeof s.title === 'string' &&
    typeof s.artist === 'string' &&
    (s.album === null || typeof s.album === 'string') &&
    (s.artworkUrl === null || typeof s.artworkUrl === 'string') &&
    typeof s.durationSec === 'number' &&
    Number.isFinite(s.durationSec) &&
    typeof s.positionSec === 'number' &&
    Number.isFinite(s.positionSec) &&
    (s.playbackState === 'playing' ||
      s.playbackState === 'paused' ||
      s.playbackState === 'buffering' ||
      s.playbackState === 'idle') &&
    typeof s.canPlayPause === 'boolean' &&
    typeof s.canNext === 'boolean' &&
    typeof s.canPrevious === 'boolean' &&
    typeof s.canSeek === 'boolean' &&
    typeof s.updatedAt === 'number'
  );
}

export function isValidExtensionToNativeMessage(value: unknown): value is ExtensionToNativeMessage {
  if (!value || typeof value !== 'object') return false;
  const msg = value as Partial<ExtensionToNativeMessage>;
  if (msg.version !== NATIVE_PROTOCOL_VERSION || typeof msg.type !== 'string') return false;
  switch (msg.type) {
    case 'hello':
      return typeof msg.extensionId === 'string' && typeof msg.extensionVersion === 'string';
    case 'heartbeat':
      return typeof msg.seq === 'number' && typeof msg.sentAt === 'number';
    case 'ytm.state':
      return typeof msg.seq === 'number' && isValidYtmTabTrackState(msg.state);
    case 'bridge.response':
      return typeof msg.id === 'string' && isBridgeResponse(msg.response);
    case 'bridge.event':
      return isBridgeEventMessage({ channel: 'hellomusic-bridge', direction: 'event', payload: msg.payload });
    case 'desktop.launch':
      return msg.requestId === undefined || typeof msg.requestId === 'string';
    default:
      return false;
  }
}

export function isValidNativeToExtensionMessage(value: unknown): value is NativeToExtensionMessage {
  if (!value || typeof value !== 'object') return false;
  const msg = value as Partial<NativeToExtensionMessage>;
  if (msg.version !== NATIVE_PROTOCOL_VERSION || typeof msg.type !== 'string') return false;
  switch (msg.type) {
    case 'host.status':
      return (
        typeof msg.hostVersion === 'string' &&
        typeof msg.desktopRunning === 'boolean' &&
        typeof msg.pipeConnected === 'boolean'
      );
    case 'heartbeat.ack':
      return typeof msg.seq === 'number' && typeof msg.desktopRunning === 'boolean';
    case 'ytm.command':
      return (
        typeof msg.requestId === 'string' &&
        !!msg.command &&
        typeof msg.command === 'object' &&
        typeof (msg.command as YtmPlaybackCommand).action === 'string'
      );
    case 'bridge.request':
      return typeof msg.id === 'string' && isBridgeRequest(msg.request);
    case 'desktop.launchResult':
      return typeof msg.launched === 'boolean';
    default:
      return false;
  }
}
