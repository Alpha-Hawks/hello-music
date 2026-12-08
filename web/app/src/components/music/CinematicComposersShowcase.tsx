import { ChevronDown, Expand, Music2 } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { PlayIcon } from '@/components/icons/Transport';
import {
  FEATURED_COMPOSERS,
  NAV_ORDERED_COMPOSERS,
  STAGE_ORDERED_COMPOSERS,
  type ComposerId,
  type FeaturedComposer,
} from '@/data/composers';
import type { ComposerTrackEntry } from '@/data/music/composerDiscovery';
import { useComposerDiscovery } from '@/data/music/queries';
import { usePlayer } from '@/state/player';
import { Artwork } from './Artwork';
import { ExplicitBadge } from './ExplicitBadge';
import { playList } from './play';
import { TrackMenu } from './TrackMenu';

export interface CinematicComposersShowcaseProps {
  onOpenExplorer?: () => void;
  /** Whether the composer showcase starts expanded (false by default on Home; toggled via the full-width bar button). */
  defaultOpen?: boolean;
}

type ComposerVisualState = 'illuminated' | 'dimmed';

function ComposerCutout({
  entry,
  visualState,
  eager,
  onSelect,
}: {
  entry: FeaturedComposer;
  visualState: ComposerVisualState;
  eager: boolean;
  onSelect: () => void;
}) {
  const [failed, setFailed] = useState(false);
  const illuminated = visualState === 'illuminated';
  const { leftPct, bottomPct, heightPct, zIndex, depth, enterDelayMs, floatDurationSec } = entry.stage;

  const wrapperStyle = {
    left: `${leftPct}%`,
    bottom: `${bottomPct}%`,
    height: `${heightPct}%`,
    aspectRatio: `${entry.width} / ${entry.height}`,
    zIndex: illuminated ? 35 : zIndex,
    '--ott-glow': entry.glowRgb,
    '--ott-delay': `${enterDelayMs}ms`,
    '--ott-float-dur': `${floatDurationSec}s`,
    transform: `translate3d(calc(-50% + var(--ott-px) * ${depth}), calc(var(--ott-py) * ${depth}), 0) scale(${illuminated ? 1.07 : 1})`,
  } as CSSProperties;

  return (
    <button
      type="button"
      data-hero-composer={entry.id}
      data-composer-name={entry.name}
      data-composer-state={visualState}
      aria-pressed={illuminated}
      aria-label={`${entry.name} — ${entry.languages.join(', ')}`}
      onClick={onSelect}
      style={wrapperStyle}
      className="ott-actor-cutout group/composer absolute cursor-pointer select-none border-0 bg-transparent p-0 focus-visible:outline-none"
    >
      <span className="ott-actor-enter block size-full">
        <span className="ott-actor-float block size-full">
          <img
            src={failed ? entry.fallbackUrl : entry.imageUrl}
            alt={entry.name}
            width={entry.width}
            height={entry.height}
            loading={eager ? 'eager' : 'lazy'}
            decoding="async"
            fetchPriority={eager ? 'high' : 'auto'}
            draggable={false}
            onError={() => {
              if (!failed) setFailed(true);
            }}
            className="ott-actor-img pointer-events-none block size-full object-contain object-bottom"
          />
        </span>
      </span>

      <span
        aria-hidden="true"
        className={`pointer-events-none absolute bottom-[10%] left-1/2 -translate-x-1/2 whitespace-nowrap type-[600_12px/15px] tracking-[0.03em] text-white/95 [text-shadow:0_2px_12px_rgb(0_0_0/0.95),0_1px_3px_rgb(0_0_0/0.9)] transition-opacity duration-200 max-sm:hidden ${
          illuminated ? 'opacity-100' : 'opacity-0 group-hover/composer:opacity-95 group-focus-visible/composer:opacity-95'
        }`}
      >
        {entry.name}
      </span>
    </button>
  );
}

function ComposerSongRow({
  entry,
  onPlay,
  isActive,
}: {
  entry: ComposerTrackEntry;
  onPlay: () => void;
  isActive: boolean;
}) {
  const { track, singers, albumOrMovie, composerName, language, releaseYear, creditRole } = entry;
  const subtitleParts = [singers, albumOrMovie, language, releaseYear].filter(Boolean);

  return (
    <div
      className={`group/song flex min-w-0 items-center gap-3 border-b border-divider/50 py-2 px-2 transition-colors last:border-b-0 hover:bg-quinary/70 rounded-[10px] ${
        isActive ? 'bg-quinary/60' : ''
      }`}
      data-composer-song-card={track.videoId}
      data-credit-role={creditRole}
      data-playing={isActive || undefined}
    >
      <div className="group/art relative size-12 flex-none overflow-hidden rounded-[8px]">
        <Artwork src={track.thumbnail} displayWidth={48} aspect={1} radius="8px" />
        <button
          type="button"
          className={`absolute inset-0 z-2 grid cursor-pointer place-items-center rounded-[inherit] bg-black/45 text-white transition-opacity duration-150 ${
            isActive ? 'opacity-100' : 'opacity-0 group-hover/song:opacity-100 focus-visible:opacity-100'
          }`}
          aria-label={`Play ${track.title}`}
          onClick={onPlay}
        >
          <PlayIcon size={16} />
        </button>
      </div>

      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <div className="flex min-w-0 items-center gap-1">
          <button
            type="button"
            className={`min-w-0 truncate text-left type-[600_13.5px/18px] cursor-pointer hover:underline ${
              isActive ? 'text-key' : 'text-primary'
            }`}
            onClick={onPlay}
          >
            {track.title}
          </button>
          {track.explicit && <ExplicitBadge size={12} />}
        </div>
        <div className="truncate type-[500_12px/16px] text-secondary" title={subtitleParts.join(' · ')}>
          {subtitleParts.join(' · ')}
        </div>
        <div className="truncate type-[500_11px/14px] text-tertiary">
          Music: {composerName}
        </div>
      </div>

      <TrackMenu
        track={track}
        className="grid size-7 flex-none place-items-center rounded-full text-secondary opacity-0 transition-opacity duration-150 hover:bg-quaternary hover:text-primary group-hover/song:opacity-100 focus-visible:opacity-100 data-open:opacity-100 max-sm:opacity-100"
      />
    </div>
  );
}

/**
 * Separate Cinematic Music Composer Showcase for the Home screen.
 *
 * Recreates the exact dark OTT transparent-cutout spotlight stage with 8 legendary
 * and contemporary Indian music composers. One active composer shines in full color
 * under a golden/composer-themed spotlight while the other 7 remain in dark grayscale.
 * Selecting a composer reveals their verified original compositions (distinct from
 * background scores) without altering the user's selected music language.
 */
export function CinematicComposersShowcase({ onOpenExplorer, defaultOpen = false }: CinematicComposersShowcaseProps) {
  const [open, setOpen] = useState(defaultOpen);
  const [activeId, setActiveId] = useState<ComposerId>('anirudh-ravichander');
  const [creditTab, setCreditTab] = useState<'original' | 'score'>('original');
  const heroRef = useRef<HTMLElement>(null);
  const scrollerRef = useRef<HTMLDivElement>(null);

  const activeComposer = useMemo(
    () => FEATURED_COMPOSERS.find((c) => c.id === activeId) ?? FEATURED_COMPOSERS[0]!,
    [activeId],
  );

  const discovery = useComposerDiscovery(activeComposer, open);
  const playingVideoId = usePlayer((s) => s.nowPlaying?.videoId ?? null);

  // Reset credit filter tab when switching composers
  useEffect(() => {
    setCreditTab('original');
  }, [activeId]);

  // Keep active composer centered on narrow mobile/tablet panoramic carousel
  useEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller || scroller.scrollWidth <= scroller.clientWidth + 8) return;
    const targetLeft = (scroller.scrollWidth * activeComposer.stage.leftPct) / 100 - scroller.clientWidth / 2;
    scroller.scrollTo?.({ left: Math.max(0, targetLeft), behavior: 'smooth' });
  }, [activeComposer]);

  const handlePointerMove = useCallback((e: React.PointerEvent<HTMLElement>) => {
    const el = heroRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const nx = ((e.clientX - rect.left) / Math.max(1, rect.width) - 0.5) * 2;
    const ny = ((e.clientY - rect.top) / Math.max(1, rect.height) - 0.5) * 2;
    el.style.setProperty('--ott-px', `${(nx * 10).toFixed(2)}px`);
    el.style.setProperty('--ott-py', `${(ny * 4).toFixed(2)}px`);
  }, []);

  const handlePointerLeave = useCallback(() => {
    const el = heroRef.current;
    if (!el) return;
    el.style.setProperty('--ott-px', '0px');
    el.style.setProperty('--ott-py', '0px');
  }, []);

  const originalSongs = discovery.data?.originalCompositions ?? [];
  const scoreTracks = discovery.data?.backgroundScores ?? [];
  const visibleEntries = (creditTab === 'score' && scoreTracks.length > 0 ? scoreTracks : originalSongs).slice(0, 15);
  const visibleTracks = useMemo(() => visibleEntries.map((e) => e.track), [visibleEntries]);
  // Split into 5 | 5 | 5 tabular columns (up to 3 columns of 5 rows each)
  const columns = useMemo(() => {
    const cols: { entries: ComposerTrackEntry[]; startIdx: number }[] = [];
    for (let start = 0; start < visibleEntries.length; start += 5) {
      cols.push({ entries: visibleEntries.slice(start, start + 5), startIdx: start });
    }
    return cols;
  }, [visibleEntries]);

  return (
    <div data-composer-showcase-wrapper className="w-full">
      {/* Full-width bar button below the search bar that animates open/closed the Music Composers showcase */}
      <div className="mx-(--body-gutter) mt-2 mb-3 max-sm:mx-4">
        <button
          type="button"
          data-composer-bar-toggle
          aria-expanded={open}
          onClick={() => setOpen((prev) => !prev)}
          className="composer-glass-bar group/bar relative flex w-full cursor-pointer items-center justify-between gap-4 overflow-hidden rounded-[14px] px-5 py-3.5 text-left transition-[transform,border-color,box-shadow,background] duration-200 ease-out active:scale-[0.994] max-sm:px-3.5 max-sm:py-3"
        >
          {/* Subtle glass sheen on hover */}
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 opacity-60 transition-opacity duration-300 group-hover/bar:opacity-100"
            style={{
              background: 'radial-gradient(ellipse 65% 120% at 50% 0%, var(--composer-bar-sheen) 0%, transparent 70%)',
            }}
          />

          <span className="relative z-1 flex min-w-0 items-center gap-3">
            <span
              className="grid size-9 flex-none place-items-center rounded-[10px]"
              style={{
                background: 'var(--composer-bar-badge)',
                boxShadow: 'inset 0 0 0 1px var(--composer-bar-badge-ring)',
              }}
            >
              <Music2 size={18} aria-hidden="true" />
            </span>
            <span className="flex min-w-0 flex-col">
              <span className="type-[700_15px/20px] tracking-[-0.01em]">Music Composers</span>
              <span className="truncate type-[500_12px/16px]" style={{ color: 'var(--composer-bar-sub)' }}>
                Anirudh · A. R. Rahman · Sai Abhyankkar · Ilaiyaraaja · Harris · Keeravani · Thaman · G. V. Prakash
              </span>
            </span>
          </span>

          <span
            className="relative z-1 flex flex-none items-center gap-2 transition-colors"
            style={{ color: 'var(--composer-bar-action)' }}
          >
            <span className="type-[600_12px/16px] tracking-[0.06em] uppercase max-sm:hidden">
              {open ? 'Hide' : 'Open'}
            </span>
            <ChevronDown
              size={18}
              className={`transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${open ? 'rotate-180' : 'rotate-0'}`}
              aria-hidden="true"
            />
          </span>
        </button>
      </div>

      {/* Animated collapsible container for the Music Composers showcase + 5|5|5 songs table */}
      <div
        data-composer-collapsible
        data-open={open ? 'true' : 'false'}
        className={`grid transition-[grid-template-rows,opacity] duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none ${
          open ? 'grid-rows-[1fr] opacity-100' : 'pointer-events-none grid-rows-[0fr] opacity-0'
        }`}
      >
        <div className="overflow-hidden">
          {open && (
            <div className="ott-composer-reveal">
      <section
        ref={heroRef}
        aria-label="Music Composer Cinematic Showcase"
        data-cinematic-composers-showcase
        data-active-composer={activeComposer.id}
        onPointerMove={handlePointerMove}
        onPointerLeave={handlePointerLeave}
        className="relative w-full overflow-hidden bg-[#050508] text-white"
        style={
          {
            '--ott-px': '0px',
            '--ott-py': '0px',
          } as CSSProperties
        }
      >
        {/* Deep black OTT atmospheric background */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_92%_74%_at_50%_38%,#14141f_0%,#07070c_56%,#040407_100%)]"
        />

        {/* Dramatic gliding spotlight behind the active composer */}
        <div
          aria-hidden="true"
          className="ott-spotlight-glow pointer-events-none absolute h-[min(540px,135%)] w-[min(660px,74%)] -translate-x-1/2 -translate-y-1/2 rounded-full"
          style={{
            left: `${activeComposer.stage.spotX}%`,
            top: `${activeComposer.stage.spotY}%`,
            opacity: 0.68,
            background: `radial-gradient(ellipse at center, rgb(${activeComposer.glowRgb} / 0.46) 0%, rgb(${activeComposer.secondaryGlowRgb} / 0.18) 46%, transparent 74%)`,
          }}
        />

        {/* Subtle overhead cinema spotlight beam */}
        <div
          aria-hidden="true"
          className="ott-spotlight-glow pointer-events-none absolute top-0 h-[85%] w-[min(360px,42%)] -translate-x-1/2"
          style={{
            left: `${activeComposer.stage.spotX}%`,
            opacity: 0.34,
            background: `linear-gradient(180deg, rgb(${activeComposer.glowRgb} / 0.36) 0%, rgb(${activeComposer.glowRgb} / 0.08) 55%, transparent 100%)`,
            clipPath: 'polygon(30% 0%, 70% 0%, 100% 100%, 0% 100%)',
          }}
        />

        {/* TOP: Heading + active composer category label + Explore Languages button */}
        <div className="relative z-40 mx-(--body-gutter) flex flex-wrap items-center justify-between gap-3 pt-6 pb-1 max-sm:mx-4 max-sm:pt-4">
          <div className="flex min-w-0 flex-wrap items-baseline gap-3">
            <h2 className="type-header-emphasized text-white">Music Composers</h2>
            <span
              key={activeComposer.id}
              data-active-composer-label
              className="truncate type-[600_12px/16px] tracking-[0.14em] uppercase text-white/60 transition-opacity duration-300"
            >
              {activeComposer.name} · {activeComposer.languages.join(' · ')}
            </span>
          </div>

          {onOpenExplorer && (
            <button
              type="button"
              onClick={onOpenExplorer}
              className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-[8px] px-2 type-[600_13px/16px] text-white/65 transition-[background-color,color,transform] duration-150 ease-in hover:bg-white/8 hover:text-white active:scale-95"
            >
              <Expand size={14} />
              <span>Explore Languages</span>
            </button>
          )}
        </div>

        {/* CENTER: Continuous horizontal 8-composer transparent cutout stage */}
        <div
          ref={scrollerRef}
          className="relative z-10 w-full overflow-x-auto overflow-y-hidden [scrollbar-width:none] [&::-webkit-scrollbar]:hidden md:overflow-hidden"
        >
          <div
            data-hero-composers-stage
            className="relative mx-auto h-[clamp(245px,29vw,390px)] w-full min-w-[740px] max-w-[1440px] px-4 md:min-w-0"
          >
            {STAGE_ORDERED_COMPOSERS.map((entry) => {
              const illuminated = entry.id === activeComposer.id;
              return (
                <ComposerCutout
                  key={entry.id}
                  entry={entry}
                  visualState={illuminated ? 'illuminated' : 'dimmed'}
                  eager={illuminated || entry.stage.zIndex >= 24}
                  onSelect={() => setActiveId(entry.id)}
                />
              );
            })}

            {/* Deep black floor gradient anchoring composer silhouettes */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-0 bottom-0 z-30 h-[34%] bg-[linear-gradient(180deg,transparent_0%,rgb(5_5_8/0.58)_52%,rgb(5_5_8/0.95)_100%)]"
            />
          </div>
        </div>

        {/* BOTTOM: Composer names horizontal selection navigation */}
        <div className="relative z-40 mx-(--body-gutter) pt-1 pb-6 max-sm:mx-4 max-sm:pb-5">
          <nav
            aria-label="Select Music Composer"
            data-composer-nav
            className="flex min-w-0 items-center gap-1 overflow-x-auto py-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
          >
            <Music2 size={14} className="mr-1.5 flex-none text-white/45" aria-hidden="true" />
            {NAV_ORDERED_COMPOSERS.map((composer) => {
              const active = composer.id === activeComposer.id;
              return (
                <button
                  key={composer.id}
                  type="button"
                  data-composer-pill={composer.id}
                  data-active={active ? 'true' : 'false'}
                  aria-pressed={active}
                  onClick={() => setActiveId(composer.id)}
                  className="ott-composer-pill ott-composer-pill--dark relative flex-none cursor-pointer whitespace-nowrap rounded-[8px] px-2.5 py-1.5 type-[600_13px/16px]"
                >
                  {composer.shortName}
                </button>
              );
            })}
          </nav>
        </div>

        {/* Smooth bottom melt into Home's page background */}
        <div
          aria-hidden="true"
          className="pointer-events-none relative z-30 -mt-3 h-7 w-full bg-[linear-gradient(180deg,#050508_0%,var(--pageBG)_100%)]"
        />
      </section>

      {/* Verified Composer Music Discovery Shelf */}
      <section
        aria-label={`Composed by ${activeComposer.name}`}
        data-composer-discovery-section={activeComposer.id}
        className="mt-5 mb-2"
      >
        <div className="mx-(--body-gutter) mb-3 flex flex-wrap items-center justify-between gap-2 max-sm:mx-4">
          <div className="flex min-w-0 flex-wrap items-baseline gap-2.5">
            <h3 className="type-title-3-emphasized text-primary">Composed by {activeComposer.name}</h3>
            <span className="type-[500_12px/16px] text-secondary" data-composer-languages>
              {activeComposer.languages.join(' · ')}
            </span>
          </div>

          {scoreTracks.length > 0 && (
            <div className="flex items-center gap-4" role="tablist" aria-label="Composer credit type">
              <button
                type="button"
                role="tab"
                aria-selected={creditTab === 'original'}
                onClick={() => setCreditTab('original')}
                className={`cursor-pointer border-b-2 pb-1 type-[600_12.5px/16px] transition-colors ${
                  creditTab === 'original'
                    ? 'border-key text-key'
                    : 'border-transparent text-secondary hover:text-primary'
                }`}
              >
                Original Compositions ({originalSongs.length})
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={creditTab === 'score'}
                onClick={() => setCreditTab('score')}
                className={`cursor-pointer border-b-2 pb-1 type-[600_12.5px/16px] transition-colors ${
                  creditTab === 'score'
                    ? 'border-key text-key'
                    : 'border-transparent text-secondary hover:text-primary'
                }`}
              >
                Background Scores ({scoreTracks.length})
              </button>
            </div>
          )}
        </div>

        {discovery.isLoading ? (
          <div className="mx-(--body-gutter) grid grid-cols-1 gap-x-6 gap-y-2 md:grid-cols-2 lg:grid-cols-3 max-sm:mx-4" aria-busy="true">
            {Array.from({ length: 15 }).map((_, i) => (
              <div key={i} className="flex items-center gap-3 py-2">
                <div className="size-12 flex-none animate-pulse rounded-[8px] bg-quinary" />
                <div className="flex flex-1 flex-col gap-1.5">
                  <div className="h-3.5 w-3/4 animate-pulse rounded bg-quinary" />
                  <div className="h-3 w-1/2 animate-pulse rounded bg-quinary" />
                </div>
              </div>
            ))}
          </div>
        ) : columns.length > 0 ? (
          <div
            data-composer-song-table
            className="mx-(--body-gutter) grid grid-cols-1 gap-x-6 md:grid-cols-2 lg:grid-cols-3 lg:gap-x-0 lg:divide-x lg:divide-divider/60 max-sm:mx-4"
          >
            {columns.map((col, colIdx) => (
              <div
                key={colIdx}
                data-composer-table-col={colIdx}
                className="flex min-w-0 flex-col lg:px-4 lg:first:pl-0 lg:last:pr-0"
              >
                {col.entries.map((entry, rowIdx) => {
                  const globalIdx = col.startIdx + rowIdx;
                  return (
                    <ComposerSongRow
                      key={entry.track.videoId}
                      entry={entry}
                      isActive={playingVideoId === entry.track.videoId}
                      onPlay={() =>
                        playList(visibleTracks, globalIdx, {
                          source: {
                            title: `${activeComposer.name} · ${creditTab === 'score' ? 'Background Scores' : 'Original Compositions'}`,
                            type: 'home',
                          },
                        })
                      }
                    />
                  );
                })}
              </div>
            ))}
          </div>
        ) : null}
      </section>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
