import { create } from 'zustand';
import {
  EMPTY_YTM_TAB_STATE,
  STABLE_CHROME_EXTENSION_ID,
  type YtmPlaybackCommand,
  type YtmTabTrackState,
} from '@hellomusic/shared/bridge';
import { getBridge } from '@/extension/bridge';
import { extensionQueryKey } from '@/extension/useExtension';
import { ytAuthQueryKey } from '@/extension/useYtAuth';
import { queryClient } from '@/lib/queryClient';
import {
  fetchDesktopStatus,
  isTauriDesktop,
  registerDesktopNativeHost,
  sendDesktopYtmCommand,
  tauriListen,
  type ExtendedDesktopSnapshot,
} from './tauriClient';

export type PlaybackConnectionMode = 'standalone' | 'ytm-connected';

const SETUP_DONE_KEY = 'hellomusic:desktop:setupComplete';

function loadSetupCompleted(): boolean {
  try {
    return localStorage.getItem(SETUP_DONE_KEY) === '1';
  } catch {
    return false;
  }
}

export interface DesktopStoreState {
  isDesktopApp: boolean;
  online: boolean;
  nativeHostRegistered: boolean;
  nativeHostManifestPath: string | null;
  unpackedExtensionDir: string | null;
  allowedExtensionIds: string[];
  extensionConnected: boolean;
  extensionVersion: string | null;
  lastHeartbeatAt: number | null;
  ytm: YtmTabTrackState;
  /** Active unified player mode: 'standalone' or 'ytm-connected'. */
  mode: PlaybackConnectionMode;
  /** True if the user explicitly switched back to standalone while YTM was paused/open. */
  userForcedStandalone: boolean;
  /** First-launch setup modal visibility. */
  setupOpen: boolean;
  setupCompleted: boolean;

  setSetupOpen: (open: boolean) => void;
  completeSetup: () => void;
  setMode: (mode: PlaybackConnectionMode) => void;
  refreshStatus: () => Promise<void>;
  repairNativeHost: (extraExtensionId?: string) => Promise<ExtendedDesktopSnapshot>;
  sendYtmCommand: (command: YtmPlaybackCommand) => Promise<boolean>;
}

export const useDesktopConnection = create<DesktopStoreState>((set, get) => ({
  isDesktopApp: isTauriDesktop(),
  online: typeof navigator === 'undefined' ? true : navigator.onLine !== false,
  nativeHostRegistered: false,
  nativeHostManifestPath: null,
  unpackedExtensionDir: null,
  allowedExtensionIds: [STABLE_CHROME_EXTENSION_ID],
  extensionConnected: false,
  extensionVersion: null,
  lastHeartbeatAt: null,
  ytm: { ...EMPTY_YTM_TAB_STATE },
  mode: 'standalone',
  userForcedStandalone: false,
  setupOpen: isTauriDesktop() && !loadSetupCompleted(),
  setupCompleted: loadSetupCompleted(),

  setSetupOpen(setupOpen) {
    set({ setupOpen });
  },

  completeSetup() {
    try {
      localStorage.setItem(SETUP_DONE_KEY, '1');
    } catch {
      // Ignore restricted storage
    }
    set({ setupCompleted: true, setupOpen: false });
  },

  setMode(mode) {
    set({ mode, userForcedStandalone: mode === 'standalone' });
  },

  async refreshStatus() {
    if (isTauriDesktop()) {
      const snap = await fetchDesktopStatus().catch(() => null);
      if (snap) applyDesktopSnapshot(snap);
      return;
    }
    // Browser dev fallback: query connected extension directly if present.
    const bridge = getBridge();
    if (!bridge || bridge.transport === 'local') {
      set({ extensionConnected: false, ytm: { ...EMPTY_YTM_TAB_STATE }, mode: 'standalone' });
      return;
    }
    try {
      const ytm = await bridge.call('ytm.getState', {}, { timeoutMs: 2000 });
      applyYtmUpdate(ytm, true);
    } catch {
      // Extension doesn't expose ytm.getState yet
    }
  },

  async repairNativeHost(extraExtensionId?: string) {
    const snap = await registerDesktopNativeHost(extraExtensionId);
    applyDesktopSnapshot(snap);
    return snap;
  },

  async sendYtmCommand(command) {
    if (isTauriDesktop()) {
      return sendDesktopYtmCommand(command).catch(() => false);
    }
    const bridge = getBridge();
    if (!bridge || bridge.transport === 'local') {
      if (command.action === 'openTab') {
        window.open('https://music.youtube.com/', '_blank', 'noopener,noreferrer');
        return true;
      }
      return false;
    }
    const res = await bridge.call('ytm.command', command, { timeoutMs: 3000 }).catch(() => ({ ok: false }));
    return res.ok;
  },
}));

let onYtmSyncCallback: ((ytm: YtmTabTrackState, extensionConnected: boolean) => void) | null = null;

/** Registered by `state/player.ts` so incoming YouTube Music states synchronize the Unified Music Player. */
export function registerUnifiedPlayerSync(
  cb: (ytm: YtmTabTrackState, extensionConnected: boolean) => void,
): void {
  onYtmSyncCallback = cb;
}

function applyYtmUpdate(ytm: YtmTabTrackState, extensionConnected: boolean): void {
  const prev = useDesktopConnection.getState();
  let nextMode = prev.mode;
  let forcedStandalone = prev.userForcedStandalone;

  if (!extensionConnected || !ytm.available || !ytm.title) {
    nextMode = 'standalone';
  } else if (ytm.playbackState === 'playing' || ytm.playbackState === 'buffering') {
    // Active playback in YouTube Music automatically activates Connected Mode and prevents duplicate audio.
    nextMode = 'ytm-connected';
    forcedStandalone = false;
  } else if (!forcedStandalone && prev.mode === 'ytm-connected') {
    nextMode = 'ytm-connected';
  }

  useDesktopConnection.setState({
    extensionConnected,
    ytm,
    mode: nextMode,
    userForcedStandalone: forcedStandalone,
  });

  onYtmSyncCallback?.(ytm, extensionConnected && nextMode === 'ytm-connected');
}

function applyDesktopSnapshot(snap: ExtendedDesktopSnapshot): void {
  const prevConnected = useDesktopConnection.getState().extensionConnected;
  useDesktopConnection.setState({
    isDesktopApp: snap.isDesktopApp,
    nativeHostRegistered: snap.nativeHostRegistered,
    nativeHostManifestPath: snap.nativeHostManifestPath ?? null,
    unpackedExtensionDir: snap.unpackedExtensionDir ?? null,
    allowedExtensionIds: snap.allowedExtensionIds,
    extensionConnected: snap.extensionConnected,
    extensionVersion: snap.extensionVersion,
    lastHeartbeatAt: snap.lastHeartbeatAt,
  });
  applyYtmUpdate(snap.ytm, snap.extensionConnected);

  // When the Chrome Extension connects or disconnects over Native Messaging, refresh extension & auth queries!
  if (prevConnected !== snap.extensionConnected) {
    void queryClient.invalidateQueries({ queryKey: extensionQueryKey });
    void queryClient.invalidateQueries({ queryKey: ytAuthQueryKey });
  }
}

let started = false;

/** Starts real-time Tauri IPC & network connectivity listeners once on application boot. */
export function startDesktopConnectionMonitor(): () => void {
  if (started || typeof window === 'undefined') return () => {};
  started = true;

  const onOnline = () => useDesktopConnection.setState({ online: true });
  const onOffline = () => useDesktopConnection.setState({ online: false });
  window.addEventListener('online', onOnline);
  window.addEventListener('offline', onOffline);

  const unlisteners: (() => void)[] = [];

  if (isTauriDesktop()) {
    void useDesktopConnection.getState().refreshStatus();
    unlisteners.push(
      tauriListen<ExtendedDesktopSnapshot>('desktop://connection', (snap) => {
        applyDesktopSnapshot(snap);
      }),
    );
    unlisteners.push(
      tauriListen<YtmTabTrackState>('desktop://ytm-state', (ytm) => {
        applyYtmUpdate(ytm, true);
      }),
    );
    const poll = window.setInterval(() => {
      void useDesktopConnection.getState().refreshStatus();
    }, 6000);
    unlisteners.push(() => window.clearInterval(poll));
  } else {
    void useDesktopConnection.getState().refreshStatus();
  }

  return () => {
    started = false;
    window.removeEventListener('online', onOnline);
    window.removeEventListener('offline', onOffline);
    for (const fn of unlisteners) fn();
  };
}
