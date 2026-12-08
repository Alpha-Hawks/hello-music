import { ChevronRight } from 'lucide-react';
import { PrefetchLink } from '@/components/PrefetchLink';
import { PlayIcon } from '@/components/icons/Transport';
import { shelfHeader, shelfSection } from '@/components/shelf';
import type { Track } from '@/data/music/types';
import type { QueueSource } from '@/playback/queue/timeline';
import { usePlayer } from '@/state/player';
import { Artwork } from './Artwork';
import { ExplicitBadge } from './ExplicitBadge';
import { artistHref } from './links';
import { playList } from './play';
import { ShelfScroller } from './ShelfView';
import { TrackMenu } from './TrackMenu';

function SongCard({
  track,
  onPlay,
  isActive,
}: {
  track: Track;
  onPlay: () => void;
  isActive: boolean;
}) {
  return (
    <div
      className="group/song flex min-w-0 flex-col"
      data-song-card={track.videoId}
      data-playing={isActive || undefined}
    >
      <div className="group/art relative overflow-hidden rounded-artwork-md">
        <Artwork src={track.thumbnail} displayWidth={220} aspect={1} radius="var(--radius-artwork-medium)" />
        {/* Clicking the card plays the individual song immediately */}
        <button
          type="button"
          className="absolute inset-0 z-1 cursor-pointer rounded-[inherit]"
          aria-label={`Play ${track.title}`}
          onClick={onPlay}
        />
        {/* Subtle hover scrim */}
        <div className="pointer-events-none absolute inset-0 z-2 rounded-[inherit] bg-lockup-hover opacity-0 transition-opacity duration-150 ease-in group-hover/art:opacity-100 group-focus-within/art:opacity-100" />
        {/* Apple Liquid Glass play button: hidden at rest, revealed on hover/focus or while active */}
        <button
          type="button"
          className={`apple-glass-btn absolute bottom-2 left-2 z-3 grid size-[26px] cursor-pointer place-items-center rounded-full ${
            isActive
              ? 'apple-glass-btn--active opacity-100'
              : 'opacity-0 group-hover/art:opacity-100 group-focus-within/art:opacity-100'
          }`}
          aria-label={`Play ${track.title} now`}
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            onPlay();
          }}
        >
          <PlayIcon size={18} />
        </button>
        {/* Apple Liquid Glass three-dot menu at bottom-right corner */}
        <TrackMenu
          track={track}
          className="apple-glass-btn absolute right-2 bottom-2 z-3 grid size-[26px] cursor-pointer place-items-center rounded-full opacity-0 group-hover/art:opacity-100 focus-visible:opacity-100 data-open:opacity-100 max-sm:opacity-90"
        />
      </div>

      <div className="mt-2 flex min-w-0 flex-col gap-0.5">
        <div className="flex min-w-0 items-center type-body-emphasized">
          <button
            type="button"
            className={`min-w-0 truncate text-left hover:underline ${isActive ? 'text-key' : 'text-primary'}`}
            onClick={onPlay}
          >
            {track.title}
          </button>
          {track.explicit && <ExplicitBadge />}
        </div>
        <div className="truncate type-callout text-secondary">
          {track.artists.length > 0 ? (
            track.artists.map((artist, i) => {
              const href = artistHref(artist.id);
              return (
                <span key={`${artist.name}-${i}`}>
                  {i > 0 && ', '}
                  {href ? (
                    <PrefetchLink to={href} className="hover:underline">
                      {artist.name}
                    </PrefetchLink>
                  ) : (
                    artist.name
                  )}
                </span>
              );
            })
          ) : (
            <span>{track.album?.name ?? 'Single'}</span>
          )}
        </div>
      </div>
    </div>
  );
}

/**
 * Individual-song discovery section for Home (Made for You, Trending Songs,
 * Recently Played, Popular Right Now, Discover More).
 */
export function SongDiscoveryShelf({
  title,
  subtitle,
  to,
  tracks,
  source,
}: {
  title: string;
  subtitle?: string | null;
  to?: string | null;
  tracks: Track[];
  source: QueueSource;
}) {
  const playingVideoId = usePlayer((s) => s.nowPlaying?.videoId ?? null);

  if (!tracks.length) return null;

  return (
    <section className={shelfSection} aria-label={title} data-song-section={title}>
      <div className={shelfHeader}>
        <div className="flex min-w-0 items-baseline gap-2.5">
          <h2 className="type-title-2-emphasized">
            {to ? (
              <PrefetchLink to={to} className="group/title inline-flex items-center gap-0.5">
                {title}
                <ChevronRight size={18} strokeWidth={2.6} className="text-secondary group-hover/title:text-primary" />
              </PrefetchLink>
            ) : (
              title
            )}
          </h2>
          {subtitle && <span className="truncate type-callout text-secondary">{subtitle}</span>}
        </div>
      </div>

      <ShelfScroller key={`${title}-${tracks.length}`} kind="square">
        {tracks.map((track, i) => (
          <li key={`${track.videoId}-${i}`}>
            <SongCard
              track={track}
              isActive={playingVideoId === track.videoId}
              onPlay={() => playList(tracks, i, { source })}
            />
          </li>
        ))}
      </ShelfScroller>
    </section>
  );
}
