import {
  Building2,
  Calendar,
  ChevronDown,
  Clapperboard,
  Clock,
  Cpu,
  ExternalLink,
  Film,
  Globe,
  Mic2,
  Music,
  Music2,
  PenTool,
  RefreshCw,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Tag,
  Users,
} from 'lucide-react';
import { useMemo, useState, type ReactNode } from 'react';
import {
  formatOfficialReleaseDate,
  formatTrackDuration,
} from '@/data/metadata/creditParser';
import {
  CREDIT_UNAVAILABLE,
  RELEASE_DATE_UNAVAILABLE,
  type SongMetadataQuery,
} from '@/data/metadata/types';
import { useOfficialSongMetadata } from '@/data/metadata/useOfficialSongMetadata';
import { usePlayer } from '@/state/player';

const SINGLE_LANGUAGE_HINTS = [
  'telugu',
  'hindi',
  'tamil',
  'malayalam',
  'kannada',
  'punjabi',
  'bengali',
  'marathi',
  'english',
] as const;

function singleLanguageFromSource(sourceTitle: string | undefined): string | null {
  if (!sourceTitle) return null;
  const matched = SINGLE_LANGUAGE_HINTS.filter((lang) => new RegExp(`\\b${lang}\\b`, 'i').test(sourceTitle));
  return matched.length === 1 ? matched[0]! : null;
}

interface MetaRowProps {
  icon: ReactNode;
  label: string;
  value: string | null;
  fallback?: string;
  accentClass?: string;
  testId?: string;
}

function MetaRow({
  icon,
  label,
  value,
  fallback = CREDIT_UNAVAILABLE,
  accentClass = 'bg-white/8 text-white/75',
  testId,
}: MetaRowProps) {
  const available = !!value && value.trim().length > 0;
  return (
    <div
      className="flex items-start gap-3 rounded-[12px] bg-white/[0.04] px-3 py-2.5 transition-colors hover:bg-white/[0.065]"
      data-meta-row={testId}
    >
      <span
        className={`mt-0.5 grid size-7 flex-none place-items-center rounded-[8px] border border-white/10 ${accentClass}`}
        aria-hidden="true"
      >
        {icon}
      </span>
      <div className="min-w-0 flex-1">
        <div className="type-[600_11px/14px] tracking-[0.06em] text-white/55 uppercase">{label}</div>
        <div
          className={`mt-0.5 break-words type-[500_13.5px/19px] ${
            available ? 'text-white/95' : 'italic text-white/45'
          }`}
          data-meta-value={testId}
        >
          {available ? value : fallback}
        </div>
      </div>
    </div>
  );
}

function SectionHeading({ children }: { children: ReactNode }) {
  return (
    <h3 className="mb-2.5 px-1 type-[700_11px/14px] tracking-[0.12em] text-white/60 uppercase">
      {children}
    </h3>
  );
}

function joinList(items: readonly string[] | undefined): string | null {
  return items && items.length > 0 ? items.join(', ') : null;
}

/**
 * Premium OTT-style Song Information & Verified Credits panel for Now Playing.
 * Displays all 15 official metadata fields with strict role separation,
 * official verification provenance, and an expandable Full Credits drawer.
 */
export function SongInfoPanel() {
  const nowPlaying = usePlayer((s) => s.nowPlaying);
  const entry = usePlayer((s) => {
    const current = s.queue[s.index];
    return current && current.track.videoId === s.nowPlaying?.videoId ? current : null;
  });

  const [fullCreditsOpen, setFullCreditsOpen] = useState(false);

  const query = useMemo<SongMetadataQuery | null>(() => {
    if (!nowPlaying) return null;
    return {
      trackId: nowPlaying.videoId,
      title: nowPlaying.title,
      artist: nowPlaying.artist,
      album: entry?.track.album?.name ?? null,
      language: singleLanguageFromSource(entry?.source?.title),
      durationSec: nowPlaying.durationSec || entry?.track.durationSec || null,
    };
  }, [nowPlaying, entry]);

  const { metadata, loading, refresh } = useOfficialSongMetadata(query);

  if (!nowPlaying) return null;

  const displayTitle = metadata?.title || nowPlaying.title;
  const formattedReleaseDate = formatOfficialReleaseDate(metadata?.releaseDate);
  const displayDuration = formatTrackDuration(metadata?.durationSec ?? nowPlaying.durationSec);
  const verifiedSourceCount = metadata?.sources.length ?? 0;

  return (
    <div
      className="flex h-full min-h-0 w-full flex-col overflow-hidden rounded-[22px] border border-white/14 bg-black/42 text-primary shadow-[0_24px_64px_-18px_rgb(0_0_0/0.72)] [backdrop-filter:blur(26px)_saturate(165%)]"
      data-song-info-panel
    >
      {/* Top OTT Header */}
      <div className="flex flex-none items-center justify-between gap-3 border-b border-white/10 px-5 py-4">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="type-[700_11px/14px] tracking-[0.14em] text-white/60 uppercase">
              Song Information
            </span>
            {verifiedSourceCount > 0 ? (
              <span
                className="inline-flex items-center gap-1 rounded-full border border-emerald-400/25 bg-emerald-500/15 px-2 py-0.5 type-[600_10px/13px] text-emerald-200"
                data-verified-badge
              >
                <ShieldCheck size={11} />
                <span>Verified</span>
              </span>
            ) : loading ? (
              <span className="inline-flex items-center gap-1 rounded-full border border-white/15 bg-white/8 px-2 py-0.5 type-[600_10px/13px] text-white/70">
                Verifying…
              </span>
            ) : null}
          </div>
          <h2 className="mt-1 truncate type-[700_17px/22px] text-white">{displayTitle}</h2>
        </div>

        <button
          type="button"
          className="grid size-8 flex-none place-items-center rounded-full border border-white/12 bg-white/8 text-white/80 transition-[background-color,color,transform] duration-150 hover:bg-white/15 hover:text-white active:scale-95 disabled:opacity-50"
          aria-label="Refresh song information"
          title="Refresh official credits"
          data-refresh-metadata
          disabled={loading}
          onClick={refresh}
        >
          <RefreshCw size={14} className={loading ? 'animate-spin' : undefined} />
        </button>
      </div>

      {/* Scrollable Metadata Content */}
      <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-5 py-4">
        {/* 1. SONG INFORMATION */}
        <section aria-label="Song Information" data-section="song-information">
          <SectionHeading>Song Information</SectionHeading>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <MetaRow
              icon={<Music2 size={14} />}
              label="Song"
              value={displayTitle}
              testId="song-title"
            />
            <MetaRow
              icon={<Calendar size={14} />}
              label="Release Date"
              value={formattedReleaseDate}
              fallback={RELEASE_DATE_UNAVAILABLE}
              accentClass="bg-sky-500/15 text-sky-200 border-sky-400/20"
              testId="release-date"
            />
            <MetaRow
              icon={<Film size={14} />}
              label="Movie / Album"
              value={metadata?.albumOrMovie ?? entry?.track.album?.name ?? null}
              testId="movie-album"
            />
            <MetaRow
              icon={<Globe size={14} />}
              label="Language"
              value={metadata?.language ?? null}
              testId="language"
            />
          </div>
        </section>

        {/* 2. ARTISTS & CREDITS (distinct icons & accents for Singer vs Composer vs Music Director vs Lyricist) */}
        <section aria-label="Artists and Credits" data-section="artists-credits">
          <SectionHeading>Artists &amp; Credits</SectionHeading>
          <div className="space-y-2">
            <MetaRow
              icon={<Mic2 size={14} />}
              label="Singers / Vocalists"
              value={joinList(metadata?.singers)}
              accentClass="bg-rose-500/18 text-rose-200 border-rose-400/25"
              testId="singers"
            />
            <MetaRow
              icon={<Music size={14} />}
              label="Music Composer"
              value={joinList(metadata?.composers)}
              accentClass="bg-violet-500/18 text-violet-200 border-violet-400/25"
              testId="composers"
            />
            <MetaRow
              icon={<Sparkles size={14} />}
              label="Music Director"
              value={joinList(metadata?.musicDirectors)}
              accentClass="bg-amber-500/18 text-amber-200 border-amber-400/25"
              testId="music-directors"
            />
            <MetaRow
              icon={<PenTool size={14} />}
              label="Lyricist"
              value={joinList(metadata?.lyricists)}
              accentClass="bg-emerald-500/18 text-emerald-200 border-emerald-400/25"
              testId="lyricists"
            />
            <MetaRow
              icon={<SlidersHorizontal size={14} />}
              label="Music Producer"
              value={joinList(metadata?.musicProducers)}
              accentClass="bg-cyan-500/15 text-cyan-200 border-cyan-400/20"
              testId="music-producers"
            />
            <MetaRow
              icon={<Users size={14} />}
              label="Featuring Artists"
              value={joinList(metadata?.featuringArtists)}
              testId="featuring-artists"
            />
          </div>
        </section>

        {/* 3. ADDITIONAL DETAILS */}
        <section aria-label="Additional Details" data-section="additional-details">
          <SectionHeading>Additional Details</SectionHeading>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <MetaRow
              icon={<Building2 size={14} />}
              label="Record Label"
              value={metadata?.recordLabel ?? null}
              testId="record-label"
            />
            <MetaRow
              icon={<Clapperboard size={14} />}
              label="Production House"
              value={metadata?.productionHouse ?? null}
              testId="production-house"
            />
            <MetaRow
              icon={<Tag size={14} />}
              label="Genre"
              value={metadata?.genre ?? null}
              testId="genre"
            />
            <MetaRow
              icon={<Clock size={14} />}
              label="Duration"
              value={displayDuration}
              testId="duration"
            />
          </div>
        </section>

        {/* 4. EXPANDABLE FULL CREDITS & VERIFIED SOURCES */}
        <section
          aria-label="Full Credits"
          className="overflow-hidden rounded-[14px] border border-white/10 bg-white/[0.035]"
          data-section="full-credits"
        >
          <button
            type="button"
            className="flex w-full items-center justify-between gap-2 px-3.5 py-3 text-left transition-colors hover:bg-white/[0.04]"
            aria-expanded={fullCreditsOpen}
            data-full-credits-toggle
            onClick={() => setFullCreditsOpen((open) => !open)}
          >
            <div className="flex items-center gap-2">
              <Cpu size={14} className="text-white/70" />
              <span className="type-[600_13px/18px] text-white/90">Full Credits</span>
              <span className="rounded-full bg-white/10 px-2 py-0.5 type-[600_10px/13px] text-white/65">
                {verifiedSourceCount} {verifiedSourceCount === 1 ? 'source' : 'sources'}
              </span>
            </div>
            <ChevronDown
              size={16}
              className={`text-white/65 transition-transform duration-200 ${fullCreditsOpen ? 'rotate-180' : ''}`}
            />
          </button>

          {fullCreditsOpen && (
            <div className="space-y-2.5 border-t border-white/10 px-3.5 py-3" data-full-credits-body>
              <MetaRow
                icon={<Cpu size={14} />}
                label="Arranger / Programmer"
                value={joinList(metadata?.arrangersProgrammers)}
                testId="arrangers-programmers"
              />
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <MetaRow
                  icon={<Tag size={14} />}
                  label="Release Version"
                  value={metadata?.releaseVersion ?? 'Original'}
                  testId="release-version"
                />
                <MetaRow
                  icon={<ShieldCheck size={14} />}
                  label="ISRC"
                  value={metadata?.isrc ?? null}
                  testId="isrc"
                />
              </div>

              <div className="rounded-[12px] bg-black/25 px-3 py-2.5">
                <div className="type-[600_11px/14px] tracking-[0.06em] text-white/55 uppercase">
                  Official Verification Sources
                </div>
                {metadata && metadata.sources.length > 0 ? (
                  <ul className="mt-2 space-y-1.5" data-verified-sources>
                    {metadata.sources.map((src) => (
                      <li
                        key={`${src.kind}-${src.referenceId}`}
                        className="flex items-center justify-between gap-2 type-[500_12px/16px] text-white/80"
                      >
                        <span className="min-w-0 truncate">{src.name}</span>
                        {src.url && (
                          <a
                            href={src.url}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex flex-none items-center gap-1 text-white/60 transition-colors hover:text-white"
                            aria-label={`Open ${src.name}`}
                          >
                            <ExternalLink size={12} />
                          </a>
                        )}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="mt-1.5 type-[500_12px/16px] italic text-white/45">
                    {loading
                      ? 'Checking official music catalogs and distribution credits…'
                      : 'No external official catalog sources verified for this track yet.'}
                  </p>
                )}
              </div>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
