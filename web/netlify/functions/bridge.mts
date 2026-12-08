/**
 * Netlify Function bridge (`POST /__bridge`) standing in for the companion
 * extension so Hello Music browses, plays YouTube Music, and fetches lyrics
 * directly on Netlify without requiring the browser extension.
 */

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

const YT_ALLOWED = [/^https:\/\/www\.youtube\.com\/api\/jnn\//, /^https:\/\/(s|music|www)\.youtube\.com\//];

function identityFor(url: URL): Record<string, string> {
  const { hostname, pathname } = url;
  if (hostname === 'music.youtube.com' || hostname === 's.youtube.com') {
    return {
      origin: 'https://music.youtube.com',
      referer: 'https://music.youtube.com/',
      'x-origin': 'https://music.youtube.com',
    };
  }
  if (hostname === 'www.youtube.com' && (pathname.startsWith('/youtubei/') || pathname.startsWith('/api/jnn/'))) {
    return {
      origin: 'https://www.youtube.com',
      referer: 'https://www.youtube.com/',
      'x-origin': 'https://www.youtube.com',
    };
  }
  return {};
}

function isForbiddenHost(hostname: string): boolean {
  const h = hostname.toLowerCase();
  if (h === 'localhost' || h === '0.0.0.0' || h === '::1' || h.endsWith('.local') || h.endsWith('.internal')) {
    return true;
  }
  // Reject raw IPv4 private/loopback/link-local ranges.
  if (/^(127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.)/.test(h)) {
    return true;
  }
  return false;
}

async function serverFetch(params: HttpRequestParams, extraHeaders: Record<string, string>) {
  let url: URL;
  try {
    url = new URL(params.url);
  } catch {
    throw new BridgeFailure('forbidden', 'Invalid target URL');
  }
  if ((url.protocol !== 'https:' && url.protocol !== 'http:') || isForbiddenHost(url.hostname)) {
    throw new BridgeFailure('forbidden', `Refused target host ${url.hostname}`);
  }

  const headers: Record<string, string> = {};
  for (const [key, value] of Object.entries(params.headers ?? {})) {
    const lower = key.toLowerCase();
    if (!DROP_REQUEST.has(lower)) headers[lower] = value;
  }
  Object.assign(headers, extraHeaders);

  const body =
    params.body === undefined
      ? undefined
      : params.bodyEncoding === 'base64'
        ? Uint8Array.from(atob(params.body), (c) => c.charCodeAt(0))
        : params.body;

  let response: Response;
  try {
    response = await fetch(url.toString(), {
      method: params.method ?? 'GET',
      headers,
      body,
      redirect: 'follow',
      signal: AbortSignal.timeout(20_000),
    });
  } catch (error) {
    throw new BridgeFailure('network', error instanceof Error ? error.message : String(error));
  }

  const responseHeaders: Record<string, string> = {};
  response.headers.forEach((value, key) => {
    if (!DROP_RESPONSE.has(key.toLowerCase())) responseHeaders[key] = value;
  });

  const type = response.headers.get('content-type') ?? '';
  const textual = /json|text|javascript|xml|html/i.test(type) || !type;
  const buf = new Uint8Array(await response.arrayBuffer());

  let encodedBody: string;
  if (textual) {
    encodedBody = new TextDecoder().decode(buf);
  } else {
    let binary = '';
    for (let i = 0; i < buf.length; i++) binary += String.fromCharCode(buf[i]!);
    encodedBody = btoa(binary);
  }

  return {
    status: response.status,
    headers: responseHeaders,
    url: response.url,
    bodyEncoding: textual ? 'text' : 'base64',
    body: encodedBody,
  };
}

async function callMethod(method: string, params: unknown): Promise<unknown> {
  switch (method) {
    case 'ping':
      return { version: 'local', protocol: 1, browser: 'chromium', capabilities: ['yt', 'lyrics', 'addon'] };
    case 'yt.fetch': {
      const request = params as HttpRequestParams;
      if (request.auth) {
        throw new BridgeFailure('unauthenticated', 'YouTube Music session sign-in needs the Hello Music extension.');
      }
      if (!YT_ALLOWED.some((p) => p.test(request.url))) {
        throw new BridgeFailure('forbidden', `yt.fetch does not serve ${request.url}`);
      }
      return serverFetch(request, identityFor(new URL(request.url)));
    }
    case 'lyrics.fetch': {
      const request = params as HttpRequestParams;
      const url = new URL(request.url);
      const extra: Record<string, string> =
        url.hostname === 'amp-api.music.apple.com'
          ? { origin: 'https://music.apple.com', referer: 'https://music.apple.com/' }
          : {};
      return serverFetch(request, extra);
    }
    case 'addon.fetch':
      return serverFetch(params as HttpRequestParams, {});
    case 'lyrics.permissions':
      return { granted: ((params as { origins?: string[] })?.origins) ?? [] };
    case 'lyrics.requestPermissions':
      return {};
    default:
      throw new BridgeFailure('unsupported', `${method} needs the Hello Music extension`);
  }
}

export default async (req: Request): Promise<Response> => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204 });
  }
  if (req.method !== 'POST') {
    return Response.json(
      { ok: false, error: { code: 'protocol', message: 'POST only' } },
      { status: 405 },
    );
  }
  try {
    const { method, params } = (await req.json()) as { method: string; params: unknown };
    const result = await callMethod(method, params);
    return Response.json({ ok: true, result });
  } catch (error) {
    const code = error instanceof BridgeFailure ? error.code : 'internal';
    return Response.json({
      ok: false,
      error: { code, message: error instanceof Error ? error.message : String(error) },
    });
  }
};

export const config = {
  path: '/__bridge',
  method: ['POST', 'OPTIONS'],
};
