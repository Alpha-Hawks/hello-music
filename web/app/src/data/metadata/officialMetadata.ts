import { obj, parse, str, type Json } from '@/data/apple/artistPage';
import { isCompilation, normalizeForMatch, splitArtists } from '@/data/apple/motion';
import { appleWebToken } from '@/data/apple/webToken';
import { lyricsGet, urlWith } from '@/lyrics/http';
import { getMusicClient } from '@/playback/youtube/innertube';
import {
  cleanTitleForComparison,
  dedupeNames,
  detectExplicitLanguage,
  detectReleaseVersion,
  extractFeaturingArtists,
  isVerifiedOfficialChannel,
  matchesOfficialCandidate,
  normalizeLanguage,
  parseOfficialYouTubeDescription,
  parseReleaseYear,
  parseStrictIsoDate,
  splitCreditNames,
} from './creditParser';
import type {
  MetadataSourceRef,
  OfficialMetadataProvider,
  OfficialSongMetadata,
  PartialOfficialMetadata,
  SongMetadataQuery,
} from './types';

const CACHE_KEY = 'hellomusic:official-metadata:v1';
const CACHE_LIMIT = 500;
const COMPLETE_TTL_MS = 30 * 24 * 60 * 60_000;
const PARTIAL_TTL_MS = 12 * 60 * 60_000;

const AMP_BASE = 'https://amp-api.music.apple.com/v1/catalog';
const MB_BASE = 'https://musicbrainz.org/ws/2';
const MB_HEADERS = {
  'User-Agent': 'HelloMusicWeb/1.0 ( https://github.com/dinesh-netha/hello-music )',
  Accept: 'application/json',
};

const INDIAN_LANGUAGES = new Set([
  'Telugu',
  'Hindi',
  'Tamil',
  'Malayalam',
  'Kannada',
  'Punjabi',
  'Bengali',
  'Marathi',
  'Gujarati',
  'Odia',
  'Assamese',
]);

const GENERIC_GENRES = new Set(['music', 'worldwide', 'indian', 'india']);

const browserStorefront = (() => {
  const region = typeof navigator === 'undefined' ? '' : (navigator.language.split('-')[1] ?? '');
  return /^[a-z]{2}$/i.test(region) ? region.toLowerCase() : 'us';
})();

// ---- Polite rate limiter for MusicBrainz (1 req / 1.1s) ----
let mbQueue: Promise<unknown> = Promise.resolve();
async function mbGetJson(url: string): Promise<Json | null> {
  const run = mbQueue.then(async () => {
    const body = await lyricsGet(url, { route: 'direct', headers: MB_HEADERS });
    return body === null ? null : obj(parse(body));
  });
  mbQueue = run.catch(() => null).then(() => new Promise((r) => setTimeout(r, 1100)));
  return run;
}

async function appleGetJson(url: string, headers?: Record<string, string>, directFirst = false): Promise<Json | null> {
  const body = await lyricsGet(url, { route: directFirst ? 'direct' : 'extension', ...(headers && { headers }) });
  return body === null ? null : obj(parse(body));
}

function cleanLabelFromCopyright(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const cleaned = raw
    .replace(/^[℗©(P)(C)\s\d,-]+/i, '')
    .replace(/\s*\(under\s+exclusive\s+license[^)]*\)/gi, '')
    .replace(/,\s*a\s+division\s+of\b.*$/i, '')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned.length >= 2 ? cleaned : null;
}

function pickOfficialGenre(genres: readonly string[]): string | null {
  for (const g of genres) {
    const trimmed = g.trim();
    if (trimmed && !GENERIC_GENRES.has(trimmed.toLowerCase())) return trimmed;
  }
  return null;
}

function languageFromGenres(genres: readonly string[]): string | null {
  for (const g of genres) {
    const lang = normalizeLanguage(g);
    if (lang && lang !== 'English') return lang;
  }
  return null;
}

// ---- Provider 1: YouTube Music Official DDEX & Official Label Credits ----
type Raw = Record<string, unknown>;

async function fetchYouTubeOfficialCredits(query: SongMetadataQuery): Promise<{
  enrichedQuery: SongMetadataQuery;
  records: PartialOfficialMetadata[];
}> {
  const records: PartialOfficialMetadata[] = [];
  let enriched: SongMetadataQuery = { ...query };
  if (!query.trackId.trim()) return { enrichedQuery: enriched, records };

  const yt = await getMusicClient();
  let omvCounterpartId: string | null = null;

  // Step 1a: Read canonical watch-queue metadata (recovers official movie/album & full artist credits)
  try {
    const panel = await yt.music.getUpNext(query.trackId, false);
    const rows = (panel.contents as unknown as Raw[]) ?? [];
    for (const raw of rows) {
      const cuts = (
        raw?.type === 'PlaylistPanelVideoWrapper'
          ? [raw.primary, ...((raw.counterpart as unknown[] | undefined) ?? [])]
          : [raw]
      ).filter((c): c is Raw => !!c && typeof c === 'object' && (c as Raw).type === 'PlaylistPanelVideo');

      if (!cuts.some((c) => c.video_id === query.trackId)) continue;

      const atvCut = cuts.find((c) => {
        const mvType = (
          (c.endpoint as Raw | undefined)?.payload as
            | { watchEndpointMusicSupportedConfigs?: { watchEndpointMusicConfig?: { musicVideoType?: string } } }
            | undefined
        )?.watchEndpointMusicSupportedConfigs?.watchEndpointMusicConfig?.musicVideoType;
        return mvType === 'MUSIC_VIDEO_TYPE_ATV' || !!c.album;
      }) ?? cuts.find((c) => c.video_id === query.trackId);

      if (atvCut) {
        const albumName = str(obj(atvCut.album as Json)?.name);
        const artists = Array.isArray(atvCut.artists)
          ? (atvCut.artists as { name?: string }[]).map((a) => a.name ?? '').filter(Boolean).join(', ')
          : '';
        const dur = (atvCut.duration as { seconds?: number } | undefined)?.seconds ?? null;
        enriched = {
          ...enriched,
          album: enriched.album || albumName || null,
          artist: enriched.artist || artists,
          durationSec: enriched.durationSec || (typeof dur === 'number' && dur > 0 ? dur : null),
        };
      }

      const omvCut = cuts.find((c) => {
        if (c.video_id === query.trackId || typeof c.video_id !== 'string') return false;
        const mvType = (
          (c.endpoint as Raw | undefined)?.payload as
            | { watchEndpointMusicSupportedConfigs?: { watchEndpointMusicConfig?: { musicVideoType?: string } } }
            | undefined
        )?.watchEndpointMusicSupportedConfigs?.watchEndpointMusicConfig?.musicVideoType;
        return mvType === 'MUSIC_VIDEO_TYPE_OMV';
      });
      if (omvCut && typeof omvCut.video_id === 'string') {
        omvCounterpartId = omvCut.video_id;
      }
      break;
    }
  } catch {
    // Non-fatal: continue with direct basic info lookup
  }

  // Step 1b: Read the track's own official DDEX / label description (never uses YouTube upload date)
  try {
    const info = await yt.getBasicInfo(query.trackId);
    const basic = info.basic_info;
    const desc = basic.short_description ?? '';
    const author = basic.author ?? '';
    const parsed = parseOfficialYouTubeDescription(desc, author, query.trackId, basic.title ?? query.title);
    if (parsed) {
      records.push(parsed);
      enriched = {
        ...enriched,
        album: enriched.album || parsed.albumOrMovie || null,
        language: enriched.language || parsed.language || null,
        durationSec: enriched.durationSec || (basic.duration && basic.duration > 0 ? basic.duration : null),
      };
    }
  } catch {
    // Non-fatal
  }

  // Step 1c: If paired with an official OMV on a verified label/production-house channel, harvest official film credits
  const hasFullFilmCredits = records.some(
    (r) => (r.lyricists?.length ?? 0) > 0 && (r.productionHouse || (r.arrangersProgrammers?.length ?? 0) > 0),
  );
  if (omvCounterpartId && !hasFullFilmCredits) {
    try {
      const omvInfo = await yt.getBasicInfo(omvCounterpartId);
      const basic = omvInfo.basic_info;
      const author = basic.author ?? '';
      const omvTitle = basic.title ?? '';
      if (isVerifiedOfficialChannel(author)) {
        const check = matchesOfficialCandidate(enriched, {
          title: omvTitle,
          artists: [author, enriched.artist],
          album: enriched.album ?? null,
          durationSec: basic.duration ?? null,
        });
        if (check.matched) {
          const parsed = parseOfficialYouTubeDescription(
            basic.short_description ?? '',
            author,
            omvCounterpartId,
            omvTitle,
          );
          if (parsed) {
            // Official video descriptions must never override DDEX releaseDate with upload dates
            records.push({ ...parsed, releaseDate: null });
          }
        }
      }
    } catch {
      // Non-fatal
    }
  }

  return { enrichedQuery: enriched, records };
}

// ---- Provider 2: Apple Music Official Catalog (AMP + iTunes Search) ----
async function fetchAppleMusicMetadata(query: SongMetadataQuery): Promise<PartialOfficialMetadata | null> {
  const title = cleanTitleForComparison(query.title);
  const primaryArtist = splitArtists(query.artist)[0] ?? query.artist.split(/,|&/)[0]?.trim() ?? '';
  if (!title) return null;

  const detectedLang =
    normalizeLanguage(query.language) ??
    detectExplicitLanguage(`${query.title} ${query.album ?? ''}`, title);
  const storefronts =
    detectedLang && INDIAN_LANGUAGES.has(detectedLang)
      ? dedupeStrings(['in', browserStorefront, 'us'])
      : dedupeStrings([browserStorefront, 'us']);

  const term = [title, primaryArtist].filter(Boolean).join(' ');

  // 1. Apple Music AMP API (includes composerName, isrc, exact releaseDate, recordLabel via album include)
  const token = await appleWebToken().catch(() => null);
  if (token) {
    for (const sf of storefronts) {
      const root = await appleGetJson(
        urlWith(`${AMP_BASE}/${sf}/search`, { term, types: 'songs', limit: 15, include: 'albums' }),
        { Authorization: `Bearer ${token}` },
      ).catch(() => null);
      const songs = ((obj(obj(root?.results)?.songs)?.data as Json[] | undefined) ?? [])
        .map((s) => obj(s))
        .filter((s): s is Json => !!s);
      const matched = pickBestAppleSong(songs, query, sf);
      if (matched) return matched;
    }
  }

  // 2. Public iTunes Search API fallback (CORS-friendly direct fetch, then extension fallback)
  for (const sf of storefronts) {
    const root = await appleGetJson(
      urlWith('https://itunes.apple.com/search', { term, entity: 'song', media: 'music', limit: 25, country: sf }),
      undefined,
      true,
    ).catch(() => null);
    const items = ((root?.results as Json[] | undefined) ?? [])
      .map((r) => obj(r))
      .filter((r): r is Json => !!r);
    const matched = pickBestItunesSong(items, query, sf);
    if (matched) return matched;
  }

  return null;
}

function pickBestAppleSong(songs: Json[], query: SongMetadataQuery, storefront: string): PartialOfficialMetadata | null {
  let best: { song: Json; score: number } | null = null;
  for (const song of songs) {
    const attr = obj(song.attributes);
    if (!attr) continue;
    const name = str(attr.name);
    const artistName = str(attr.artistName);
    const albumName = str(attr.albumName);
    const genres = Array.isArray(attr.genreNames) ? (attr.genreNames as unknown[]).map(str).filter(Boolean) : [];
    const durationSec = typeof attr.durationInMillis === 'number' ? Math.round(attr.durationInMillis / 1000) : null;

    const check = matchesOfficialCandidate(query, {
      title: name,
      artists: [artistName, ...(str(attr.composerName) ? [str(attr.composerName)] : [])],
      album: albumName || null,
      language: languageFromGenres(genres),
      durationSec,
      isrc: str(attr.isrc) || null,
      isCompilation: isCompilation(albumName),
    });
    if (check.matched && (!best || check.score > best.score)) {
      best = { song, score: check.score };
    }
  }
  if (!best) return null;

  const attr = obj(best.song.attributes)!;
  const name = str(attr.name);
  const artistName = str(attr.artistName);
  const albumName = str(attr.albumName) || null;
  const composerRaw = str(attr.composerName);
  const genres = Array.isArray(attr.genreNames) ? (attr.genreNames as unknown[]).map(str).filter(Boolean) : [];
  const releaseDate = parseStrictIsoDate(str(attr.releaseDate));
  const releaseYear = parseReleaseYear(str(attr.releaseDate));
  const isrc = str(attr.isrc) || null;
  const durationSec = typeof attr.durationInMillis === 'number' ? Math.round(attr.durationInMillis / 1000) : null;

  // Read official album recordLabel / copyright from included relationship when available
  const relAlbums = ((obj(obj(best.song.relationships)?.albums)?.data as Json[] | undefined) ?? [])
    .map((a) => obj(obj(a)?.attributes))
    .filter((a): a is Json => !!a);
  const albumAttr = relAlbums[0];
  const recordLabel =
    cleanLabelFromCopyright(str(albumAttr?.recordLabel)) ??
    cleanLabelFromCopyright(str(albumAttr?.copyright)) ??
    null;

  const featuringArtists = extractFeaturingArtists(name, artistName);
  const composers = composerRaw ? splitCreditNames(composerRaw) : [];
  const rawPerformers = artistName ? splitCreditNames(artistName) : [];
  const featNorm = new Set(featuringArtists.map(normalizeForMatch));
  const singers = rawPerformers.filter((p) => !featNorm.has(normalizeForMatch(p)));

  const genre = pickOfficialGenre(genres);
  const language = languageFromGenres(genres);
  const fields = [
    ...(name ? ['title'] : []),
    ...(releaseDate ? ['releaseDate'] : []),
    ...(singers.length ? ['singers'] : []),
    ...(composers.length ? ['composers'] : []),
    ...(albumName ? ['albumOrMovie'] : []),
    ...(language ? ['language'] : []),
    ...(recordLabel ? ['recordLabel'] : []),
    ...(featuringArtists.length ? ['featuringArtists'] : []),
    ...(genre ? ['genre'] : []),
    ...(durationSec ? ['durationSec'] : []),
    ...(isrc ? ['isrc'] : []),
  ];

  return {
    title: name || null,
    releaseDate,
    releaseYear,
    singers,
    composers,
    albumOrMovie: albumName,
    language,
    recordLabel,
    featuringArtists,
    genre,
    durationSec,
    isrc,
    source: {
      kind: 'apple-music',
      name: `Apple Music Catalog (${storefront.toUpperCase()})`,
      referenceId: str(best.song.id) || isrc || name,
      url: str(attr.url) || undefined,
      verifiedAt: Date.now(),
      fields,
    },
  };
}

function pickBestItunesSong(items: Json[], query: SongMetadataQuery, storefront: string): PartialOfficialMetadata | null {
  let best: { item: Json; score: number } | null = null;
  for (const item of items) {
    const name = str(item.trackName);
    const artistName = str(item.artistName);
    const albumName = str(item.collectionName);
    const genre = str(item.primaryGenreName);
    const durationSec = typeof item.trackTimeMillis === 'number' ? Math.round(item.trackTimeMillis / 1000) : null;

    const check = matchesOfficialCandidate(query, {
      title: name,
      artists: [artistName],
      album: albumName || null,
      language: genre ? languageFromGenres([genre]) : null,
      durationSec,
      isCompilation: isCompilation(albumName),
    });
    if (check.matched && (!best || check.score > best.score)) {
      best = { item, score: check.score };
    }
  }
  if (!best) return null;

  const item = best.item;
  const name = str(item.trackName);
  const artistName = str(item.artistName);
  const albumName = str(item.collectionName) || null;
  const genreRaw = str(item.primaryGenreName);
  const releaseDate = parseStrictIsoDate(str(item.releaseDate));
  const releaseYear = parseReleaseYear(str(item.releaseDate));
  const durationSec = typeof item.trackTimeMillis === 'number' ? Math.round(item.trackTimeMillis / 1000) : null;

  const featuringArtists = extractFeaturingArtists(name, artistName);
  const featNorm = new Set(featuringArtists.map(normalizeForMatch));
  const singers = (artistName ? splitCreditNames(artistName) : []).filter((p) => !featNorm.has(normalizeForMatch(p)));
  const genre = genreRaw ? pickOfficialGenre([genreRaw]) : null;
  const language = genreRaw ? languageFromGenres([genreRaw]) : null;

  const fields = [
    ...(name ? ['title'] : []),
    ...(releaseDate ? ['releaseDate'] : []),
    ...(singers.length ? ['singers'] : []),
    ...(albumName ? ['albumOrMovie'] : []),
    ...(language ? ['language'] : []),
    ...(featuringArtists.length ? ['featuringArtists'] : []),
    ...(genre ? ['genre'] : []),
    ...(durationSec ? ['durationSec'] : []),
  ];

  return {
    title: name || null,
    releaseDate,
    releaseYear,
    singers,
    albumOrMovie: albumName,
    language,
    featuringArtists,
    genre,
    durationSec,
    source: {
      kind: 'apple-music',
      name: `Apple iTunes Catalog (${storefront.toUpperCase()})`,
      referenceId: String(item.trackId ?? name),
      url: str(item.trackViewUrl) || undefined,
      verifiedAt: Date.now(),
      fields,
    },
  };
}

// ---- Provider 3: MusicBrainz Official Recording & Work API ----
const mbQuote = (s: string) => `"${s.replace(/["\\]/g, ' ').trim()}"`;

function mbArtistNames(credits: unknown): string[] {
  if (!Array.isArray(credits)) return [];
  return credits
    .map((c) => {
      const o = obj(c as Json);
      return str(o?.name) || str(obj(o?.artist)?.name);
    })
    .filter(Boolean);
}

async function fetchMusicBrainzMetadata(query: SongMetadataQuery): Promise<PartialOfficialMetadata | null> {
  const title = cleanTitleForComparison(query.title);
  const primaryArtist = query.artist.split(/,|&|\bfeat\.?\b|\bft\.?\b/i)[0]?.trim() ?? '';
  if (!title && !query.isrc) return null;

  let recordings: Json[] = [];
  if (query.isrc) {
    const cleanIsrc = query.isrc.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
    const byIsrc = await mbGetJson(urlWith(`${MB_BASE}/recording/`, { query: `isrc:${cleanIsrc}`, fmt: 'json', limit: 5 }));
    recordings = ((byIsrc?.recordings as Json[] | undefined) ?? []).map((r) => obj(r)).filter((r): r is Json => !!r);
  }

  if (!recordings.length && title && primaryArtist) {
    const byMeta = await mbGetJson(
      urlWith(`${MB_BASE}/recording/`, {
        query: `recording:${mbQuote(title)} AND artist:${mbQuote(primaryArtist)}`,
        fmt: 'json',
        limit: 8,
      }),
    );
    recordings = ((byMeta?.recordings as Json[] | undefined) ?? []).map((r) => obj(r)).filter((r): r is Json => !!r);
  }

  if (!recordings.length) return null;

  // Strictly match candidate recording
  let bestRec: { id: string; score: number } | null = null;
  for (const rec of recordings) {
    const recId = str(rec.id);
    if (!recId) continue;
    const mbScore = Number(rec.score ?? 100);
    if (!query.isrc && mbScore < 85) continue;

    const artists = mbArtistNames(rec['artist-credit']);
    const officialReleases = ((rec.releases as Json[] | undefined) ?? [])
      .map((r) => obj(r))
      .filter((r): r is Json => !!r && (!str(r.status) || str(r.status) === 'Official') && !isCompilation(str(r.title)));
    const firstAlbum = officialReleases.length ? str(officialReleases[0]!.title) : null;
    const isrcs = Array.isArray(rec.isrcs) ? (rec.isrcs as unknown[]).map(str).filter(Boolean) : [];
    const durationSec = typeof rec.length === 'number' && rec.length > 0 ? Math.round(rec.length / 1000) : null;

    const check = matchesOfficialCandidate(query, {
      title: str(rec.title),
      artists,
      album: firstAlbum,
      durationSec,
      isrc: isrcs[0] ?? null,
    });
    if (check.matched && (!bestRec || check.score > bestRec.score)) {
      bestRec = { id: recId, score: check.score };
    }
  }

  if (!bestRec) return null;

  // Fetch full recording + work relationships + labels + genres
  const detail = await mbGetJson(
    urlWith(`${MB_BASE}/recording/${bestRec.id}`, {
      inc: 'artist-credits+releases+release-groups+isrcs+artist-rels+work-rels+work-level-rels+genres+labels',
      fmt: 'json',
    }),
  );
  if (!detail) return null;

  return parseMusicBrainzRecording(detail);
}

/** Parses a MusicBrainz recording JSON document with artist/work relationships into verified role credits. */
export function parseMusicBrainzRecording(detail: Json): PartialOfficialMetadata | null {
  const recId = str(detail.id);
  const title = str(detail.title);
  if (!recId || !title) return null;

  const singers: string[] = [];
  const composers: string[] = [];
  const lyricists: string[] = [];
  const musicDirectors: string[] = [];
  const musicProducers: string[] = [];
  const arrangersProgrammers: string[] = [];
  const featuringArtists: string[] = [];
  let language: string | null = null;

  // 1. Artist credits (extract explicit "feat." joinphrases into featuringArtists)
  const artistCredit = (detail['artist-credit'] as Json[] | undefined) ?? [];
  let nextIsFeatured = false;
  for (const rawCredit of artistCredit) {
    const credit = obj(rawCredit);
    if (!credit) continue;
    const name = str(credit.name) || str(obj(credit.artist)?.name);
    const join = str(credit.joinphrase);
    if (name && nextIsFeatured) featuringArtists.push(name);
    nextIsFeatured = /\b(?:feat\.?|ft\.?|featuring)\b/i.test(join);
  }

  // 2. Recording-level artist & work relationships
  const relations = (detail.relations as Json[] | undefined) ?? [];
  for (const rawRel of relations) {
    const rel = obj(rawRel);
    if (!rel) continue;
    const type = str(rel.type).toLowerCase();
    const artistName = str(obj(rel.artist)?.name);

    if (artistName) {
      if (type === 'vocal' || type === 'lead vocals' || type === 'vocals') {
        singers.push(artistName);
      } else if (type === 'producer' || type === 'co-producer' || type === 'executive producer') {
        musicProducers.push(artistName);
      } else if (
        type === 'arranger' ||
        type === 'instrument arranger' ||
        type === 'vocal arranger' ||
        type === 'programming' ||
        type === 'orchestrator'
      ) {
        arrangersProgrammers.push(artistName);
      } else if (type === 'conductor' || type === 'music director') {
        musicDirectors.push(artistName);
      }
    }

    // Work-level relationships: composer, lyricist, official work language
    const work = obj(rel.work);
    if (work) {
      if (!language) {
        const workLangs = Array.isArray(work.languages) ? (work.languages as unknown[]).map(str) : [];
        const rawLang = str(work.language) || workLangs[0];
        language = normalizeLanguage(rawLang);
      }
      const workRels = (work.relations as Json[] | undefined) ?? [];
      for (const rawWorkRel of workRels) {
        const wRel = obj(rawWorkRel);
        if (!wRel) continue;
        const wType = str(wRel.type).toLowerCase();
        const wArtist = str(obj(wRel.artist)?.name);
        if (!wArtist) continue;
        if (wType === 'composer') {
          composers.push(wArtist);
        } else if (wType === 'lyricist') {
          lyricists.push(wArtist);
        } else if (wType === 'writer') {
          // MusicBrainz "writer" covers combined songwriter when composer/lyricist isn't split
          if (!composers.length) composers.push(wArtist);
          if (!lyricists.length) lyricists.push(wArtist);
        } else if (wType === 'arranger') {
          arrangersProgrammers.push(wArtist);
        }
      }
    }
  }

  // 3. Official releases -> earliest verified song release date (YYYY-MM-DD), album, record label
  const releases = ((detail.releases as Json[] | undefined) ?? [])
    .map((r) => obj(r))
    .filter((r): r is Json => !!r && (!str(r.status) || str(r.status) === 'Official'));

  const candidateDates: string[] = [];
  const firstRelDate = parseStrictIsoDate(str(detail['first-release-date']));
  if (firstRelDate) candidateDates.push(firstRelDate);

  let releaseYear = parseReleaseYear(str(detail['first-release-date']));
  let albumOrMovie: string | null = null;
  let recordLabel: string | null = null;

  for (const rel of releases) {
    const rg = obj(rel['release-group']);
    const secondaryTypes = Array.isArray(rg?.['secondary-types'])
      ? (rg!['secondary-types'] as unknown[]).map((s) => str(s).toLowerCase())
      : [];
    const relTitle = str(rel.title);
    if (secondaryTypes.includes('compilation') || isCompilation(relTitle)) continue;

    const d = parseStrictIsoDate(str(rel.date));
    if (d) candidateDates.push(d);
    const y = parseReleaseYear(str(rel.date));
    if (y && (!releaseYear || y < releaseYear)) releaseYear = y;

    if (!albumOrMovie && relTitle && normalizeForMatch(relTitle) !== normalizeForMatch(title)) {
      albumOrMovie = relTitle;
    }

    if (!recordLabel) {
      const labels = (rel['label-info'] as Json[] | undefined) ?? [];
      for (const li of labels) {
        const lName = str(obj(obj(li)?.label)?.name);
        if (lName && !/^\[no label\]$/i.test(lName)) {
          recordLabel = lName;
          break;
        }
      }
    }
  }

  candidateDates.sort();
  const releaseDate = candidateDates[0] ?? null;

  const isrcs = Array.isArray(detail.isrcs) ? (detail.isrcs as unknown[]).map(str).filter(Boolean) : [];
  const genres = ((detail.genres as Json[] | undefined) ?? [])
    .map((g) => str(obj(g)?.name))
    .filter(Boolean);
  const genre = pickOfficialGenre(genres);
  const durationSec = typeof detail.length === 'number' && detail.length > 0 ? Math.round(detail.length / 1000) : null;

  const fields = [
    'title',
    ...(releaseDate ? ['releaseDate'] : []),
    ...(singers.length ? ['singers'] : []),
    ...(composers.length ? ['composers'] : []),
    ...(lyricists.length ? ['lyricists'] : []),
    ...(musicDirectors.length ? ['musicDirectors'] : []),
    ...(musicProducers.length ? ['musicProducers'] : []),
    ...(arrangersProgrammers.length ? ['arrangersProgrammers'] : []),
    ...(featuringArtists.length ? ['featuringArtists'] : []),
    ...(albumOrMovie ? ['albumOrMovie'] : []),
    ...(language ? ['language'] : []),
    ...(recordLabel ? ['recordLabel'] : []),
    ...(genre ? ['genre'] : []),
    ...(durationSec ? ['durationSec'] : []),
    ...(isrcs[0] ? ['isrc'] : []),
  ];

  return {
    title,
    releaseDate,
    releaseYear,
    singers: dedupeNames(singers),
    composers: dedupeNames(composers),
    lyricists: dedupeNames(lyricists),
    musicDirectors: dedupeNames(musicDirectors),
    albumOrMovie,
    language,
    recordLabel,
    featuringArtists: dedupeNames(featuringArtists),
    genre,
    durationSec,
    musicProducers: dedupeNames(musicProducers),
    arrangersProgrammers: dedupeNames(arrangersProgrammers),
    isrc: isrcs[0] ?? null,
    source: {
      kind: 'musicbrainz',
      name: 'MusicBrainz Official Recording & Work Credits',
      referenceId: recId,
      url: `https://musicbrainz.org/recording/${recId}`,
      verifiedAt: Date.now(),
      fields,
    },
  };
}

export const defaultOfficialMetadataProvider: OfficialMetadataProvider = {
  fetchYouTubeOfficialCredits,
  fetchAppleMusicMetadata,
  fetchMusicBrainzMetadata,
};

function dedupeStrings(values: readonly string[]): string[] {
  return [...new Set(values.filter(Boolean))];
}

const SOURCE_PRIORITY: Record<MetadataSourceRef['kind'], number> = {
  'youtube-ddex': 1,
  'official-label-credits': 2,
  'apple-music': 3,
  musicbrainz: 4,
};

/**
 * Merges multiple verified authoritative partial records into a single OfficialSongMetadata object.
 * Strictly separates singer, composer, music director, lyricist, producer, and arranger roles,
 * selects the earliest verified official song release date, and never fabricates missing fields.
 */
export function mergeMetadataRecords(
  query: SongMetadataQuery,
  partials: readonly PartialOfficialMetadata[],
): OfficialSongMetadata {
  const sorted = [...partials].sort((a, b) => SOURCE_PRIORITY[a.source.kind] - SOURCE_PRIORITY[b.source.kind]);

  // 1. Official title (prefer DDEX -> Apple Music -> MusicBrainz -> playing track title)
  const title =
    sorted.find((p) => p.source.kind === 'youtube-ddex' && p.title)?.title ??
    sorted.find((p) => p.source.kind === 'apple-music' && p.title)?.title ??
    sorted.find((p) => p.source.kind === 'musicbrainz' && p.title)?.title ??
    sorted.find((p) => p.title)?.title ??
    query.title.trim();

  // 2. Earliest verified official song release date (strict YYYY-MM-DD ONLY; never upload date!)
  const verifiedDates = sorted
    .filter((p) => p.source.kind !== 'official-label-credits') // only DDEX / Apple Music / MusicBrainz dates
    .map((p) => parseStrictIsoDate(p.releaseDate))
    .filter((d): d is string => !!d)
    .sort();
  const releaseDate = verifiedDates[0] ?? null;

  const years = sorted
    .map((p) => p.releaseYear ?? parseReleaseYear(p.releaseDate))
    .filter((y): y is number => typeof y === 'number')
    .sort((a, b) => a - b);
  const releaseYear = releaseDate ? parseReleaseYear(releaseDate) : (years[0] ?? null);

  // 3. Strictly role-separated technical & artistic credits
  const composers = dedupeNames(sorted.flatMap((p) => p.composers ?? []));
  const lyricists = dedupeNames(sorted.flatMap((p) => p.lyricists ?? []));
  const musicDirectors = dedupeNames(sorted.flatMap((p) => p.musicDirectors ?? []));
  const musicProducers = dedupeNames(sorted.flatMap((p) => p.musicProducers ?? []));
  const arrangersProgrammers = dedupeNames(sorted.flatMap((p) => p.arrangersProgrammers ?? []));
  const featuringArtists = dedupeNames([
    ...sorted.flatMap((p) => p.featuringArtists ?? []),
    ...extractFeaturingArtists(query.title, query.artist),
  ]);

  // Singers: ALWAYS prefer explicit role-labeled vocalist credits (DDEX, official label, MusicBrainz).
  // Only fall back to Apple Music's performer line when no role-labeled vocalist list exists, AND
  // exclude pure composers/music directors when other vocalists are present so roles never get confused.
  const explicitSingers = dedupeNames(
    sorted
      .filter((p) => p.source.kind !== 'apple-music')
      .flatMap((p) => p.singers ?? []),
  );
  let singers: string[];
  if (explicitSingers.length > 0) {
    singers = explicitSingers;
  } else {
    const applePerformers = dedupeNames(
      sorted.filter((p) => p.source.kind === 'apple-music').flatMap((p) => p.singers ?? []),
    );
    const nonSingerKeys = new Set(
      [...composers, ...musicDirectors, ...lyricists].map(normalizeForMatch),
    );
    const filtered = applePerformers.filter((name) => !nonSingerKeys.has(normalizeForMatch(name)));
    // Keep filtered vocalists when composer+singer were mixed; preserve solo singer-songwriter (e.g., Ed Sheeran)
    singers = filtered.length > 0 ? filtered : applePerformers;
  }

  // 4. Movie / Album name
  const albumOrMovie =
    sorted.find((p) => p.albumOrMovie)?.albumOrMovie ??
    query.album?.trim() ??
    null;

  // 5. Original Language
  const language =
    sorted.find((p) => p.source.kind === 'musicbrainz' && p.language)?.language ??
    sorted.find((p) => p.source.kind === 'youtube-ddex' && p.language)?.language ??
    sorted.find((p) => p.source.kind === 'official-label-credits' && p.language)?.language ??
    sorted.find((p) => p.source.kind === 'apple-music' && p.language)?.language ??
    normalizeLanguage(query.language) ??
    detectExplicitLanguage(`${query.title} ${query.album ?? ''}`, cleanTitleForComparison(query.title)) ??
    null;

  // 6. Record Label & Production House (kept strictly separate)
  const recordLabel =
    sorted.find((p) => p.source.kind === 'youtube-ddex' && p.recordLabel)?.recordLabel ??
    sorted.find((p) => p.source.kind === 'official-label-credits' && p.recordLabel)?.recordLabel ??
    sorted.find((p) => p.source.kind === 'apple-music' && p.recordLabel)?.recordLabel ??
    sorted.find((p) => p.source.kind === 'musicbrainz' && p.recordLabel)?.recordLabel ??
    null;

  const productionHouse =
    sorted.find((p) => p.productionHouse)?.productionHouse ??
    null;

  // 7. Genre, Duration, ISRC, Release Version
  const genre =
    sorted.find((p) => p.source.kind === 'apple-music' && p.genre)?.genre ??
    sorted.find((p) => p.genre)?.genre ??
    null;

  const durationSec =
    sorted.find((p) => p.source.kind === 'apple-music' && p.durationSec)?.durationSec ??
    sorted.find((p) => p.durationSec)?.durationSec ??
    (query.durationSec && query.durationSec > 0 ? Math.round(query.durationSec) : null);

  const isrc =
    sorted.find((p) => p.isrc)?.isrc ??
    query.isrc ??
    null;

  const releaseVersion =
    query.releaseVersion ??
    detectReleaseVersion(query.title) ??
    'Original';

  const sources = sorted.map((p) => p.source);
  const completeness: 'complete' | 'partial' =
    releaseDate &&
    singers.length > 0 &&
    (composers.length > 0 || lyricists.length > 0) &&
    !!recordLabel
      ? 'complete'
      : 'partial';

  return {
    trackId: query.trackId,
    title,
    releaseDate,
    releaseYear,
    singers,
    composers,
    lyricists,
    musicDirectors,
    albumOrMovie,
    language,
    recordLabel,
    productionHouse,
    featuringArtists,
    genre,
    durationSec,
    musicProducers,
    arrangersProgrammers,
    isrc,
    releaseVersion,
    sources,
    verifiedAt: Date.now(),
    completeness,
  };
}

interface CachedMetadataEntry {
  metadata: OfficialSongMetadata;
  at: number;
}

interface StoredMetadataCache {
  byTrackId: Record<string, CachedMetadataEntry>;
  byCanonical: Record<string, CachedMetadataEntry>;
}

/** Builds a canonical song key so identical tracks share verified metadata across Search, Playlists, Albums & Now Playing. */
export function buildCanonicalMetadataKey(
  query: Pick<SongMetadataQuery, 'title' | 'artist' | 'album' | 'language' | 'isrc' | 'releaseVersion'>,
): string {
  if (query.isrc?.trim()) {
    return `isrc:${query.isrc.replace(/[^A-Za-z0-9]/g, '').toUpperCase()}`;
  }
  const title = normalizeForMatch(cleanTitleForComparison(query.title));
  const primaryArtist = splitArtists(query.artist)[0] ?? normalizeForMatch(query.artist);
  const album = query.album ? normalizeForMatch(cleanTitleForComparison(query.album)) : '';
  const lang = normalizeLanguage(query.language)?.toLowerCase() ?? '';
  const version = (query.releaseVersion ?? detectReleaseVersion(query.title) ?? 'original').toLowerCase();
  return `song:${title}|${primaryArtist}|${album}|${lang}|${version}`;
}

export class OfficialSongMetadataService {
  private readonly provider: OfficialMetadataProvider;
  private readonly memoryByTrack = new Map<string, CachedMetadataEntry>();
  private readonly memoryByCanonical = new Map<string, CachedMetadataEntry>();
  private readonly inflight = new Map<string, Promise<OfficialSongMetadata>>();

  constructor(provider: OfficialMetadataProvider = defaultOfficialMetadataProvider) {
    this.provider = provider;
  }

  private readStore(): StoredMetadataCache {
    if (typeof localStorage === 'undefined') return { byTrackId: {}, byCanonical: {} };
    try {
      const parsed = JSON.parse(localStorage.getItem(CACHE_KEY) ?? '{}') as Partial<StoredMetadataCache>;
      return {
        byTrackId: parsed.byTrackId && typeof parsed.byTrackId === 'object' ? parsed.byTrackId : {},
        byCanonical: parsed.byCanonical && typeof parsed.byCanonical === 'object' ? parsed.byCanonical : {},
      };
    } catch {
      return { byTrackId: {}, byCanonical: {} };
    }
  }

  private writeStore(store: StoredMetadataCache): void {
    if (typeof localStorage === 'undefined') return;
    try {
      for (const bucket of [store.byTrackId, store.byCanonical]) {
        const keys = Object.keys(bucket);
        if (keys.length > CACHE_LIMIT) {
          keys
            .sort((a, b) => (bucket[a]?.at ?? 0) - (bucket[b]?.at ?? 0))
            .slice(0, keys.length - CACHE_LIMIT)
            .forEach((k) => delete bucket[k]);
        }
      }
      localStorage.setItem(CACHE_KEY, JSON.stringify(store));
    } catch {
      // Storage quota exceeded or disabled; in-memory cache still operates
    }
  }

  private isFresh(entry: CachedMetadataEntry): boolean {
    const ttl = entry.metadata.completeness === 'complete' ? COMPLETE_TTL_MS : PARTIAL_TTL_MS;
    return Date.now() - entry.at <= ttl;
  }

  /** Synchronously peeks cached verified metadata if already available and fresh. */
  peek(query: SongMetadataQuery): OfficialSongMetadata | null {
    const canonicalKey = buildCanonicalMetadataKey(query);
    const store = this.readStore();

    const byTrack = this.memoryByTrack.get(query.trackId) ?? store.byTrackId[query.trackId] ?? null;
    if (byTrack && this.isFresh(byTrack)) {
      this.memoryByTrack.set(query.trackId, byTrack);
      return byTrack.metadata;
    }

    const byCanon = this.memoryByCanonical.get(canonicalKey) ?? store.byCanonical[canonicalKey] ?? null;
    if (byCanon && this.isFresh(byCanon)) {
      this.memoryByCanonical.set(canonicalKey, byCanon);
      return { ...byCanon.metadata, trackId: query.trackId };
    }

    return null;
  }

  private persist(query: SongMetadataQuery, metadata: OfficialSongMetadata): void {
    const entry: CachedMetadataEntry = { metadata, at: Date.now() };
    const canonicalKey = buildCanonicalMetadataKey({
      ...query,
      isrc: metadata.isrc ?? query.isrc,
      album: metadata.albumOrMovie ?? query.album,
      language: metadata.language ?? query.language,
      releaseVersion: metadata.releaseVersion ?? query.releaseVersion,
    });
    const baseCanonicalKey = buildCanonicalMetadataKey(query);

    this.memoryByTrack.set(query.trackId, entry);
    this.memoryByCanonical.set(canonicalKey, entry);
    this.memoryByCanonical.set(baseCanonicalKey, entry);

    const store = this.readStore();
    store.byTrackId[query.trackId] = entry;
    store.byCanonical[canonicalKey] = entry;
    store.byCanonical[baseCanonicalKey] = entry;
    this.writeStore(store);
  }

  invalidate(trackId: string): void {
    const existing = this.memoryByTrack.get(trackId);
    this.memoryByTrack.delete(trackId);
    const store = this.readStore();
    const stored = store.byTrackId[trackId];
    delete store.byTrackId[trackId];

    const target = existing?.metadata ?? stored?.metadata;
    if (target) {
      for (const [k, v] of this.memoryByCanonical.entries()) {
        if (v.metadata.trackId === trackId || (target.isrc && v.metadata.isrc === target.isrc)) {
          this.memoryByCanonical.delete(k);
        }
      }
      for (const [k, v] of Object.entries(store.byCanonical)) {
        if (v.metadata.trackId === trackId || (target.isrc && v.metadata.isrc === target.isrc)) {
          delete store.byCanonical[k];
        }
      }
    }
    this.writeStore(store);
  }

  clearCache(): void {
    this.memoryByTrack.clear();
    this.memoryByCanonical.clear();
    this.inflight.clear();
    if (typeof localStorage !== 'undefined') {
      try {
        localStorage.removeItem(CACHE_KEY);
      } catch {
        // Ignore
      }
    }
  }

  /**
   * Retrieves complete, officially verified song metadata from authoritative sources.
   * Deduplicates concurrent requests, caches complete & partial results with automatic
   * refresh for incomplete metadata, and never fabricates unavailable credits.
   */
  async resolve(
    query: SongMetadataQuery,
    options: { forceRefresh?: boolean } = {},
  ): Promise<OfficialSongMetadata> {
    if (!options.forceRefresh) {
      const cached = this.peek(query);
      if (cached) return cached;
    }

    const dedupeKey = `${query.trackId}|${buildCanonicalMetadataKey(query)}|${options.forceRefresh ? 'refresh' : 'norm'}`;
    const running = this.inflight.get(dedupeKey);
    if (running) return running;

    const work = this.fetchAndMerge(query)
      .then(({ metadata, hadTransientError }) => {
        // Persist verified results; avoid caching empty transient network failures
        if (!hadTransientError || metadata.sources.length > 0) {
          this.persist(query, metadata);
        }
        return metadata;
      })
      .finally(() => {
        this.inflight.delete(dedupeKey);
      });

    this.inflight.set(dedupeKey, work);
    return work;
  }

  private async fetchAndMerge(
    query: SongMetadataQuery,
  ): Promise<{ metadata: OfficialSongMetadata; hadTransientError: boolean }> {
    const partials: PartialOfficialMetadata[] = [];
    let workingQuery: SongMetadataQuery = { ...query };
    let hadTransientError = false;

    // 1. Official YouTube DDEX distribution & verified label credits (also enriches movie/album name!)
    try {
      const ytResult = await this.provider.fetchYouTubeOfficialCredits(workingQuery);
      workingQuery = ytResult.enrichedQuery;
      partials.push(...ytResult.records);
    } catch {
      hadTransientError = true;
    }

    // 2. Official Apple Music Catalog (gives exact releaseDate, composerName, genre, recordLabel, ISRC)
    try {
      const apple = await this.provider.fetchAppleMusicMetadata(workingQuery);
      if (apple) {
        partials.push(apple);
        if (apple.isrc && !workingQuery.isrc) {
          workingQuery = { ...workingQuery, isrc: apple.isrc };
        }
        if (apple.albumOrMovie && !workingQuery.album) {
          workingQuery = { ...workingQuery, album: apple.albumOrMovie };
        }
        if (apple.language && !workingQuery.language) {
          workingQuery = { ...workingQuery, language: apple.language };
        }
      }
    } catch {
      hadTransientError = true;
    }

    // 3. Official MusicBrainz Recording & Work API (uses exact ISRC when available for 1:1 technical credits)
    try {
      const mb = await this.provider.fetchMusicBrainzMetadata(workingQuery);
      if (mb) partials.push(mb);
    } catch {
      hadTransientError = true;
    }

    const metadata = mergeMetadataRecords(workingQuery, partials);
    return { metadata, hadTransientError };
  }
}

export const officialSongMetadataService = new OfficialSongMetadataService();
