/**
 * The original album cover for a track, at the largest size its source has.
 *
 * Replacement priority:
 * 1. Original official high-resolution song artwork (Apple Music 3000px–4K master).
 * 2. Official high-resolution movie soundtrack cover (extracted from "(From ...)" or soundtrack metadata).
 * 3. Original official main album artwork (Apple Music album -> Cover Art Archive -> YouTube Music album).
 * 4. Official promotional / YouTube original upload (`=s0` on Google CDN, `maxresdefault.jpg` on i.ytimg.com).
 *
 * Every lookup is cached by song key, videoId, albumId, and ISRC in memory and localStorage.
 * Broken/invalidated URLs can be evicted so stale URLs are never reused.
 */

import { lyricsGet, urlWith } from '@/lyrics/http';
import { highResArtwork } from '@/lib/artwork';
import { preloadArtworkUrl } from '@/lib/artworkCache';
import { obj, parse, str, type Json } from '@/data/apple/artistPage';
import { isCompilation, matches, normalizeForMatch, ranked, splitArtists } from '@/data/apple/motion';
import { appleWebToken } from '@/data/apple/webToken';

export type ArtSource = 'apple' | 'coverartarchive' | 'youtube';

export interface AlbumArt {
  url: string;
  source: ArtSource;
  /** The image's own pixel size once known (Apple and CAA say; YouTube is measured on load). */
  size: number | null;
}

export interface ArtQuery {
  videoId: string;
  title: string;
  artist: string;
  album: string | null;
  albumId?: string | null;
  isrc?: string | null;
  /** YouTube's artwork for the track, the last resort. */
  youtubeUrl: string | null;
}

/** Apple's standard ceiling; genuine 4K masters reported by catalog metadata preserve their own dimensions. */
const APPLE_SIZE = '3000x3000bb-100.jpg';

const storefront = (() => {
  const region = typeof navigator === 'undefined' ? '' : (navigator.language.split('-')[1] ?? '');
  return /^[a-z]{2}$/i.test(region) ? region.toLowerCase() : 'us';
})();

async function getJson(
  url: string,
  { route = 'direct', headers }: { route?: 'direct' | 'extension'; headers?: Record<string, string> } = {},
): Promise<Json | null> {
  const body = await lyricsGet(url, { route, ...(headers && { headers }) });
  return body === null ? null : obj(parse(body));
}

// ---- 1. Apple Music (Song -> Movie Soundtrack -> Main Album) -----------------------------

/**
 * A title without the credits services add in brackets: `(From "Dhurandhar")`,
 * `(feat. X)`, `[Official Audio]`. YouTube and Apple add different ones to the
 * same recording. Edition words such as "(Live)" or "(Remix)" are kept: those
 * are different recordings, often with different covers.
 */
export function coreTitle(title: string): string {
  return title
    .replace(/\s*[([](?:from|feat\.?|ft\.?|featuring|with|prod\.?|official|original|lyrics?|audio|music video|video|visuali[sz]er)\b[^)\]]*[)\]]/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Extracts an official movie / soundtrack name from `(From "Movie Name")` style brackets, if present. */
export function extractSoundtrackName(rawTitle: string): string | null {
  const match = rawTitle.match(/[([](?:from|original motion picture soundtrack(?:\s+from)?)\s+["'“‘]?([^)\]"'”’]+)["'”’]?[)\]]/i);
  const name = match?.[1]?.trim();
  return name && name.length >= 2 ? name : null;
}

/** An iTunes Search song result in the catalogue's shape, so motion.ts's scoring applies as it is. */
function asCatalogHit(result: Json): Json {
  return {
    attributes: {
      name: coreTitle(str(result.trackName)),
      artistName: str(result.artistName),
      albumName: str(result.collectionName),
    },
    artwork: str(result.artworkUrl100),
  };
}

/** An iTunes Search album result in the catalogue's shape. */
function asCatalogAlbumHit(result: Json): Json {
  return {
    attributes: {
      name: coreTitle(str(result.collectionName)),
      artistName: str(result.artistName),
      albumName: coreTitle(str(result.collectionName)),
    },
    artwork: str(result.artworkUrl100),
  };
}

/** A catalogue song or album hit with its title cored and its artwork template filled at the master's own size. */
function asAmpHit(item: Json, isAlbum = false): Json | null {
  const a = obj(item.attributes);
  const art = obj(a?.artwork);
  const template = str(art?.url);
  if (!a || !template) return null;
  const width = Number(art?.width) || 3000;
  const height = Number(art?.height) || width;
  const name = coreTitle(str(a.name));
  return {
    attributes: {
      name,
      artistName: str(a.artistName),
      albumName: isAlbum ? name : str(a.albumName),
    },
    // The catalogue states the master's size (3000px or genuine 4K 3840px+); asking for exactly that is never an upscale.
    artwork: template.replace('{w}x{h}', `${width}x${height}`).replace(/\{f\}/, 'jpg').replace(/bb\.jpg$/, 'bb-100.jpg'),
    size: width,
  };
}

const AMP = 'https://amp-api.music.apple.com/v1/catalog';

/** Apple Music's own catalogue search, as music.apple.com runs it: finds soundtrack and regional releases the iTunes API misses. */
async function ampSongs(term: string): Promise<Json[]> {
  const token = await appleWebToken();
  if (!token) return [];
  const root = await getJson(urlWith(`${AMP}/${storefront}/search`, { term, types: 'songs', limit: 15 }), {
    route: 'extension',
    headers: { Authorization: `Bearer ${token}` },
  });
  const songs = (obj(obj(obj(root?.results)?.songs))?.data as Json[] | undefined) ?? [];
  return songs.map((s) => obj(s)).flatMap((s) => (s ? [asAmpHit(s, false)].filter((h): h is Json => !!h) : []));
}

async function ampAlbums(term: string): Promise<Json[]> {
  const token = await appleWebToken();
  if (!token) return [];
  const root = await getJson(urlWith(`${AMP}/${storefront}/search`, { term, types: 'albums', limit: 15 }), {
    route: 'extension',
    headers: { Authorization: `Bearer ${token}` },
  });
  const albums = (obj(obj(obj(root?.results)?.albums))?.data as Json[] | undefined) ?? [];
  return albums.map((s) => obj(s)).flatMap((s) => (s ? [asAmpHit(s, true)].filter((h): h is Json => !!h) : []));
}

async function itunesSongs(term: string): Promise<Json[]> {
  const root = await getJson(
    urlWith('https://itunes.apple.com/search', { term, entity: 'song', media: 'music', limit: 25, country: storefront }),
    { route: 'direct' },
  );
  return ((root?.results as Json[] | undefined) ?? []).filter((r): r is Json => !!obj(r)).map(asCatalogHit);
}

async function itunesAlbums(term: string): Promise<Json[]> {
  const root = await getJson(
    urlWith('https://itunes.apple.com/search', { term, entity: 'album', media: 'music', limit: 15, country: storefront }),
    { route: 'direct' },
  );
  return ((root?.results as Json[] | undefined) ?? []).filter((r): r is Json => !!obj(r)).map(asCatalogAlbumHit);
}

/** Apple's resizable artwork URL at its largest, least compressed size. */
export function appleAtMaxSize(url: string): string | null {
  return /\/\d+x\d+[a-z]*(-\d+)?\.(jpg|png|webp)$/.test(url) ? url.replace(/\/[^/]+$/, `/${APPLE_SIZE}`) : null;
}

function pickApple(hits: Json[], title: string, artist: string, album: string | null): AlbumArt | null {
  const best = ranked(hits, title, artist, album);
  const exact = (hit: Json, withAlbum: boolean) => {
    const a = obj(hit.attributes)!;
    return matches({ title: str(a.name), artist: str(a.artistName), album: withAlbum ? str(a.albumName) : null }, title, artist, withAlbum ? album : null);
  };
  // Require exact title and artist match (plus album when known) so a single or soundtrack
  // never receives a different album's cover.
  const pick = album ? best.find((h) => exact(h, true)) : best.find((h) => exact(h, false));
  if (!pick) return null;
  const known = typeof pick.size === 'number' ? (pick.size as number) : null;
  const url = known ? str(pick.artwork) : appleAtMaxSize(str(pick.artwork));
  return url ? { url, source: 'apple', size: known } : null;
}

function pickAppleAlbum(hits: Json[], albumName: string, artist: string): AlbumArt | null {
  const best = ranked(hits, albumName, artist, albumName, true);
  const wantAlbum = normalizeForMatch(albumName);
  const wantArtists = splitArtists(artist);
  const pick = best.find((hit) => {
    const a = obj(hit.attributes);
    if (!a) return false;
    const gotAlbum = normalizeForMatch(str(a.name));
    if (isCompilation(gotAlbum)) return false;
    const albumMatches = gotAlbum === wantAlbum || gotAlbum.startsWith(`${wantAlbum} `) || wantAlbum.startsWith(`${gotAlbum} `);
    if (!albumMatches) return false;
    const hitArtists = splitArtists(str(a.artistName));
    // Soundtracks often credit "Various Artists" or the composer alongside one of the singers.
    return hitArtists.some((h) => wantArtists.includes(h)) || /various artists/i.test(str(a.artistName));
  });
  if (!pick) return null;
  const known = typeof pick.size === 'number' ? (pick.size as number) : null;
  const url = known ? str(pick.artwork) : appleAtMaxSize(str(pick.artwork));
  return url ? { url, source: 'apple', size: known } : null;
}

export async function fromApple(rawTitle: string, artist: string, rawAlbum: string | null): Promise<AlbumArt | null> {
  const title = coreTitle(rawTitle);
  // A YouTube "album" that is just the song's own title is a single's page, not an album name to match.
  const album = rawAlbum && normalizeForMatch(coreTitle(rawAlbum)) !== normalizeForMatch(title) ? coreTitle(rawAlbum) : null;
  const leadArtist = artist.split(/,|&/)[0]!.trim();
  const term = [leadArtist, title].join(' ');
  for (const search of [ampSongs, itunesSongs]) {
    const art = pickApple(await search(term).catch(() => []), title, artist, album);
    if (art) return art;
  }

  // Priority 2 & 3: Official movie soundtrack cover or main album cover when individual song search had no exact match.
  const soundtrack = extractSoundtrackName(rawTitle);
  const albumTargets = [soundtrack, album].filter((v): v is string => !!v);
  for (const target of albumTargets) {
    const albumTerm = `${target} ${leadArtist}`.trim();
    for (const searchAlbum of [ampAlbums, itunesAlbums]) {
      const art = pickAppleAlbum(await searchAlbum(albumTerm).catch(() => []), target, artist);
      if (art) return art;
    }
  }
  return null;
}

// ---- 2. MusicBrainz + Cover Art Archive ------------------------------------------------

/** MusicBrainz asks every client to name itself, and allows about one request a second. */
const MB_HEADERS = { 'User-Agent': 'HelloMusicWeb/1.0 ( https://github.com/dinesh-netha/hello-music )', Accept: 'application/json' };
let mbQueue: Promise<unknown> = Promise.resolve();
function mbGet(url: string): Promise<Json | null> {
  const run = mbQueue.then(() => getJson(url, { route: 'direct', headers: MB_HEADERS }));
  mbQueue = run.catch(() => null).then(() => new Promise((r) => setTimeout(r, 1100)));
  return run;
}

const quote = (s: string) => `"${s.replace(/["\\]/g, ' ')}"`;
const firstArtist = (credit: unknown): string => str(obj((credit as Json[] | undefined)?.[0])?.name);

/** The release groups worth trying, best first: the album by name when known, else the releases the recording is on. */
async function releaseGroups(title: string, artist: string, album: string | null): Promise<string[]> {
  const wantArtist = normalizeForMatch(artist.split(/,|&| feat\.? | ft\.? /i)[0] ?? artist);
  const artistOk = (credit: unknown) => normalizeForMatch(firstArtist(credit)) === wantArtist;

  if (album) {
    const root = await mbGet(
      urlWith('https://musicbrainz.org/ws/2/release-group/', { query: `releasegroup:${quote(album)} AND artist:${quote(artist)}`, fmt: 'json', limit: 5 }),
    );
    const groups = ((root?.['release-groups'] as Json[] | undefined) ?? [])
      .filter((g) => Number(g.score) >= 90 && artistOk(g['artist-credit']) && normalizeForMatch(str(g.title)) === normalizeForMatch(album))
      .map((g) => str(g.id))
      .filter(Boolean);
    if (groups.length) return groups;
  }

  const root = await mbGet(
    urlWith('https://musicbrainz.org/ws/2/recording/', { query: `recording:${quote(title)} AND artist:${quote(artist)}`, fmt: 'json', limit: 5 }),
  );
  const groups: string[] = [];
  for (const recording of (root?.recordings as Json[] | undefined) ?? []) {
    if (Number(recording.score) < 90 || !artistOk(recording['artist-credit'])) continue;
    if (normalizeForMatch(str(recording.title)) !== normalizeForMatch(title)) continue;
    for (const release of (recording.releases as Json[] | undefined) ?? []) {
      const group = obj(release['release-group']);
      const type = str(group?.['primary-type']);
      if (str(release.status) && str(release.status) !== 'Official') continue;
      if (type && type !== 'Album' && type !== 'Single' && type !== 'EP') continue;
      if (isCompilation(str(release.title))) continue;
      const id = str(group?.id);
      if (id && !groups.includes(id)) groups.push(id);
    }
  }
  return groups.slice(0, 3);
}

export async function fromCoverArtArchive(title: string, artist: string, album: string | null): Promise<AlbumArt | null> {
  for (const group of await releaseGroups(title, artist, album)) {
    const root = await getJson(`https://coverartarchive.org/release-group/${group}`, { route: 'direct' });
    const images = ((root?.images as Json[] | undefined) ?? []).filter((i) => i.front === true || i.front === 'true');
    // `image` is the original upload; the thumbnails are re-encodes of it.
    const url = str(images[0]?.image).replace(/^http:/, 'https:');
    if (url) return { url, source: 'coverartarchive', size: null };
  }
  return null;
}

// ---- 3. YouTube ---------------------------------------------------------------------

/** YouTube's cover at the largest original upload size (`=s0` on Google CDN, `maxresdefault.jpg` on i.ytimg.com). */
export function youtubeOriginal(url: string): string {
  return highResArtwork(url);
}

/**
 * Fallback to the main album's own official square cover on YouTube Music when
 * the track itself only carried a lower-quality or video-frame thumbnail.
 */
async function fromYouTubeMainAlbum(albumId: string | null | undefined): Promise<AlbumArt | null> {
  if (!albumId || !albumId.startsWith('MPREb_')) return null;
  try {
    const { getMusicClient } = await import('@/playback/youtube/innertube');
    const yt = await getMusicClient();
    const album = await yt.music.getAlbum(albumId);
    const header = album.header as { thumbnail?: { contents?: { url: string; width: number; height: number }[] } } | undefined;
    const thumbs = header?.thumbnail?.contents ?? [];
    const square = thumbs
      .filter((t) => t.url && Math.abs((t.width || 1) / (t.height || 1) - 1) <= 0.12)
      .sort((a, b) => (b.width * b.height) - (a.width * a.height))[0];
    if (!square?.url) return null;
    return { url: youtubeOriginal(square.url), source: 'youtube', size: null };
  } catch {
    return null;
  }
}

// ---- Smart Cache (song key, videoId, albumId, ISRC) and lookup -------------------------

const STORE_KEY = 'hellomusic:album-art:v4';
const STORE_LIMIT = 600;
/** A track no source had: asked again after a day, not on every play. */
const MISS_TTL_MS = 24 * 60 * 60_000;

type Stored = { art: AlbumArt | null; at: number };

const memory = new Map<string, Stored>();
const inflight = new Map<string, Promise<AlbumArt | null>>();

function loadStore(): Record<string, Stored> {
  try {
    return (JSON.parse(localStorage.getItem(STORE_KEY) ?? '{}') as Record<string, Stored>) ?? {};
  } catch {
    return {};
  }
}

function saveStore(store: Record<string, Stored>) {
  try {
    const keys = Object.keys(store);
    if (keys.length > STORE_LIMIT) {
      keys.sort((a, b) => store[a]!.at - store[b]!.at).slice(0, keys.length - STORE_LIMIT).forEach((k) => delete store[k]);
    }
    localStorage.setItem(STORE_KEY, JSON.stringify(store));
  } catch {
    // Storage full or blocked: the memory cache still holds it.
  }
}

function aliasKeys(q: Partial<ArtQuery>): string[] {
  const aliases: string[] = [];
  if (q.videoId?.trim()) aliases.push(`vid:${q.videoId.trim()}`);
  if (q.isrc?.trim()) aliases.push(`isrc:${q.isrc.trim().toUpperCase()}`);
  if (q.albumId?.trim()) aliases.push(`alb:${q.albumId.trim()}`);
  return aliases;
}

function remember(key: string, art: AlbumArt | null, q?: Partial<ArtQuery>) {
  const entry = { art, at: Date.now() };
  memory.set(key, entry);
  const store = loadStore();
  store[key] = entry;
  if (art && q) {
    for (const alias of aliasKeys(q)) {
      memory.set(alias, entry);
      store[alias] = entry;
    }
  }
  saveStore(store);
}

function recalled(key: string, q?: Partial<ArtQuery>): Stored | null {
  const store = loadStore();
  const hasTitleAndArtist = !!(q?.title?.trim() && q?.artist?.trim());
  const candidates = hasTitleAndArtist ? [key] : [key, ...(q ? aliasKeys(q) : [])];
  for (const candidate of candidates) {
    const hit = memory.get(candidate) ?? store[candidate] ?? null;
    if (!hit) continue;
    if (!hit.art && Date.now() - hit.at > MISS_TTL_MS) continue;
    memory.set(candidate, hit);
    return hit;
  }
  return null;
}

/** Evicts any cached entry pointing to a broken or expired image URL. */
export function invalidateAlbumArt(url: string): void {
  if (!url) return;
  for (const [key, entry] of memory.entries()) {
    if (entry.art?.url === url) memory.delete(key);
  }
  const store = loadStore();
  let changed = false;
  for (const key of Object.keys(store)) {
    if (store[key]?.art?.url === url) {
      delete store[key];
      changed = true;
    }
  }
  if (changed) saveStore(store);
}

/** The cache key: what was played, not where it was played from, so one song shares its cover across videos. */
export function artKey(q: Pick<ArtQuery, 'title' | 'artist' | 'album'>): string {
  return [q.title, q.artist, q.album ?? ''].map(normalizeForMatch).join('|');
}

/** Synchronously checks cached verified artwork for [q] when already resolved. */
export function getCachedAlbumArt(q: Pick<ArtQuery, 'title' | 'artist' | 'album'> & Partial<ArtQuery>): AlbumArt | null {
  const key = artKey(q);
  return recalled(key, q)?.art ?? null;
}

/** The best cover found for [q] by the catalogue sources, or null; YouTube is the caller's fallback. */
export function lookupAlbumArt(q: ArtQuery): Promise<AlbumArt | null> {
  if (!q.title.trim() || !q.artist.trim()) return Promise.resolve(null);
  const key = artKey(q);
  const known = recalled(key, q);
  if (known) return Promise.resolve(known.art);
  let running = inflight.get(key);
  if (!running) {
    running = (async () => {
      const cleanTitle = coreTitle(q.title);
      const cleanAlbum = q.album ? coreTitle(q.album) : null;
      const attempts = [
        () => fromApple(q.title, q.artist, q.album),
        () => fromCoverArtArchive(cleanTitle, q.artist, cleanAlbum),
        () => fromYouTubeMainAlbum(q.albumId),
      ];
      let failed = false;
      for (const attempt of attempts) {
        try {
          const art = await attempt();
          if (art) {
            remember(key, art, q);
            return art;
          }
        } catch {
          failed = true; // a network blip isn't a verdict: don't cache the miss
        }
      }
      if (!failed) remember(key, null);
      return null;
    })().finally(() => inflight.delete(key));
    inflight.set(key, running);
  }
  return running;
}

/**
 * Prefetches official artwork and warms the browser's decoded image cache for
 * upcoming tracks in the queue. Never blocks active playback.
 */
export function prefetchAlbumArt(queries: readonly ArtQuery[]): void {
  for (const q of queries) {
    if (q.youtubeUrl) preloadArtworkUrl(q.youtubeUrl);
    if (!q.title.trim() || !q.artist.trim()) continue;
    void lookupAlbumArt(q)
      .then((art) => {
        if (art?.url) preloadArtworkUrl(art.url);
      })
      .catch(() => undefined);
  }
}

/** What to show for [q] right now: the catalogue's cover when it's known, else YouTube's original. */
export function fallbackArt(q: ArtQuery): AlbumArt | null {
  return q.youtubeUrl ? { url: youtubeOriginal(q.youtubeUrl), source: 'youtube', size: null } : null;
}
