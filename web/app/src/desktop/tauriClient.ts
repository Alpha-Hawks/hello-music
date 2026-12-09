import {
  BRIDGE_CHANNEL,
  BRIDGE_PROTOCOL,
  BridgeCallError,
  EMPTY_YTM_TAB_STATE,
  isBridgeResponse,
  type Bridge,
  type BridgeEvent,
  type BridgeMethod,
  type BridgeRequest,
  type BridgeResponse,
  type DesktopConnectionSnapshot,
  type ParamsOf,
  type ResultOf,
  type YtmPlaybackCommand,
} from '@hellomusic/shared/bridge';

interface TauriCoreGlobal {
  invoke<T = unknown>(cmd: string, args?: Record<string, unknown>): Promise<T>;
}

interface TauriEventGlobal {
  listen<T = unknown>(
    event: string,
    handler: (event: { event: string; payload: T }) => void,
  ): Promise<() => void>;
}

interface TauriGlobal {
  core?: TauriCoreGlobal;
  event?: TauriEventGlobal;
}

export interface ExtendedDesktopSnapshot extends DesktopConnectionSnapshot {
  nativeHostManifestPath?: string | null;
  unpackedExtensionDir?: string | null;
}

function getTauri(): TauriGlobal | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as { __TAURI__?: TauriGlobal; __TAURI_INTERNALS__?: { invoke?: TauriCoreGlobal['invoke'] } };
  if (w.__TAURI__?.core) return w.__TAURI__;
  if (w.__TAURI_INTERNALS__?.invoke) {
    return {
      core: { invoke: w.__TAURI_INTERNALS__.invoke.bind(w.__TAURI_INTERNALS__) },
      event: w.__TAURI__?.event,
    };
  }
  return null;
}

/** True when running inside the native Tauri 2 Windows Desktop application. */
export function isTauriDesktop(): boolean {
  return getTauri() !== null;
}

export async function tauriInvoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const tauri = getTauri();
  if (!tauri?.core) throw new Error('Not running inside Hello Music Desktop');
  return tauri.core.invoke<T>(cmd, args);
}

export function tauriListen<T>(eventName: string, callback: (payload: T) => void): () => void {
  const tauri = getTauri();
  if (!tauri?.event?.listen) return () => {};
  let disposed = false;
  let unlistenFn: (() => void) | null = null;
  void tauri.event
    .listen<T>(eventName, (evt) => {
      if (!disposed) callback(evt.payload);
    })
    .then((fn) => {
      if (disposed) fn();
      else unlistenFn = fn;
    })
    .catch(() => undefined);
  return () => {
    disposed = true;
    unlistenFn?.();
  };
}

export async function fetchDesktopStatus(): Promise<ExtendedDesktopSnapshot> {
  if (!isTauriDesktop()) {
    return {
      isDesktopApp: false,
      nativeHostRegistered: false,
      nativeHostManifestPath: null,
      unpackedExtensionDir: null,
      allowedExtensionIds: [],
      extensionConnected: false,
      extensionVersion: null,
      lastHeartbeatAt: null,
      ytm: { ...EMPTY_YTM_TAB_STATE },
    };
  }
  return tauriInvoke<ExtendedDesktopSnapshot>('desktop_get_status');
}

export async function registerDesktopNativeHost(extraExtensionId?: string): Promise<ExtendedDesktopSnapshot> {
  return tauriInvoke<ExtendedDesktopSnapshot>('desktop_register_native_host', {
    extraExtensionId: extraExtensionId?.trim() || null,
  });
}

export async function sendDesktopYtmCommand(command: YtmPlaybackCommand): Promise<boolean> {
  if (isTauriDesktop()) {
    return tauriInvoke<boolean>('desktop_ytm_command', { command });
  }
  return false;
}

export async function openExternalDesktopUrl(url: string): Promise<void> {
  if (isTauriDesktop()) {
    await tauriInvoke<void>('desktop_open_external_url', { url });
    return;
  }
  window.open(url, '_blank', 'noopener,noreferrer');
}

export async function openChromeExtensionsPage(): Promise<boolean> {
  if (!isTauriDesktop()) return false;
  return tauriInvoke<boolean>('desktop_open_chrome_extensions_page');
}

export async function openBundledExtensionFolder(): Promise<string> {
  return tauriInvoke<string>('desktop_open_extension_folder');
}

let seq = 0;

/**
 * Tauri Desktop Native Bridge: routes `BridgeMethods` over Named Pipe <-> Native Messaging Host
 * to the connected Chrome Extension, and seamlessly falls back to Tauri's in-process standalone
 * handler when Chrome or the extension is closed.
 */
export const tauriNativeBridge: Bridge = {
  transport: 'native',
  async call<M extends BridgeMethod>(
    method: M,
    params: ParamsOf<M>,
    options?: { timeoutMs?: number; signal?: AbortSignal },
  ): Promise<ResultOf<M>> {
    const id = `tauri-${Date.now().toString(36)}-${(seq++).toString(36)}`;
    const request: BridgeRequest<M> = {
      channel: BRIDGE_CHANNEL,
      protocol: BRIDGE_PROTOCOL,
      direction: 'to-extension',
      id,
      method,
      params,
    };
    const timeoutMs = options?.timeoutMs ?? 20_000;
    const raw = await tauriInvoke<unknown>('desktop_bridge_call', { request, timeoutMs });
    if (!isBridgeResponse(raw)) {
      throw new BridgeCallError('protocol', 'Invalid bridge response from desktop host');
    }
    const resp = raw as BridgeResponse<M>;
    if (resp.ok) return resp.result;
    throw new BridgeCallError(resp.error.code, resp.error.message);
  },
  subscribe(listener: (event: BridgeEvent) => void): () => void {
    return tauriListen<BridgeEvent>('desktop://bridge-event', (payload) => {
      if (payload && typeof payload === 'object' && typeof payload.event === 'string') {
        listener(payload);
      }
    });
  },
};
