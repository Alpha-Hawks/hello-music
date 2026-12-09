import { BridgeCallError, type Bridge, type DetectedExtension } from '@hellomusic/shared/bridge';
import { isTauriDesktop, tauriNativeBridge } from '@/desktop/tauriClient';

/**
 * The page side of the local/desktop stand-in for the extension
 * (app/localProxy.ts in dev; in-process `hmproxy://` custom URI scheme inside
 * the native Tauri 2 Windows Desktop app — zero open network ports!).
 */

function proxyPrefix(): string {
  return isTauriDesktop() ? 'http://hmproxy.localhost/proxy/' : '/__proxy/';
}

function bridgeEndpoint(): string {
  return isTauriDesktop() ? 'http://hmproxy.localhost/bridge' : '/__bridge';
}

function needsProxy(url: URL): boolean {
  const host = url.hostname;
  if (url.protocol !== 'https:') return false;
  if (host.endsWith('.googlevideo.com')) return true;
  if (host === 'music.youtube.com' || host === 's.youtube.com') return true;
  if (host === 'www.youtube.com' || host === 'youtube.com') {
    // BotGuard's Create allows any origin on its own; the page calls it directly.
    return !url.pathname.startsWith('/api/jnn/');
  }
  return false;
}

/** [input]'s URL through the local/desktop proxy when it's one the extension used to handle, else null. */
function proxied(raw: string): string | null {
  let url: URL;
  try {
    url = new URL(raw, location.href);
  } catch {
    return null;
  }
  return needsProxy(url) ? `${proxyPrefix()}${encodeURIComponent(url.toString())}` : null;
}

let installed = false;
let proxyEnabled = true;

/** Routes the page's fetch and XHR calls to YouTube through the local proxy. */
export function installLocalProxy(): void {
  if (installed || typeof window === 'undefined') return;
  installed = true;

  const nativeFetch = window.fetch.bind(window);
  window.fetch = (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    if (!proxyEnabled) return nativeFetch(input, init);
    const raw = input instanceof Request ? input.url : input.toString();
    const target = proxied(raw);
    if (!target) return nativeFetch(input, init);
    if (input instanceof Request) {
      // Re-issue the same request at the proxied address.
      return nativeFetch(new Request(target, input), { ...init, credentials: 'omit' });
    }
    return nativeFetch(target, { ...init, credentials: 'omit' });
  };

  const nativeOpen = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function open(this: XMLHttpRequest, method: string, url: string | URL, ...rest: unknown[]) {
    const target = proxyEnabled ? proxied(url.toString()) : null;
    return (nativeOpen as (...args: unknown[]) => void).call(this, method, target ?? url, ...rest);
  } as typeof XMLHttpRequest.prototype.open;
}

export const localBridge: Bridge = {
  transport: 'local',
  async call(method, params, options) {
    const timeout = AbortSignal.timeout(options?.timeoutMs ?? 30_000);
    const signal = options?.signal ? AbortSignal.any([options.signal, timeout]) : timeout;
    let response: Response;
    try {
      response = await fetch(bridgeEndpoint(), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ method, params }),
        signal,
      });
    } catch (error) {
      if (timeout.aborted) throw new BridgeCallError('timeout', `No answer from the local server for ${method}`);
      throw error;
    }
    if (!response.ok) throw new BridgeCallError('unavailable', `The local server answered ${response.status}`);
    const payload = (await response.json()) as
      | { ok: true; result: unknown }
      | { ok: false; error: { code: BridgeCallError['code']; message: string } };
    if (payload.ok) return payload.result as never;
    throw new BridgeCallError(payload.error.code, payload.error.message);
  },
  subscribe() {
    return () => {};
  },
};

/** The Tauri native/Named-Pipe bridge in the Desktop App, or Vite's local server bridge in dev. */
export async function detectLocalBridge(): Promise<DetectedExtension | null> {
  if (isTauriDesktop()) {
    proxyEnabled = true;
    try {
      const info = await tauriNativeBridge.call('ping', {}, { timeoutMs: 2500 });
      return { bridge: tauriNativeBridge, info };
    } catch {
      return {
        bridge: tauriNativeBridge,
        info: { version: 'desktop-standalone', protocol: 1, browser: 'chromium', capabilities: ['yt', 'lyrics', 'addon'] },
      };
    }
  }
  try {
    const info = await localBridge.call('ping', {}, { timeoutMs: 1500 });
    proxyEnabled = true;
    return { bridge: localBridge, info };
  } catch {
    proxyEnabled = false;
    return null;
  }
}
