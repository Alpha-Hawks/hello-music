import { Readable } from 'node:stream';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Connect, Plugin } from 'vite';

/**
 * Stands in for the companion extension, so the site plays without it.
 *
 * The extension's job for playback is to put YouTube's own Origin and Referer
 * on requests a web page can't send that way (web/extension/lib/rules.ts) and
 * to make a few requests itself (`yt.fetch`, `lyrics.fetch`). The local
 * server can do both: the page sends those requests here, and they leave from
 * Node with the headers the extension would have set.
 *
 * - `/__proxy/<url>`: a streaming pass-through (InnerTube, the player script,
 *   googlevideo media and SABR).
 * - `/__bridge`: the bridge methods the extension served for playback and
 *   lyrics, as JSON. Sign-in, Spotify and Discord stay extension-only.
 *
 * Everything is anonymous: no cookies are sent or kept.
 */

const PROXY_PREFIX = '/__proxy/';
const BRIDGE_PATH = '/__bridge';

/** Hosts the proxy will reach; anything else is refused so it isn't an open relay. */
function allowedHost(hostname: string): boolean {
  return (
    hostname === 'music.youtube.com' ||
    hostname === 'www.youtube.com' ||
    hostname === 'youtube.com' ||
    hostname === 's.youtube.com' ||
    hostname.endsWith('.googlevideo.com') ||
    hostname.endsWith('.ytimg.com') ||
    hostname.endsWith('.ggpht.com') ||
    hostname.endsWith('.googleusercontent.com')
  );
}

/** What the extension's rules put on each request (rules.ts youtubeRules / installExtensionFetchRule). */
function identityFor(url: URL): Record<string, string> {
  const { hostname, pathname, search } = url;
  if (hostname.endsWith('.googlevideo.com')) {
    // Direct URLs minted for VISIONOS go with no Origin or Referer at all.
    if (/[?&]c=VISIONOS(&|$)/.test(search)) return {};
    return { origin: 'https://www.youtube.com', referer: 'https://www.youtube.com/' };
  }
  if (hostname === 'music.youtube.com' || hostname === 's.youtube.com') {
    return { origin: 'https://music.youtube.com', referer: 'https://music.youtube.com/', 'x-origin': 'https://music.youtube.com' };
  }
  if (hostname === 'www.youtube.com' && (pathname.startsWith('/youtubei/') || pathname.startsWith('/api/jnn/'))) {
    return { origin: 'https://www.youtube.com', referer: 'https://www.youtube.com/', 'x-origin': 'https://www.youtube.com' };
  }
  return {};
}

/** Never forwarded from the page: its own identity, and what Node sets itself. */
const DROP_REQUEST = new Set([
  'host',
  'origin',
  'referer',
  'cookie',
  'connection',
  'content-length',
  'accept-encoding',
  'x-origin',
  'sec-fetch-site',
  'sec-fetch-mode',
  'sec-fetch-dest',
  'sec-fetch-storage-access',
  'expect',
  'keep-alive',
  'transfer-encoding',
  'te',
  'trailer',
  'upgrade',
  'proxy-connection',
]);

/** Not passed back: Node already decoded the body, and cookies stay out. */
const DROP_RESPONSE = new Set([
  'content-encoding',
  'content-length',
  'transfer-encoding',
  'connection',
  'set-cookie',
  'alt-svc',
  'strict-transport-security',
  'access-control-allow-origin',
  'access-control-allow-credentials',
  'access-control-expose-headers',
]);

async function readBody(req: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks);
}

function forwardHeaders(source: Record<string, string | string[] | undefined>, target: URL): Record<string, string> {
  const headers: Record<string, string> = {};
  for (const [key, value] of Object.entries(source)) {
    const name = key.toLowerCase();
    if (value === undefined || DROP_REQUEST.has(name)) continue;
    headers[name] = Array.isArray(value) ? value.join(', ') : value;
  }
  return { ...headers, ...identityFor(target) };
}

async function handleProxy(req: IncomingMessage, res: ServerResponse): Promise<void> {
  let target: URL;
  try {
    target = new URL(decodeURIComponent(req.url!.slice(PROXY_PREFIX.length)));
  } catch {
    res.statusCode = 400;
    res.end('Bad proxy URL');
    return;
  }
  if (target.protocol !== 'https:' || !allowedHost(target.hostname)) {
    res.statusCode = 403;
    res.end(`The local proxy doesn't serve ${target.hostname}`);
    return;
  }

  const method = req.method ?? 'GET';
  const body = method === 'GET' || method === 'HEAD' ? undefined : await readBody(req);
  const controller = new AbortController();
  res.on('close', () => {
    if (!res.writableEnded) controller.abort();
  });

  let upstream: Response;
  try {
    upstream = await fetch(target, {
      method,
      headers: forwardHeaders(req.headers, target),
      body: body && body.length ? new Uint8Array(body) : undefined,
      redirect: 'follow',
      signal: controller.signal,
    });
  } catch (error) {
    if (!res.headersSent && !controller.signal.aborted) {
      res.statusCode = 502;
      res.end(`Proxy request failed: ${String(error)}`);
    }
    return;
  }

  res.statusCode = upstream.status;
  upstream.headers.forEach((value, key) => {
    if (!DROP_RESPONSE.has(key.toLowerCase())) res.setHeader(key, value);
  });
  res.setHeader('access-control-allow-origin', '*');
  res.setHeader('access-control-expose-headers', '*');
  if (!upstream.body || method === 'HEAD') {
    res.end();
    return;
  }
  Readable.fromWeb(upstream.body as import('node:stream/web').ReadableStream).on('error', () => res.destroy()).pipe(res);
}

// ---- /__bridge: the extension's methods ----------------------------------------

interface HttpRequestParams {
  url: string;
  method?: string;
  headers?: Record<string, string>;
  body?: string;
  bodyEncoding?: 'text' | 'base64';
  auth?: boolean;
}

class BridgeFailure extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

async function serverFetch(params: HttpRequestParams, extraHeaders: Record<string, string>) {
  const url = new URL(params.url);
  const headers: Record<string, string> = {};
  for (const [key, value] of Object.entries(params.headers ?? {})) {
    if (!DROP_REQUEST.has(key.toLowerCase())) headers[key.toLowerCase()] = value;
  }
  Object.assign(headers, extraHeaders);
  const body =
    params.body === undefined
      ? undefined
      : params.bodyEncoding === 'base64'
        ? new Uint8Array(Buffer.from(params.body, 'base64'))
        : params.body;
  let response: Response;
  try {
    response = await fetch(url, {
      method: params.method ?? 'GET',
      headers,
      body,
      signal: AbortSignal.timeout(20_000),
    });
  } catch (error) {
    throw new BridgeFailure('network', String(error));
  }
  const responseHeaders: Record<string, string> = {};
  response.headers.forEach((value, key) => {
    if (!DROP_RESPONSE.has(key)) responseHeaders[key] = value;
  });
  const type = response.headers.get('content-type') ?? '';
  const textual = /json|text|javascript|xml|html/.test(type) || !type;
  const bytes = Buffer.from(await response.arrayBuffer());
  return {
    status: response.status,
    headers: responseHeaders,
    url: response.url,
    bodyEncoding: textual ? 'text' : 'base64',
    body: textual ? bytes.toString('utf8') : bytes.toString('base64'),
  };
}

/** What the extension's yt.fetch would send: anonymous, as YouTube's web client. */
const YT_ALLOWED = [/^https:\/\/www\.youtube\.com\/api\/jnn\//, /^https:\/\/(s|music|www)\.youtube\.com\//];

async function callMethod(method: string, params: unknown): Promise<unknown> {
  switch (method) {
    case 'ping':
      return { version: 'local', protocol: 1, browser: 'chromium', capabilities: ['yt', 'lyrics', 'addon'] };
    case 'yt.fetch': {
      const request = params as HttpRequestParams;
      if (request.auth) throw new BridgeFailure('unauthenticated', 'Signing in needs the Hello Music extension.');
      if (!YT_ALLOWED.some((p) => p.test(request.url))) throw new BridgeFailure('forbidden', `yt.fetch doesn't serve ${request.url}`);
      return serverFetch(request, identityFor(new URL(request.url)));
    }
    case 'lyrics.fetch': {
      const request = params as HttpRequestParams;
      const url = new URL(request.url);
      const extra: Record<string, string> =
        url.hostname === 'amp-api.music.apple.com' ? { origin: 'https://music.apple.com', referer: 'https://music.apple.com/' } : {};
      return serverFetch(request, extra);
    }
    case 'addon.fetch':
      return serverFetch(params as HttpRequestParams, {});
    case 'lyrics.permissions':
      // Nothing to grant: the server can reach every lyric host.
      return { granted: (params as { origins: string[] }).origins };
    case 'lyrics.requestPermissions':
      return {};
    default:
      throw new BridgeFailure('unsupported', `${method} needs the Hello Music extension`);
  }
}

async function handleBridge(req: IncomingMessage, res: ServerResponse): Promise<void> {
  res.setHeader('content-type', 'application/json');
  if (req.method !== 'POST') {
    res.statusCode = 405;
    res.end(JSON.stringify({ ok: false, error: { code: 'protocol', message: 'POST only' } }));
    return;
  }
  try {
    const { method, params } = JSON.parse((await readBody(req)).toString('utf8')) as { method: string; params: unknown };
    const result = await callMethod(method, params);
    res.end(JSON.stringify({ ok: true, result }));
  } catch (error) {
    const code = error instanceof BridgeFailure ? error.code : 'internal';
    res.end(JSON.stringify({ ok: false, error: { code, message: error instanceof Error ? error.message : String(error) } }));
  }
}

function middleware(): Connect.NextHandleFunction {
  return (req, res, next) => {
    const url = req.url ?? '';
    if (url.startsWith(PROXY_PREFIX)) {
      handleProxy(req, res).catch((error: unknown) => {
        if (!res.headersSent) res.statusCode = 500;
        res.end(String(error));
      });
      return;
    }
    if (url === BRIDGE_PATH) {
      void handleBridge(req, res);
      return;
    }
    next();
  };
}

export function localProxy(): Plugin {
  return {
    name: 'hellomusic-local-proxy',
    configureServer(server) {
      server.middlewares.use(middleware());
    },
    configurePreviewServer(server) {
      server.middlewares.use(middleware());
    },
  };
}
