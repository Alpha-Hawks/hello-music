import { BridgeCallError, type Bridge, type DetectedExtension } from '@hellomusic/shared/bridge';

/**
 * The page side of the local server's stand-in for the extension
 * (app/localProxy.ts). Requests to YouTube's hosts are sent through
 * `/__proxy/`, which adds the headers the extension's rules used to add, and
 * the bridge methods playback needs are answered by `/__bridge`.
 */

const PROXY_PREFIX = '/__proxy/';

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

/** [input]'s URL through the local proxy when it's one the extension used to handle, else null. */
function proxied(raw: string): string | null {
  let url: URL;
  try {
    url = new URL(raw, location.href);
  } catch {
    return null;
  }
  return needsProxy(url) ? `${PROXY_PREFIX}${encodeURIComponent(url.toString())}` : null;
}

let installed = false;
let proxyEnabled = true;

/** Enables or disables the `/__proxy/` fetch/XHR rewrite (disabled when a real browser extension is active). */
export function setLocalProxyEnabled(enabled: boolean): void {
  proxyEnabled = enabled;
}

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
      response = await fetch('/__bridge', {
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

/** The local server's bridge, when the site is served by it; null otherwise (a static deploy). */
export async function detectLocalBridge(): Promise<DetectedExtension | null> {
  try {
    const info = await localBridge.call('ping', {}, { timeoutMs: 1500 });
    proxyEnabled = true;
    return { bridge: localBridge, info };
  } catch {
    proxyEnabled = false;
    return null;
  }
}
