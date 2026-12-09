import type { Innertube, Types } from 'youtubei.js/web';
import { getBridge } from '@/extension/bridge';
import { ensureYtAuth, identityOf, noteMusicIdentity } from '@/extension/useYtAuth';
import { trackLog } from '../trackLog';

/**
 * The page's YouTube.js instance, created on first use (YouTube.js is large,
 * prompt §3). All of its requests leave from the browser itself; the
 * extension's declarativeNetRequest rules supply the YouTube headers
 * (web/extension/lib/rules.ts).
 */
let instance: Promise<Innertube> | null = null;

export function getInnertube(): Promise<Innertube> {
  instance ??= create().catch((error: unknown) => {
    instance = null;
    throw error;
  });
  return instance;
}

/**
 * A second instance for signed-in requests (prompt §5.3). Its InnerTube calls
 * go through the extension (`yt.fetch` with `auth`), which adds the user's
 * session; everything else (the session bootstrap, the player script) loads
 * like the anonymous instance's. The page never holds a cookie, so YouTube.js
 * is told it is signed in rather than given one.
 */
interface SignedInnertube extends Innertube {
  __datasyncId?: string;
}

let signedInstance: Promise<Innertube> | null = null;

/** Resets the cached signed-in InnerTube instance whenever the active YouTube account or channel changes. */
export function resetSignedInnertube(): void {
  signedInstance = null;
}

type Json = Record<string, unknown>;

function findObjects(root: unknown, key: string, out: Json[] = []): Json[] {
  if (Array.isArray(root)) {
    for (const item of root) findObjects(item, key, out);
  } else if (root && typeof root === 'object') {
    for (const [k, v] of Object.entries(root)) {
      if (k === key && v && typeof v === 'object' && !Array.isArray(v)) out.push(v as Json);
      else findObjects(v, key, out);
    }
  }
  return out;
}

function findFirstString(root: unknown, key: string): string | null {
  if (Array.isArray(root)) {
    for (const item of root) {
      const hit = findFirstString(item, key);
      if (hit) return hit;
    }
  } else if (root && typeof root === 'object') {
    for (const [k, v] of Object.entries(root)) {
      if (k === key && typeof v === 'string' && v) return v;
      const hit = findFirstString(v, key);
      if (hit) return hit;
    }
  }
  return null;
}

/**
 * Hydrates the signed-in InnerTube session with the active YouTube account's real
 * `visitorData`, `datasyncId` (required for signed-in WebPO tokens), and brand-channel
 * `onBehalfOfUser` (`pageId`), replacing the anonymous `/sw.js_data` visitorData so
 * signed-in `/player` requests are never tainted by a bot-flagged anonymous visitor ID.
 */
async function hydrateSignedSession(yt: SignedInnertube): Promise<void> {
  // Remove the anonymous visitorData immediately so it can never leak onto signed-in requests.
  delete yt.session.context.client.visitorData;

  const auth = await ensureYtAuth().catch(() => null);
  const rawPage = auth?.active?.id.split(':')[1] ?? null;
  const activePageId = rawPage && rawPage !== 'own' ? rawPage : null;
  if (activePageId) {
    yt.session.context.user ??= { enableSafetyMode: false, lockedSafetyMode: false };
    yt.session.context.user.onBehalfOfUser = activePageId;
  } else if (yt.session.context.user) {
    delete yt.session.context.user.onBehalfOfUser;
  }

  const payload = JSON.stringify({
    context: {
      client: {
        clientName: 'WEB_REMIX',
        clientVersion: '1.20251006.03.00',
        hl: yt.session.context.client.hl || 'en',
        gl: yt.session.context.client.gl || 'US',
      },
      user: activePageId ? { onBehalfOfUser: activePageId } : {},
    },
  });

  try {
    const res = await signedFetch('https://music.youtube.com/youtubei/v1/account/accounts_list?prettyPrint=false', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Youtube-Client-Name': '67',
        'X-Youtube-Client-Version': '1.20251006.03.00',
      },
      body: payload,
    });
    if (!res.ok) return;
    const data = (await res.json()) as Json;
    const visitorData = findFirstString(data.responseContext, 'visitorData');
    if (visitorData) {
      yt.session.context.client.visitorData = visitorData;
    }

    const items = findObjects(data, 'accountItem');
    const matchedByActive = auth?.active
      ? items.find((item) => (findFirstString(item, 'pageId') ?? null) === activePageId)
      : undefined;
    const selected = matchedByActive ?? items.find((item) => item.isSelected === true) ?? items[0];
    const rawDatasync = findFirstString(selected ?? data, 'datasyncIdToken');
    if (rawDatasync) {
      const [first, second] = rawDatasync.split('||');
      const effectiveDatasync = (first && first.trim()) || (second && second.trim()) || null;
      if (effectiveDatasync) yt.__datasyncId = effectiveDatasync;
    }
    if (!auth?.active) {
      const pageId = selected ? findFirstString(selected, 'pageId') : null;
      if (pageId) {
        yt.session.context.user ??= { enableSafetyMode: false, lockedSafetyMode: false };
        yt.session.context.user.onBehalfOfUser = pageId;
      }
    }
  } catch (error) {
    trackLog.w(`Signed session hydration skipped: ${String(error)}`);
  }
}

export function getSignedInnertube(): Promise<Innertube> {
  signedInstance ??= create(signedFetch).then(
    async (yt) => {
      // Lifts YouTube.js's "must be signed in" checks (library pages) and hydrates
      // authenticated visitorData, datasyncId, and brand-channel onBehalfOfUser.
      yt.session.logged_in = true;
      await hydrateSignedSession(yt as SignedInnertube);
      return yt;
    },
    (error: unknown) => {
      signedInstance = null;
      throw error;
    },
  );
  return signedInstance;
}

/** The instance browse requests should use: signed in when the user is, anonymous otherwise. */
export async function getMusicClient(): Promise<Innertube> {
  const auth = await ensureYtAuth().catch(() => null);
  // A failed auth read browses anonymously, and says so, so the answer that
  // does come later reloads what was read meanwhile (useYtAuth.adopt).
  noteMusicIdentity(auth ? identityOf(auth) : 'anonymous');
  return auth?.signedIn ? getSignedInnertube() : getInnertube();
}

/** The Android Music version YouTube currently serves timed lyrics to. */
const ANDROID_MUSIC_VERSION = '7.21.50';

/**
 * YouTube Music only serves its timed lyrics to the phone app: the web client
 * is answered with the plain description shelf. youtubei.js's own
 * `YTMUSIC_ANDROID` client is pinned to 5.34.51, which YouTube now rejects, so
 * this asks with a current Android Music context instead.
 *
 * Everything but the client context is the library's own simple request (see
 * [simpleRequestFetch]); the body carries the client name and version because
 * the extension strips the headers that would otherwise say the same thing.
 */
export async function browseAsAndroidMusic(yt: Innertube, browseId: string): Promise<unknown> {
  const session = yt.session;
  const context = {
    ...session.context,
    client: {
      ...session.context.client,
      clientName: 'ANDROID_MUSIC',
      clientVersion: ANDROID_MUSIC_VERSION,
      clientFormFactor: 'SMALL_FORM_FACTOR',
      androidSdkVersion: 33,
      osName: 'Android',
      osVersion: '13',
      platform: 'MOBILE',
      userAgent: `com.google.android.apps.youtube.music/${ANDROID_MUSIC_VERSION} (Linux; U; Android 13) gzip`,
    },
  };
  delete context.client.configInfo;
  delete context.client.browserName;
  delete context.client.browserVersion;

  const response = await simpleRequestFetch(
    `https://music.youtube.com/youtubei/v1/browse?alt=json&prettyPrint=false&key=${encodeURIComponent(session.api_key)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ context, browseId }),
    },
  );
  if (!response.ok) throw new Error(`YouTube Music browse failed: ${response.status}`);
  return response.json();
}

const YOUTUBE_HOSTS = new Set(['music.youtube.com', 'www.youtube.com', 'youtube.com']);

/** Headers a page may send without triggering a CORS preflight. */
const SAFELISTED = new Set(['accept', 'accept-language', 'content-language']);

/**
 * youtubei answers CORS preflights with 400 (measured; web/fixtures/README.md),
 * so InnerTube calls must be "simple" requests: a text/plain body and no
 * custom headers. youtubei parses the JSON body regardless of the declared
 * type, and everything the dropped headers carried (client name and version,
 * visitor data) is also in the body's `context.client`. Origin, Referer and
 * X-Origin are added by the extension's rule.
 */
async function simpleRequestFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const request = input instanceof Request ? input : null;
  const url = new URL(request ? request.url : input.toString());

  if (!YOUTUBE_HOSTS.has(url.hostname) || url.pathname.startsWith('/api/jnn/')) {
    return fetch(input, init);
  }

  const method = init?.method ?? request?.method ?? 'GET';
  const source = new Headers(init?.headers ?? request?.headers);
  const headers = new Headers();
  source.forEach((value, key) => {
    if (SAFELISTED.has(key.toLowerCase())) headers.set(key, value);
  });

  let body: BodyInit | null | undefined = init?.body;
  if (body === undefined && request && method !== 'GET' && method !== 'HEAD') {
    body = await request.text();
  }
  if (body != null) headers.set('Content-Type', 'text/plain;charset=UTF-8');

  return fetch(url, {
    method,
    headers,
    body: body ?? null,
    signal: init?.signal ?? request?.signal ?? null,
    // Anonymous: the user's YouTube cookies never ride along on page requests.
    credentials: 'omit',
  });
}

function isInnertubeCall(url: URL): boolean {
  return (url.hostname === 'music.youtube.com' || url.hostname === 'www.youtube.com') && url.pathname.startsWith('/youtubei/');
}

function decodeBase64(base64: string): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
}

/** InnerTube calls through the extension, signed as the chosen channel; the rest as simpleRequestFetch. */
async function signedFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const request = input instanceof Request ? input : null;
  const url = new URL(request ? request.url : input.toString());
  if (!isInnertubeCall(url)) return simpleRequestFetch(input, init);

  const bridge = getBridge();
  if (!bridge) throw new Error('Signed-in requests need the Hello Music extension');
  const method = (init?.method ?? request?.method ?? 'GET').toUpperCase() as 'GET' | 'POST';
  const headers: Record<string, string> = {};
  new Headers(init?.headers ?? request?.headers).forEach((value, key) => {
    // Drop empty X-Goog-Visitor-Id headers so YouTube never sees a malformed visitor header.
    if (key.toLowerCase() === 'x-goog-visitor-id' && !value.trim()) return;
    headers[key] = value;
  });
  let body = init?.body ?? undefined;
  if (body === undefined && request && method !== 'GET') body = await request.text();
  if (body != null && typeof body !== 'string') body = await new Response(body).text();

  // Route WEB_REMIX (YTMUSIC) /player and /next calls to music.youtube.com so they match
  // the YouTube Music SAPISIDHASH origin and music.youtube.com session cookies.
  if (typeof body === 'string' && url.hostname === 'www.youtube.com' && body.includes('"WEB_REMIX"')) {
    url.hostname = 'music.youtube.com';
  }

  const response = await bridge.call(
    'yt.fetch',
    { url: url.toString(), method, headers, ...(typeof body === 'string' && { body }), auth: true },
    { ...(init?.signal && { signal: init.signal }) },
  );
  const payload = response.bodyEncoding === 'base64' ? decodeBase64(response.body) : response.body;
  return new Response(response.status === 204 || response.status === 304 ? null : payload, {
    status: response.status,
    headers: response.headers,
  });
}

async function isFirstRun(): Promise<boolean> {
  try {
    const databases = await indexedDB.databases();
    return !databases.some((db) => db.name === 'youtubei.js');
  } catch {
    return true;
  }
}

async function create(fetch: typeof globalThis.fetch = simpleRequestFetch): Promise<Innertube> {
  const started = performance.now();
  const { Innertube, Platform, UniversalCache } = await import('youtubei.js/web');

  // Runs the player's signature and n-parameter functions, which YouTube.js
  // extracts from YouTube's player script (as Kira does).
  Platform.shim.eval = async (data: Types.BuildScriptResult, env: Record<string, Types.VMPrimative>) => {
    const properties: string[] = [];
    if (env.n) properties.push(`n: exportedVars.nFunction(${JSON.stringify(env.n)})`);
    if (env.sig) properties.push(`sig: exportedVars.sigFunction(${JSON.stringify(env.sig)})`);
    return new Function(`${data.output}\nreturn { ${properties.join(', ')} }`)();
  };

  const firstRun = await isFirstRun();
  try {
    const yt = await Innertube.create({
      cache: new UniversalCache(true),
      fetch,
      retrieve_player: true,
    });
    const client = yt.session.context.client;
    trackLog.i(
      `InnerTube ready in ${Math.round(performance.now() - started)}ms ` +
        `(${client.clientName} ${client.clientVersion}, player ${yt.session.player?.player_id ?? 'none'})`,
    );
    return yt;
  } catch (error) {
    // YouTube.js falls back to a locally generated session when /sw.js_data
    // fails on the very first run, and those sessions fail playback later.
    // Dropping its cache makes the next start retry for real (Kira does this).
    if (firstRun) indexedDB.deleteDatabase('youtubei.js');
    trackLog.e(`InnerTube failed to start: ${String(error)}`);
    throw error;
  }
}
