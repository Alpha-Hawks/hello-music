import {
  EMPTY_YTM_TAB_STATE,
  isValidNativeToExtensionMessage,
  NATIVE_HOST_NAME,
  NATIVE_PROTOCOL_VERSION,
  type BridgeEvent,
  type BridgeRequest,
  type BridgeResponse,
  type DesktopHostStatus,
  type ExtensionToNativeMessage,
  type NativeToExtensionMessage,
  type YtmPlaybackCommand,
  type YtmTabTrackState,
} from '@hellomusic/shared/bridge';
import { YTM_INTERNAL_CHANNEL, type YtmContentCommandRequest } from '../entrypoints/ytm.content';

type BridgeHandler = (request: BridgeRequest) => Promise<BridgeResponse>;
type EventBroadcaster = (event: BridgeEvent) => void;

const HEARTBEAT_INTERVAL_MS = 10_000;
const RECONNECT_DELAYS_MS = [1500, 3000, 6000, 12_000];

let bridgeHandler: BridgeHandler | null = null;
let broadcastToPages: EventBroadcaster = () => {};

let nativePort: Browser.runtime.Port | null = null;
let reconnectAttempt = 0;
let reconnectTimer: ReturnType<typeof setTimeout> | undefined;
let heartbeatTimer: ReturnType<typeof setInterval> | undefined;
let seq = 0;

let hostStatus: DesktopHostStatus = {
  nativeHostConnected: false,
  desktopRunning: false,
  hostVersion: null,
  appVersion: null,
  problem: null,
};

/** Per-tab YouTube Music state snapshots keyed by Chrome tab ID. */
const tabStates = new Map<number, YtmTabTrackState>();
let preferredTabId: number | null = null;
let currentYtmState: YtmTabTrackState = { ...EMPTY_YTM_TAB_STATE };
let lastSentYtmJson = '';

const pendingLaunchResolvers = new Map<string, (res: { launched: boolean; error?: string }) => void>();

function pickBestTabState(): YtmTabTrackState {
  if (tabStates.size === 0) {
    return { ...EMPTY_YTM_TAB_STATE, updatedAt: Date.now() };
  }
  const entries = [...tabStates.values()];
  // Prefer a tab that is actively playing, then the most recently active preferredTabId, then any tab with a loaded track.
  const playing = entries.find((t) => t.playbackState === 'playing' || t.playbackState === 'buffering');
  if (playing) return playing;
  if (preferredTabId !== null && tabStates.has(preferredTabId)) {
    return tabStates.get(preferredTabId)!;
  }
  const withTrack = entries.find((t) => Boolean(t.title));
  return withTrack ?? entries[entries.length - 1]!;
}

function updateHostStatus(next: Partial<DesktopHostStatus>): void {
  const merged: DesktopHostStatus = { ...hostStatus, ...next };
  const changed =
    merged.nativeHostConnected !== hostStatus.nativeHostConnected ||
    merged.desktopRunning !== hostStatus.desktopRunning ||
    merged.hostVersion !== hostStatus.hostVersion ||
    merged.appVersion !== hostStatus.appVersion ||
    merged.problem !== hostStatus.problem;
  hostStatus = merged;
  if (changed) {
    broadcastToPages({ event: 'desktop.status', data: hostStatus });
  }
}

function postToNative(msg: ExtensionToNativeMessage): boolean {
  if (!nativePort) return false;
  try {
    nativePort.postMessage(msg);
    return true;
  } catch {
    return false;
  }
}

function pushYtmStateToNative(force = false): void {
  currentYtmState = pickBestTabState();
  const fingerprint = JSON.stringify({
    available: currentYtmState.available,
    userSignedIn: Boolean(currentYtmState.userSignedIn),
    tabId: currentYtmState.tabId,
    videoId: currentYtmState.videoId,
    title: currentYtmState.title,
    artist: currentYtmState.artist,
    album: currentYtmState.album,
    artworkUrl: currentYtmState.artworkUrl,
    durationSec: Math.round(currentYtmState.durationSec * 10) / 10,
    positionSec: Math.round(currentYtmState.positionSec * 4) / 4,
    playbackState: currentYtmState.playbackState,
    canPlayPause: currentYtmState.canPlayPause,
    canNext: currentYtmState.canNext,
    canPrevious: currentYtmState.canPrevious,
    canSeek: currentYtmState.canSeek,
  });
  if (!force && fingerprint === lastSentYtmJson) return;
  lastSentYtmJson = fingerprint;

  broadcastToPages({ event: 'ytm.state', data: currentYtmState });
  postToNative({
    version: NATIVE_PROTOCOL_VERSION,
    type: 'ytm.state',
    seq: ++seq,
    state: currentYtmState,
  });
}

async function refreshOpenYtmTabs(): Promise<void> {
  try {
    const tabs = await browser.tabs.query({ url: 'https://music.youtube.com/*' });
    const openIds = new Set<number>();
    for (const tab of tabs) {
      if (typeof tab.id !== 'number') continue;
      openIds.add(tab.id);
      if (!tabStates.has(tab.id)) {
        tabStates.set(tab.id, {
          ...EMPTY_YTM_TAB_STATE,
          available: true,
          tabId: tab.id,
          updatedAt: Date.now(),
        });
      }
      // Ask the content script in that tab for an immediate fresh snapshot.
      const req: YtmContentCommandRequest = {
        channel: YTM_INTERNAL_CHANNEL,
        type: 'ytm.tabCommand',
        command: { action: 'requestState' },
      };
      void browser.tabs
        .sendMessage(tab.id, req)
        .then((reply: unknown) => {
          const r = reply as { ok?: boolean; state?: Omit<YtmTabTrackState, 'tabId'> } | undefined;
          if (r?.state && typeof tab.id === 'number') {
            tabStates.set(tab.id, { ...r.state, tabId: tab.id });
            pushYtmStateToNative(true);
          }
        })
        .catch(() => undefined);
    }
    for (const existingId of [...tabStates.keys()]) {
      if (!openIds.has(existingId)) tabStates.delete(existingId);
    }
    pushYtmStateToNative(true);
  } catch {
    // Ignore tab query errors during shutdown.
  }
}

export async function executeYtmCommand(command: YtmPlaybackCommand): Promise<boolean> {
  if (command.action === 'openTab') {
    const tabs = await browser.tabs.query({ url: 'https://music.youtube.com/*' });
    const target = tabs[0];
    if (target?.id !== undefined) {
      await browser.tabs.update(target.id, { active: true });
      if (target.windowId !== undefined) {
        await browser.windows?.update?.(target.windowId, { focused: true }).catch(() => undefined);
      }
    } else {
      await browser.tabs.create({ url: 'https://music.youtube.com/' });
    }
    setTimeout(() => void refreshOpenYtmTabs(), 500);
    return true;
  }

  if (command.action === 'focusTab') {
    const tabs = await browser.tabs.query({ url: 'https://music.youtube.com/*' });
    const target = tabs.find((t) => t.id === currentYtmState.tabId) ?? tabs[0];
    if (!target?.id) return false;
    await browser.tabs.update(target.id, { active: true });
    return true;
  }

  if (command.action === 'requestState') {
    await refreshOpenYtmTabs();
    return true;
  }

  const tabs = await browser.tabs.query({ url: 'https://music.youtube.com/*' });
  const targetTab =
    tabs.find((t) => t.id === currentYtmState.tabId) ??
    tabs.find((t) => t.id === preferredTabId) ??
    tabs[0];

  if (!targetTab?.id) return false;
  const tabId = targetTab.id;

  try {
    const req: YtmContentCommandRequest = {
      channel: YTM_INTERNAL_CHANNEL,
      type: 'ytm.tabCommand',
      command,
    };
    const reply = (await browser.tabs.sendMessage(tabId, req)) as
      | { ok?: boolean; state?: Omit<YtmTabTrackState, 'tabId'> }
      | undefined;
    if (reply?.state) {
      tabStates.set(tabId, { ...reply.state, tabId });
      preferredTabId = tabId;
      pushYtmStateToNative(true);
    }
    return Boolean(reply?.ok);
  } catch {
    return false;
  }
}

function handleNativeMessage(raw: unknown): void {
  if (!isValidNativeToExtensionMessage(raw)) {
    console.warn('Hello Music: ignored invalid message from native host');
    return;
  }
  const msg: NativeToExtensionMessage = raw;
  switch (msg.type) {
    case 'host.status': {
      const becameConnected = msg.desktopRunning && !hostStatus.desktopRunning;
      updateHostStatus({
        nativeHostConnected: true,
        desktopRunning: msg.desktopRunning,
        hostVersion: msg.hostVersion,
        appVersion: msg.appVersion ?? hostStatus.appVersion,
        problem: null,
      });
      if (becameConnected) {
        // Immediately sync current YouTube Music state as soon as the Desktop App attaches to the Named Pipe.
        lastSentYtmJson = '';
        void refreshOpenYtmTabs();
      }
      break;
    }
    case 'heartbeat.ack': {
      updateHostStatus({
        nativeHostConnected: true,
        desktopRunning: msg.desktopRunning,
        problem: null,
      });
      break;
    }
    case 'ytm.command': {
      void executeYtmCommand(msg.command);
      break;
    }
    case 'bridge.request': {
      if (!bridgeHandler) return;
      void bridgeHandler(msg.request)
        .catch((err: unknown): BridgeResponse => ({
          channel: 'hellomusic-bridge',
          protocol: 1,
          direction: 'to-page',
          id: msg.request.id,
          ok: false,
          error: { code: 'internal', message: String(err) },
        }))
        .then((response) => {
          postToNative({
            version: NATIVE_PROTOCOL_VERSION,
            type: 'bridge.response',
            id: msg.id,
            response,
          });
        });
      break;
    }
    case 'desktop.launchResult': {
      const key = msg.requestId ?? 'default';
      const resolver = pendingLaunchResolvers.get(key);
      if (resolver) {
        pendingLaunchResolvers.delete(key);
        resolver({ launched: msg.launched, ...(msg.error && { error: msg.error }) });
      }
      break;
    }
  }
}

function scheduleReconnect(): void {
  clearTimeout(reconnectTimer);
  const delay = RECONNECT_DELAYS_MS[Math.min(reconnectAttempt, RECONNECT_DELAYS_MS.length - 1)]!;
  reconnectAttempt++;
  reconnectTimer = setTimeout(() => connectNativeHost(), delay);
}

export function connectNativeHost(): void {
  if (import.meta.env.FIREFOX) return;
  if (nativePort) return;
  clearTimeout(reconnectTimer);

  if (typeof browser.runtime.connectNative !== 'function') {
    updateHostStatus({
      nativeHostConnected: false,
      desktopRunning: false,
      problem: 'Native Messaging permission unavailable in this browser.',
    });
    return;
  }

  let port: Browser.runtime.Port;
  try {
    port = browser.runtime.connectNative(NATIVE_HOST_NAME);
  } catch (error) {
    updateHostStatus({
      nativeHostConnected: false,
      desktopRunning: false,
      problem: error instanceof Error ? error.message : String(error),
    });
    scheduleReconnect();
    return;
  }

  nativePort = port;
  reconnectAttempt = 0;

  port.onMessage.addListener(handleNativeMessage);
  port.onDisconnect.addListener(() => {
    const lastErr =
      (globalThis as { chrome?: { runtime?: { lastError?: { message?: string } } } }).chrome?.runtime?.lastError
        ?.message ??
      browser.runtime.lastError?.message ??
      null;
    nativePort = null;
    clearInterval(heartbeatTimer);
    heartbeatTimer = undefined;

    for (const [, resolve] of pendingLaunchResolvers) {
      resolve({ launched: false, error: lastErr ?? 'Native host disconnected' });
    }
    pendingLaunchResolvers.clear();

    updateHostStatus({
      nativeHostConnected: false,
      desktopRunning: false,
      problem: lastErr,
    });
    scheduleReconnect();
  });

  // Announce the extension & push initial YouTube Music state.
  postToNative({
    version: NATIVE_PROTOCOL_VERSION,
    type: 'hello',
    extensionId: browser.runtime.id,
    extensionVersion: browser.runtime.getManifest().version,
    sentAt: Date.now(),
  });
  lastSentYtmJson = '';
  pushYtmStateToNative(true);

  clearInterval(heartbeatTimer);
  heartbeatTimer = setInterval(() => {
    postToNative({
      version: NATIVE_PROTOCOL_VERSION,
      type: 'heartbeat',
      seq: ++seq,
      sentAt: Date.now(),
    });
  }, HEARTBEAT_INTERVAL_MS);
}

export function forwardBridgeEventToNative(event: BridgeEvent): void {
  postToNative({
    version: NATIVE_PROTOCOL_VERSION,
    type: 'bridge.event',
    payload: event,
  });
}

export function getYtmState(): YtmTabTrackState {
  return currentYtmState;
}

export function getDesktopHostStatus(): DesktopHostStatus {
  return hostStatus;
}

export function reconnectDesktopHost(): DesktopHostStatus {
  if (!nativePort) connectNativeHost();
  return hostStatus;
}

export async function launchDesktopApp(): Promise<{ launched: boolean; error?: string }> {
  if (!nativePort) {
    connectNativeHost();
  }
  if (!nativePort) {
    return {
      launched: false,
      error: hostStatus.problem ?? 'Hello Music Desktop native host is not registered.',
    };
  }
  const requestId = `launch-${Date.now().toString(36)}`;
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      pendingLaunchResolvers.delete(requestId);
      resolve({ launched: false, error: 'Timed out waiting for native host to launch Hello Music Desktop.' });
    }, 8000);
    pendingLaunchResolvers.set(requestId, (result) => {
      clearTimeout(timer);
      resolve(result);
    });
    const ok = postToNative({
      version: NATIVE_PROTOCOL_VERSION,
      type: 'desktop.launch',
      requestId,
    });
    if (!ok) {
      clearTimeout(timer);
      pendingLaunchResolvers.delete(requestId);
      resolve({ launched: false, error: 'Could not send launch message to native host.' });
    }
  });
}

export function initNativeDesktopBridge(options: {
  handleBridgeRequest: BridgeHandler;
  broadcast: EventBroadcaster;
}): void {
  bridgeHandler = options.handleBridgeRequest;
  broadcastToPages = options.broadcast;

  // Listen for live state updates pushed by `ytm.content.ts` in YouTube Music tabs.
  browser.runtime.onMessage.addListener((message: unknown, sender) => {
    if (sender.id !== browser.runtime.id) return false;
    const msg = message as { channel?: string; type?: string; state?: Omit<YtmTabTrackState, 'tabId'> } | null;
    if (!msg || msg.channel !== YTM_INTERNAL_CHANNEL || msg.type !== 'ytm.tabState' || !msg.state) {
      return false;
    }
    const tabId = sender.tab?.id;
    if (typeof tabId !== 'number') return false;
    tabStates.set(tabId, { ...msg.state, tabId });
    if (msg.state.playbackState === 'playing' || preferredTabId === null) {
      preferredTabId = tabId;
    }
    if (!nativePort) connectNativeHost();
    pushYtmStateToNative(false);
    return false;
  });

  // Clean up closed or navigated-away YouTube Music tabs immediately so stale tracks never linger.
  browser.tabs.onRemoved.addListener((tabId) => {
    if (!tabStates.has(tabId)) return;
    tabStates.delete(tabId);
    if (preferredTabId === tabId) preferredTabId = null;
    pushYtmStateToNative(true);
  });

  browser.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
    if (!tabStates.has(tabId)) return;
    const url = changeInfo.url ?? tab.url;
    if (url && !url.startsWith('https://music.youtube.com/')) {
      tabStates.delete(tabId);
      if (preferredTabId === tabId) preferredTabId = null;
      pushYtmStateToNative(true);
    }
  });

  browser.runtime.onInstalled.addListener(() => {
    connectNativeHost();
    void refreshOpenYtmTabs();
  });
  browser.runtime.onStartup.addListener(() => {
    connectNativeHost();
    void refreshOpenYtmTabs();
  });

  connectNativeHost();
  void refreshOpenYtmTabs();
}
