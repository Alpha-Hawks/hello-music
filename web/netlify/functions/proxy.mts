/**
 * Netlify Function proxy for `/__proxy/<encoded-url>` so Hello Music can browse
 * and play YouTube Music without requiring the browser extension.
 *
 * Anonymous only: no user cookies are forwarded or stored.
 */

const PROXY_PREFIX = '/__proxy/';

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

function identityFor(url: URL): Record<string, string> {
  const { hostname, pathname, search } = url;
  if (hostname.endsWith('.googlevideo.com')) {
    if (/[?&]c=VISIONOS(&|$)/.test(search)) return {};
    return { origin: 'https://www.youtube.com', referer: 'https://www.youtube.com/' };
  }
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
  'x-forwarded-for',
  'x-forwarded-host',
  'x-forwarded-proto',
  'x-nf-client-connection-ip',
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

export default async (req: Request): Promise<Response> => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204 });
  }

  const incoming = new URL(req.url);
  const rawEncoded = incoming.pathname.slice(PROXY_PREFIX.length);
  if (!rawEncoded) {
    return new Response('Missing target URL', { status: 400 });
  }

  let target: URL;
  try {
    target = new URL(decodeURIComponent(rawEncoded));
  } catch {
    return new Response('Bad proxy URL', { status: 400 });
  }

  if (target.protocol !== 'https:' || !allowedHost(target.hostname)) {
    return new Response(`Proxy does not serve ${target.hostname}`, { status: 403 });
  }

  const headers = new Headers();
  req.headers.forEach((value, key) => {
    const lower = key.toLowerCase();
    if (!DROP_REQUEST.has(lower)) headers.set(lower, value);
  });
  for (const [k, v] of Object.entries(identityFor(target))) {
    headers.set(k, v);
  }

  const hasBody = req.method !== 'GET' && req.method !== 'HEAD';
  const body = hasBody ? await req.arrayBuffer() : undefined;

  let upstream: Response;
  try {
    upstream = await fetch(target.toString(), {
      method: req.method,
      headers,
      body,
      redirect: 'follow',
      signal: AbortSignal.timeout(50_000),
    });
  } catch (error) {
    return new Response(`Upstream error: ${error instanceof Error ? error.message : String(error)}`, {
      status: 502,
    });
  }

  const responseHeaders = new Headers();
  upstream.headers.forEach((value, key) => {
    if (!DROP_RESPONSE.has(key.toLowerCase())) {
      responseHeaders.set(key, value);
    }
  });

  return new Response(req.method === 'HEAD' ? null : upstream.body, {
    status: upstream.status,
    headers: responseHeaders,
  });
};

export const config = {
  path: '/__proxy/*',
};
