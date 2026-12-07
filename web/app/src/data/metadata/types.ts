/**
 * Authoritative official song metadata model for Hello Music.
 *
 * Accuracy rule: every optional field remains `null` / `[]` until confirmed by
 * a verified official source (official distribution DDEX credits, verified
 * music label / production house credits, Apple Music catalog, or MusicBrainz
 * official recording/work records). Missing fields are never fabricated.
 */

export const RELEASE_DATE_UNAVAILABLE = 'Release date not officially confirmed.';
export const CREDIT_UNAVAILABLE = 'Official credit unavailable.';

export type MetadataSourceKind =
  | 'youtube-ddex'
  | 'official-label-credits'
  | 'apple-music'
  | 'musicbrainz';

export interface MetadataSourceRef {
  kind: MetadataSourceKind;
  name: string;
  referenceId: string;
  url?: string;
  verifiedAt: number;
  fields: string[];
}

export interface SongMetadataQuery {
  /** Active playing track identifier (YouTube Music videoId). */
  trackId: string;
  title: string;
  artist: string;
  album?: string | null;
  language?: string | null;
  durationSec?: number | null;
  isrc?: string | null;
  releaseVersion?: string | null;
}

export interface OfficialSongMetadata {
  /** Exact playing track ID this metadata is bound to. */
  trackId: string;
  /** Official original song title. */
  title: string;
  /** Official original song release date as strict ISO `YYYY-MM-DD`, or null if exact date is not officially confirmed. */
  releaseDate: string | null;
  /** Officially confirmed release year (used for disambiguation/matching; never rendered as a fabricated full date). */
  releaseYear: number | null;
  /** All officially credited singers / vocalists. */
  singers: string[];
  /** Original music composer(s). */
  composers: string[];
  /** Officially credited lyricist(s). */
  lyricists: string[];
  /** Official music director(s), where separately credited. */
  musicDirectors: string[];
  /** Original movie or album name. */
  albumOrMovie: string | null;
  /** Original song language (canonical name, e.g., Telugu, Hindi, Tamil, English). */
  language: string | null;
  /** Official music / record label. */
  recordLabel: string | null;
  /** Original movie or music production company / banner. */
  productionHouse: string | null;
  /** Officially credited featuring artists. */
  featuringArtists: string[];
  /** Officially identified genre, where available. */
  genre: string | null;
  /** Original track duration in seconds. */
  durationSec: number | null;
  /** Officially credited music producer(s). */
  musicProducers: string[];
  /** Officially credited music arranger(s) / programmer(s). */
  arrangersProgrammers: string[];
  /** Official ISRC code, when provided by Apple Music / MusicBrainz / distributor. */
  isrc: string | null;
  /** Release edition (e.g., Original, Remix, Live, Acoustic). */
  releaseVersion: string | null;
  /** Authoritative source provenance references backing these fields. */
  sources: MetadataSourceRef[];
  /** Timestamp (epoch ms) when verified metadata was last fetched. */
  verifiedAt: number;
  /** Whether core official credits (releaseDate + singers + composer/lyricist + label) are complete. */
  completeness: 'complete' | 'partial';
}

/** Partial verified contribution returned by an individual authoritative source. */
export interface PartialOfficialMetadata {
  title?: string | null;
  releaseDate?: string | null;
  releaseYear?: number | null;
  singers?: string[];
  composers?: string[];
  lyricists?: string[];
  musicDirectors?: string[];
  albumOrMovie?: string | null;
  language?: string | null;
  recordLabel?: string | null;
  productionHouse?: string | null;
  featuringArtists?: string[];
  genre?: string | null;
  durationSec?: number | null;
  musicProducers?: string[];
  arrangersProgrammers?: string[];
  isrc?: string | null;
  releaseVersion?: string | null;
  source: MetadataSourceRef;
}

export interface OfficialMetadataCandidate {
  title: string;
  artists: string[];
  album?: string | null;
  language?: string | null;
  durationSec?: number | null;
  isrc?: string | null;
  releaseVersion?: string | null;
  isCompilation?: boolean;
}

export interface OfficialMetadataProvider {
  fetchYouTubeOfficialCredits(query: SongMetadataQuery): Promise<{
    enrichedQuery: SongMetadataQuery;
    records: PartialOfficialMetadata[];
  }>;
  fetchAppleMusicMetadata(query: SongMetadataQuery): Promise<PartialOfficialMetadata | null>;
  fetchMusicBrainzMetadata(query: SongMetadataQuery): Promise<PartialOfficialMetadata | null>;
}
