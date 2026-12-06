/**
 * The original album cover for a track, at the largest size its source has.
 *
 * Why the player looked soft before: it only ever showed YouTube's copy of the
 * cover, asked for at 1200px or less (lib/artwork.ts), and YouTube's copy is a
 * re-encode of whatever the label uploaded. Apple Music's catalogue keeps the
 * label's master (commonly 3000×3000), and Cover Art Archive keeps whatever
 * MusicBrainz editors uploaded at full size.
 *
 * Sources, best first:
 * 1. Apple Music (the public iTunes Search API): a scored song search, so the
 *    same artist's other album is never taken; the URL's size template is
 *    rewritten to Apple's ceiling, and Apple answers with the master's own
 *    size when that is smaller. Nothing is upscaled.
 * 2. MusicBrainz + Cover Art Archive: the release (or the release group) for
 *    the exact title, artist and album, then its front cover's original file.
 * 3. YouTube's own copy, at its original upload size (`=s0`).
 *
 * Embedded tags (ID3, FLAC, MP4) are where the phone app reads local files'
 * covers; the web player only streams from YouTube, which carries none, so
 * that step has nothing to read here.
 *
 * Every lookup is cached: in memory, and in localStorage across reloads.
 */

import { lyricsGet, urlWith } from '@/lyrics/http';
import { obj, parse, str, type Json } from '@/data/apple/artistPage';
import { isCompilation, matches, normalizeForMatch, ranked } from '@/data/apple/motion';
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
  /** YouTube's artwork for the track, the last resort. */
  youtubeUrl: string | null;
}

/** Apple's ceiling: asking for more returns the same master. `-100` is JPEG quality 100, the least compression Apple offers. */
const APPLE_SIZE = '3000x3000bb-100.jpg';

/** Asked for nothing bigger: the browser region's storefront, as the motion artwork does. */
const storefront = (() => {
  const region = typeof navigator === 'undefined' ? '' : (navigator.language.split('-')[1] ?? '');
  return /^[a-z]{2}$/i.test(region) ? region.toLowerCase() : 'us';
})();

async function getJson(url: string, headers?: Record<string, string>): Promise<Json | null> {
  // Through the local server (or the extension): neither Apple's search nor MusicBrainz is reliable cross-origin.
  const body = await lyricsGet(url, { route: 'extension', ...(headers && { headers }) });
  return body === null ? null : obj(parse(body));
}

// ---- 1. Apple Music --------------------------------------------------------------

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

/** An iTunes Search result in the catalogue's shape, so motion.ts's scoring applies as it is. */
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

/** A catalogue song hit with its title cored and its artwork template filled at the master's own size. */
function asAmpHit(song: Json): Json | null {
  const a = obj(song.attributes);
  const art = obj(a?.artwork);
  const template = str(art?.url);
  if (!a || !template) return null;
  const width = Number(art?.width) || 3000;
  const height = Number(art?.height) || width;
  return {
    attributes: { name: coreTitle(str(a.name)), artistName: str(a.artistName), albumName: str(a.albumName) },
    // The catalogue states the master's size; asking for exactly that is never an upscale.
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
    Authorization: `Bearer ${token}`,
  });
  const songs = (obj(obj(obj(root?.results)?.songs))?.data as Json[] | undefined) ?? [];
  return songs.map((s) => obj(s)).flatMap((s) => (s ? [asAmpHit(s)].filter((h): h is Json => !!h) : []));
}

async function itunesSongs(term: string): Promise<Json[]> {
  const root = await getJson(
    urlWith('https://itunes.apple.com/search', { term, entity: 'song', media: 'music', limit: 25, country: storefront }),
  );
  return ((root?.results as Json[] | undefined) ?? []).filter((r): r is Json => !!obj(r)).map(asCatalogHit);
}

/** Apple's resizable artwork URL at its largest, least compressed size. */
export function appleAtMaxSize(url: string): string | null {
  return /\/\d+x\d+[a-z]*(-\d+)?\.(jpg|png|webp)$/.test(url) ? url.replace(/\/[^/]+$/, `/${APPLE_SIZE}`) : null;
}

export async function fromApple(rawTitle: string, artist: string, rawAlbum: string | null): Promise<AlbumArt | null> {
  const title = coreTitle(rawTitle);
  // A YouTube "album" that is just the song's own title is a single's page, not an album name to match.
  const album = rawAlbum && normalizeForMatch(coreTitle(rawAlbum)) !== normalizeForMatch(title) ? coreTitle(rawAlbum) : null;
  const term = [artist.split(/,|&/)[0]!.trim(), title].join(' ');
  for (const search of [ampSongs, itunesSongs]) {
    const art = pickApple(await search(term).catch(() => []), title, artist, album);
    if (art) return art;
  }
  return null;
}

function pickApple(hits: Json[], title: string, artist: string, album: string | null): AlbumArt | null {
  const best = ranked(hits, title, artist, album);
  const exact = (hit: Json, withAlbum: boolean) => {
    const a = obj(hit.attributes)!;
    return matches({ title: str(a.name), artist: str(a.artistName), album: withAlbum ? str(a.albumName) : null }, title, artist, withAlbum ? album : null);
  };
  // The same title and artist on the same album first; then the same song released elsewhere (a single
  // vs. its album); then, only when the album agrees, a title that differs in punctuation or a suffix.
  const pick =
    best.find((h) => album && exact(h, true)) ??
    best.find((h) => exact(h, false)) ??
    best.find((h) => album && normalizeForMatch(str(obj(h.attributes)?.albumName)) === normalizeForMatch(album));
  if (!pick) return null;
  const known = typeof pick.size === 'number' ? (pick.size as number) : null;
  const url = known ? str(pick.artwork) : appleAtMaxSize(str(pick.artwork));
  return url ? { url, source: 'apple', size: known } : null;
}

// ---- 2. MusicBrainz + Cover Art Archive ------------------------------------------------

/** MusicBrainz asks every client to name itself, and allows about one request a second. */
const MB_HEADERS = { 'User-Agent': 'BitChordWeb/1.0 ( https://github.com/kushagrasinghx/BitChord )', Accept: 'application/json' };
let mbQueue: Promise<unknown> = Promise.resolve();
function mbGet(url: string): Promise<Json | null> {
  const run = mbQueue.then(() => getJson(url, MB_HEADERS));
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
    const root = await getJson(`https://coverartarchive.org/release-group/${group}`);
    const images = ((root?.images as Json[] | undefined) ?? []).filter((i) => i.front === true || i.front === 'true');
    // `image` is the original upload; the thumbnails are re-encodes of it.
    const url = str(images[0]?.image).replace(/^http:/, 'https:');
    if (url) return { url, source: 'coverartarchive', size: null };
  }
  return null;
}

// ---- 3. YouTube ---------------------------------------------------------------------

/** YouTube's cover at the size it was uploaded at: `=s0` on Google's image CDN, never a scaled-up copy. */
export function youtubeOriginal(url: string): string {
  return /googleusercontent\.com|ggpht\.com/.test(url) ? `${url.replace(/=[^/=]*$/, '')}=s0` : url;
}

// ---- Cache and lookup -------------------------------------------------------------------

const STORE_KEY = 'bitchord:album-art:v2';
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

function remember(key: string, art: AlbumArt | null) {
  const entry = { art, at: Date.now() };
  memory.set(key, entry);
  try {
    const store = loadStore();
    store[key] = entry;
    const keys = Object.keys(store);
    // Oldest out first once full.
    if (keys.length > STORE_LIMIT) {
      keys.sort((a, b) => store[a]!.at - store[b]!.at).slice(0, keys.length - STORE_LIMIT).forEach((k) => delete store[k]);
    }
    localStorage.setItem(STORE_KEY, JSON.stringify(store));
  } catch {
    // Storage full or blocked: the memory cache still holds it.
  }
}

function recalled(key: string): Stored | null {
  const hit = memory.get(key) ?? loadStore()[key] ?? null;
  if (!hit) return null;
  if (!hit.art && Date.now() - hit.at > MISS_TTL_MS) return null;
  memory.set(key, hit);
  return hit;
}

/** The cache key: what was played, not where it was played from, so one song shares its cover across videos. */
export function artKey(q: Pick<ArtQuery, 'title' | 'artist' | 'album'>): string {
  return [q.title, q.artist, q.album ?? ''].map(normalizeForMatch).join('|');
}

/** The best cover found for [q] by the catalogue sources, or null; YouTube is the caller's fallback. */
export function lookupAlbumArt(q: ArtQuery): Promise<AlbumArt | null> {
  if (!q.title.trim() || !q.artist.trim()) return Promise.resolve(null);
  const key = artKey(q);
  const known = recalled(key);
  if (known) return Promise.resolve(known.art);
  let running = inflight.get(key);
  if (!running) {
    running = (async () => {
      const attempts = [() => fromApple(q.title, q.artist, q.album), () => fromCoverArtArchive(q.title, q.artist, q.album)];
      let failed = false;
      for (const attempt of attempts) {
        try {
          const art = await attempt();
          if (art) {
            remember(key, art);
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

/** What to show for [q] right now: the catalogue's cover when it's known, else YouTube's original. */
export function fallbackArt(q: ArtQuery): AlbumArt | null {
  return q.youtubeUrl ? { url: youtubeOriginal(q.youtubeUrl), source: 'youtube', size: null } : null;
}
