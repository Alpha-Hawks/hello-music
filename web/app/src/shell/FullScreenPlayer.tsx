import { Disc3, Info, Loader2, Maximize, Minimize, Video, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useLocation } from 'react-router';
import {
  BackwardIcon,
  ForwardIcon,
  LyricsActiveIcon,
  LyricsIcon,
  PauseIcon,
  PlayIcon,
  RepeatIcon,
  RepeatOneIcon,
  ShuffleIcon,
  UpNextIcon,
} from '@/components/icons/Transport';
import { ExplicitBadge } from '@/components/music/ExplicitBadge';
import { FavoriteButton } from '@/components/music/FavoriteButton';
import { TrackMenu } from '@/components/music/TrackMenu';
import { albumHref } from '@/components/music/links';
import { AlbumArtwork } from '@/components/music/AlbumArtwork';
import { VideoSurface } from '@/components/music/VideoSurface';
import { artworkAtPixels } from '@/lib/artwork';
import { usePlayer } from '@/state/player';
import { useUi } from '@/state/ui';
import {
  retryVideoDiscovery,
  toggleVideoMode,
  useCanShowVideo,
  useHasVideo,
  useVideoError,
  useVideoLoading,
  useVideoMode,
  useVideoStatus,
} from '@/state/video';
import { AnuvJainArzWaveBackground } from '@/components/AnuvJainArzWaveBackground';
import { isExclusiveAnuvJainArzKiyaHai } from '@/components/anuvJainExclusive';
import { DynamicAlbumBackground } from '@/components/DynamicAlbumBackground';
import { Credits, PageLink, pageLink } from './Lcd';
import { LyricsPanel } from './LyricsPanel';
import { SongInfoPanel } from './SongInfoPanel';
import { albumPageFor } from './nowPlayingLinks';
import { UpNext } from './UpNext';
import { MixWindowHighlight, NerdStats } from './NerdStats';
import { useScrubber } from './useScrubber';
import { VideoQuality } from './VideoQuality';
import { InlineVolumeBar } from './VolumeControl';

function useBrowserFullScreen(): boolean {
  return useSyncExternalStore(
    (onChange) => {
      document.addEventListener('fullscreenchange', onChange);
      return () => document.removeEventListener('fullscreenchange', onChange);
    },
    () => document.fullscreenElement !== null,
  );
}

/** The seek line under the track's names: thicker on hover, with the times beneath its ends. */
function Scrubber({ glass = false }: { glass?: boolean }) {
  const { bar, elapsed, remaining, mixLabel, dragging, handlers } = useScrubber();
  return (
    <div className="group/scrub mt-[clamp(8px,1.4vh,16px)]" data-dragging={dragging || undefined}>
      {/* A taller hit area than the line it carries, with Apple's white playhead knob on the line. */}
      <div className="group/hit relative flex h-5 cursor-pointer touch-none items-center [--progress:0]" {...handlers}>
        <div
          className={`relative h-[6px] flex-1 overflow-hidden rounded-[999px] transition-[height] duration-120 ease-in group-hover/hit:h-[8px] group-data-dragging/scrub:h-[8px] ${
            glass ? 'liquid-glass-bar-track' : 'bg-quaternary'
          }`}
          aria-hidden="true"
        >
          <MixWindowHighlight />
          <div
            ref={bar}
            className={`relative size-full origin-left scale-x-(--progress) rounded-[999px] [--progress:0] ${
              glass ? 'liquid-glass-bar-fill' : 'bg-primary'
            }`}
          />
        </div>
        <span
          className={`pointer-events-none absolute top-1/2 left-[calc(var(--progress)*100%)] size-4 -translate-x-1/2 -translate-y-1/2 rounded-full transition-[scale] duration-120 group-hover/hit:scale-115 group-data-dragging/scrub:scale-115 ${
            glass ? 'liquid-glass-knob' : 'bg-[#fff] shadow-[0_1px_4px_rgb(0_0_0/0.4)]'
          }`}
          aria-hidden="true"
        />
      </div>
      <div
        className={`relative mt-1 flex justify-between type-[600_12px/15px] tabular-nums ${
          glass ? 'liquid-glass-text-sub' : 'text-tertiary'
        }`}
      >
        <span ref={elapsed} />
        <span ref={mixLabel} className="pointer-events-none absolute inset-x-0 text-center text-secondary opacity-0" aria-hidden="true">
          Mixing
        </span>
        <span ref={remaining} />
      </div>
    </div>
  );
}

const transportButton =
  'grid place-items-center rounded-full transition-[background-color,scale,color] duration-100 ease-in enabled:hover:bg-quinary enabled:active:scale-90 disabled:opacity-40';
// Shuffle and repeat, when on: full white on the mesh, where red would clash.
const toggle = `${transportButton} size-9 text-tertiary aria-pressed:text-primary`;
const skip = `${transportButton} size-14 text-primary`;
const glassIcon = 'liquid-glass-glyph';

/** Shuffle, previous, play/pause, next, repeat. No volume: the pill keeps that. */
function Transport({ glass = false }: { glass?: boolean }) {
  const hasTrack = usePlayer((s) => s.nowPlaying !== null);
  const playing = usePlayer((s) => s.status === 'playing' || s.status === 'buffering');
  const hasNext = usePlayer((s) => s.index + 1 < s.queue.length || s.repeat !== 'off' || (s.autoplay && s.index >= 0));
  const shuffle = usePlayer((s) => s.shuffle);
  const repeat = usePlayer((s) => s.repeat);
  const { togglePlay, next, previous, toggleShuffle, cycleRepeat } = usePlayer.getState();

  return (
    <div className="mx-auto mt-[clamp(4px,0.9vh,10px)] mb-0 flex h-14 w-[min(100%,360px)] items-center justify-between">
      <button
        className={`${toggle}${glass ? ` ${glassIcon}` : ''}`}
        aria-label="Shuffle"
        aria-pressed={shuffle}
        onClick={toggleShuffle}
      >
        <ShuffleIcon size={30} />
      </button>
      <button
        className={`${skip}${glass ? ` ${glassIcon}` : ''}`}
        disabled={!hasTrack}
        aria-label="Previous"
        onClick={previous}
      >
        <BackwardIcon size={46} />
      </button>
      <button
        className={`${transportButton} size-16 ${glass ? glassIcon : 'text-primary'}`}
        disabled={!hasTrack}
        aria-label={playing ? 'Pause' : 'Play'}
        onClick={togglePlay}
      >
        {playing ? <PauseIcon size={56} /> : <PlayIcon size={56} />}
      </button>
      <button
        className={`${skip}${glass ? ` ${glassIcon}` : ''}`}
        disabled={!hasTrack || !hasNext}
        aria-label="Next"
        onClick={next}
      >
        <ForwardIcon size={46} />
      </button>
      <button
        className={`${toggle}${glass ? ` ${glassIcon}` : ''}`}
        aria-label={repeat === 'one' ? 'Repeat one' : repeat === 'all' ? 'Repeat all' : 'Repeat'}
        aria-pressed={repeat !== 'off'}
        onClick={cycleRepeat}
      >
        {repeat === 'one' ? <RepeatOneIcon size={30} /> : <RepeatIcon size={30} />}
      </button>
    </div>
  );
}

// Close, browser full screen, the column toggles and the speaker, in the corners.
const chromeButton =
  'grid size-8 place-items-center rounded-full text-secondary transition-[background-color,color] duration-100 ease-in hover:bg-quinary hover:text-primary';
const chrome = `absolute z-1 ${chromeButton}`;
const actionButton =
  'inline-flex h-8 items-center gap-1.5 rounded-[8px] px-2 type-[600_12px/15px] text-secondary transition-[background-color,color,transform] duration-150 ease-in hover:bg-quinary hover:text-primary active:scale-95 max-sm:px-1.5 max-sm:type-[600_11px/14px]';
const artworkLayer = 'absolute inset-0 size-full rounded-[inherit] object-cover opacity-0 transition-opacity duration-300 ease-in';

/** How long the pointer can rest before a playing music video hides its controls. */
const IDLE_MS = 3000;

/**
 * The full-screen player (report §7): the artwork on the left with the
 * track's names, the seek line and the transport under it; the lyrics, the
 * same am-lyrics panel as the side panel's, on the right; all over a mesh
 * gradient of the artwork's colours. With the lyrics closed, the artwork
 * column sits in the middle on its own, as Apple's does.
 *
 * A music video plays as Apple's do: on its own, it fills the window with
 * the names and transport over its foot, fading out while the pointer rests;
 * beside the lyrics or Up Next, it takes the artwork's place at 16:9.
 */
export function FullScreenPlayer() {
  const nowPlaying = usePlayer((s) => s.nowPlaying);
  // The queue's row for what's playing: it carries the album and each artist's channel.
  const track = usePlayer((s) => {
    const entry = s.queue[s.index]?.track;
    return entry && entry.videoId === s.nowPlaying?.videoId ? entry : null;
  });
  const { pathname } = useLocation();
  const openedAt = useRef(pathname);
  const playing = usePlayer((s) => s.status === 'playing' || s.status === 'buffering');
  const setFullScreen = useUi((s) => s.setFullScreen);
  const canShowVideo = useCanShowVideo(nowPlaying?.videoId);
  const videoMode = useVideoMode();
  const videoRequested = canShowVideo && videoMode === 'video';
  const video = useHasVideo(nowPlaying?.videoId);
  const videoLoading = useVideoLoading(nowPlaying?.videoId);
  const videoError = useVideoError(nowPlaying?.videoId);
  const videoStatus = useVideoStatus(nowPlaying?.videoId);
  // The right-hand column: Lyrics, Song Information, Up Next, or nothing.
  // Opens on the cover alone, as Apple Music's full-screen player does; panels are a tap away.
  const [panel, setPanel] = useState<'lyrics' | 'info' | 'queue' | null>(null);
  const [idle, setIdle] = useState(false);
  const idleTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastWakeAt = useRef(0);
  const browserFullScreen = useBrowserFullScreen();
  const close = useRef<HTMLButtonElement>(null);
  // Whether this player put the page in the browser's full screen, so closing it leaves it again.
  const enteredBrowserFullScreen = useRef(false);

  // The column follows the toggle alone: whether this track has lyrics, and
  // from which provider, is the panel's own business to say.
  const showLyrics = panel === 'lyrics';
  const showInfo = panel === 'info';
  const showQueue = panel === 'queue';
  const togglePanel = (p: 'lyrics' | 'info' | 'queue') => {
    setPanel((on) => (on === p ? null : p));
  };

  const wake = useCallback(() => {
    const now = performance.now();
    setIdle((prev) => (prev ? false : prev));
    // Throttle timer churn on high-frequency pointer moves over 4K / 120 FPS video.
    if (now - lastWakeAt.current < 250 && idleTimer.current !== null) return;
    lastWakeAt.current = now;
    if (idleTimer.current) clearTimeout(idleTimer.current);
    idleTimer.current = setTimeout(() => setIdle(true), IDLE_MS);
  }, []);
  useEffect(() => {
    wake();
    return () => {
      if (idleTimer.current) clearTimeout(idleTimer.current);
    };
  }, [wake]);

  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    close.current?.focus({ preventScroll: true });
    return () => {
      if (enteredBrowserFullScreen.current && document.fullscreenElement) void document.exitFullscreen();
      opener?.focus({ preventScroll: true });
    };
  }, []);

  // A title, artist or album link went somewhere: get out of the way so the page shows.
  useEffect(() => {
    if (pathname !== openedAt.current) setFullScreen(false);
  }, [pathname, setFullScreen]);

  // Nothing left to show once the queue ends.
  useEffect(() => {
    if (!nowPlaying) setFullScreen(false);
  }, [nowPlaying, setFullScreen]);

  const toggleBrowserFullScreen = () => {
    if (document.fullscreenElement) {
      void document.exitFullscreen();
    } else {
      // The whole page, not this overlay: menus and dialogs portal to <body> and must stay visible.
      void document.documentElement.requestFullscreen().then(
        () => (enteredBrowserFullScreen.current = true),
        () => undefined,
      );
    }
  };

  if (!nowPlaying) return null;
  const { videoId, title, artist } = nowPlaying;
  const album = track?.album ?? null;
  const isExclusiveArz = isExclusiveAnuvJainArzKiyaHai({
    videoId,
    title,
    artist,
    album: album?.name ?? null,
  });
  // With a right-hand column; on narrow windows that column fills the screen and the controls sit under it, without the artwork.
  const column = showLyrics || showInfo || showQueue;
  // A music video on its own fills the window.
  const theater = video && !column;
  // ...and hides the controls and the pointer while it plays undisturbed.
  const hidden = theater && playing && idle ? ' pointer-events-none opacity-0' : '';
  const corner = `${chrome} transition-[background-color,color,opacity] duration-300${hidden}`;

  return (
    <div
      // Over everything but menus and dialogs, which portal above it. The on-dark colours come from tokens.css (data-full-screen).
      // --art, the artwork's side: the centrepiece, 550–650px on a desktop (600px at 1440×900), a little
      // smaller beside the lyrics, and never taller than the screen leaves room for under it.
      className={`fixed inset-0 z-[calc(var(--z-contextual-menus)-2)] isolate animate-enter overflow-hidden text-primary motion-reduce:[animation-name:fade-in] max-md:[--art:min(88vw,calc(100dvh-300px),540px)] ${
        // Fill the available height up to the compact controls + bottom volume bar underneath without clipping.
        column ? '[--art:min(40vw,calc(100dvh-252px),620px)]' : '[--art:min(56vw,calc(100dvh-238px),800px)]'
      }`}
      role="dialog"
      aria-modal="true"
      aria-label="Now Playing"
      data-full-screen
      data-paused={!playing || undefined}
      onPointerMove={wake}
      onPointerDown={wake}
      onKeyDown={wake}
      style={theater && playing && idle ? { cursor: 'none' } : undefined}
    >
      {/* Exclusive floating-titles wave backdrop ONLY for "Arz Kiya Hai – Anuv Jain (Coke Studio Bharat)" when Lyrics are not open; all other songs (and Lyrics view) keep DynamicAlbumBackground. */}
      {isExclusiveArz && !showLyrics ? (
        <AnuvJainArzWaveBackground
          paused={theater}
          className={theater ? 'invisible' : undefined}
        />
      ) : (
        <DynamicAlbumBackground
          artworkUrl={nowPlaying.artworkUrl}
          variant="fullscreen"
          paused={theater}
          className={theater ? 'invisible' : undefined}
        />
      )}
      {videoRequested && !column && (
        <div
          className={`absolute inset-0 transition-opacity duration-400 ease-out ${
            video ? 'bg-black opacity-100' : 'pointer-events-none opacity-0'
          }`}
        >
          <VideoSurface fit="contain" className="size-full" />
        </div>
      )}

      <button ref={close} className={`${corner} top-4 left-5`} aria-label="Close" onClick={() => setFullScreen(false)}>
        <X size={20} />
      </button>
      {/* The music video's quality, just inside the full-screen button. */}
      {video && (
        <VideoQuality className={`absolute top-[18px] z-1${hidden}${document.fullscreenEnabled ? ' right-15' : ' right-5'}`} />
      )}
      {document.fullscreenEnabled && (
        <button
          className={`${corner} top-4 right-5`}
          aria-label={browserFullScreen ? 'Exit full screen' : 'Enter full screen'}
          onClick={toggleBrowserFullScreen}
        >
          {browserFullScreen ? <Minimize size={18} /> : <Maximize size={18} />}
        </button>
      )}

      {/* Apple's grid areas "controls lyrics": the artwork column, then the lyrics. */}
      <div
        className={
          theater
            ? `absolute inset-x-0 bottom-0 flex justify-center bg-[linear-gradient(to_top,rgb(0_0_0/0.55),rgb(0_0_0/0.2)_55%,transparent)] px-6 pt-28 pb-16 transition-opacity duration-300 max-sm:px-4 max-sm:pb-14${hidden}`
            : `grid h-full items-center justify-center gap-x-[clamp(40px,6vw,120px)] px-[clamp(24px,6vw,120px)] ${column ? 'py-10' : 'py-3'} max-md:px-6 max-md:pb-18 ${
                column
                  ? 'grid-cols-[var(--art)_minmax(0,34vw)] max-md:grid-cols-[minmax(0,1fr)] max-md:grid-rows-[minmax(0,1fr)_auto] max-md:items-stretch max-md:gap-y-4'
                  : 'grid-cols-[var(--art)]'
              }`
        }
        data-lyrics={column || undefined}
      >
        <section
          className={
            theater
              ? 'flex w-[min(720px,100%)] min-w-0 flex-col'
              : `flex w-(--art) min-w-0 flex-col${column ? ' max-md:order-2 max-md:w-full' : ''}`
          }
          aria-label="Player"
        >
          {/* Album artwork stays constant in place and lifts into a floating elevation while playing (settling gently when paused). */}
          <div
            className={`relative w-(--art) rounded-[12px] transition-[transform] duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none${
              video ? ' aspect-video overflow-hidden bg-black' : playing ? ' aspect-square scale-100' : ' aspect-square scale-[0.94]'
            }${column && !videoRequested ? ' max-md:hidden' : ''}${column && videoRequested ? ' max-md:w-full max-md:max-h-[28dvh]' : ''}${theater ? ' hidden' : ''}`}
            data-floating={(!video && playing) || undefined}
          >
            {nowPlaying.artworkUrl && (
              <img
                key={`glow-${nowPlaying.artworkUrl}`}
                // The radiosity glow underneath gives the constant artwork a lifted, floating depth.
                className={`${artworkLayer} -z-1 transition-[opacity,transform] duration-500 ease-out saturate-200 ${
                  playing
                    ? 'translate-y-5 scale-95 blur-[36px] data-loaded:opacity-55'
                    : 'translate-y-2 scale-90 blur-[24px] data-loaded:opacity-30'
                }`}
                src={artworkAtPixels(nowPlaying.artworkUrl, 60)}
                alt=""
                referrerPolicy="no-referrer"
                decoding="async"
                onLoad={(e) => e.currentTarget.setAttribute('data-loaded', '')}
              />
            )}
            {/* Single source of truth: exact same track artwork as the normal and mini players, at full original resolution. */}
            <AlbumArtwork
              videoId={videoId}
              artworkUrl={nowPlaying.artworkUrl}
              className={`absolute inset-0 rounded-[inherit] transition-shadow duration-500 ease-out ${
                playing
                  ? 'shadow-[0_14px_34px_-6px_rgb(0_0_0/0.55),0_40px_90px_-14px_rgb(0_0_0/0.78)]'
                  : 'shadow-[0_4px_14px_-2px_rgb(0_0_0/0.35),0_14px_32px_-10px_rgb(0_0_0/0.48)]'
              }`}
            />
            {videoRequested && column && (
              <VideoSurface
                className={`absolute inset-0 transition-opacity duration-400 ease-out ${video ? 'opacity-100' : 'opacity-0'}`}
              />
            )}
          </div>

          <div className={`relative z-1 flex items-center gap-2.5${theater ? '' : ' mt-[clamp(10px,1.6vh,18px)]'}${column ? ' max-md:mt-0' : ''}`}>
            {/* As the mini player's: the title opens the album, each credited name its artist. */}
            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
              <div className="flex min-w-0 items-center gap-1.5">
                <PageLink
                  className={`min-w-0 max-w-full self-start truncate type-[700_17px/22px] tracking-[-0.01em] ${
                    video ? 'liquid-glass-text' : 'text-primary'
                  } ${pageLink}`}
                  href={albumHref(album?.id ?? null)}
                  resolve={() => albumPageFor(videoId, album, [title, artist].filter(Boolean).join(' '))}
                >
                  {title}
                </PageLink>
                {track?.explicit && <ExplicitBadge size={13} />}
              </div>
              <span className={`truncate type-[500_14px/19px] ${video ? 'liquid-glass-text-sub' : 'text-secondary'}`}>
                {artist && <Credits videoId={videoId} line={artist} artists={track?.artists ?? []} className={pageLink} />}
                {artist && album?.name && ' — '}
                {album?.name && (
                  <PageLink
                    className={pageLink}
                    href={albumHref(album.id ?? null)}
                    resolve={() => albumPageFor(videoId, album, [title, artist].filter(Boolean).join(' '))}
                  >
                    {album.name}
                  </PageLink>
                )}
              </span>
              <NerdStats />
            </div>
            <FavoriteButton
              videoId={nowPlaying.videoId}
              className={`grid size-7 flex-none place-items-center rounded-full ${
                video ? 'bg-white/12 text-white/75 [backdrop-filter:blur(12px)] hover:bg-white/20 hover:text-white' : 'bg-quinary text-primary hover:bg-quaternary'
              }`}
              size={16}
            />
            {track && (
              <TrackMenu
                track={track}
                className={`grid size-7 flex-none place-items-center rounded-full ${
                  video ? 'bg-white/12 text-white/75 [backdrop-filter:blur(12px)] hover:bg-white/20 hover:text-white' : 'bg-quinary text-primary hover:bg-quaternary'
                }`}
                placement="above-end"
              />
            )}
          </div>

          <Scrubber glass={video} />
          <Transport glass={video} />
          <InlineVolumeBar glass={video} className="mt-[clamp(6px,1vh,12px)]" />
        </section>

        {showLyrics && (
          <section className="flex min-h-0 animate-fade-in self-stretch" aria-label="Lyrics">
            <LyricsPanel variant="full" />
          </section>
        )}
        {showInfo && (
          <section className="flex min-h-0 animate-fade-in self-stretch" aria-label="Song Information">
            <SongInfoPanel />
          </section>
        )}
        {showQueue && (
          // Up Next in the right-hand column: the side panel's list, laid out as a column.
          <section
            className="flex min-h-0 animate-fade-in flex-col self-stretch [mask-image:linear-gradient(180deg,#000_calc(100%-80px),transparent)]"
            aria-label="Up Next"
          >
            <UpNext />
          </section>
        )}
      </div>

      {/* [ Lyrics ] [ Convert to Video / Show Album Art ] action bar */}
      <div
        className={`absolute bottom-5 left-5 z-1 flex items-center gap-2 transition-opacity duration-300 max-sm:bottom-4 max-sm:left-3 max-sm:gap-1.5${hidden}`}
        data-player-mode-bar
      >
        <button
          className={`${actionButton} aria-pressed:text-primary`}
          aria-label="Lyrics"
          aria-pressed={showLyrics}
          onClick={() => togglePanel('lyrics')}
        >
          {showLyrics ? <LyricsActiveIcon size={16} /> : <LyricsIcon size={16} />}
          <span className="max-sm:hidden">Lyrics</span>
        </button>
        <button
          className={`${actionButton} aria-pressed:text-primary`}
          aria-label="Song Information"
          aria-pressed={showInfo}
          data-song-info-toggle
          onClick={() => togglePanel('info')}
        >
          <Info size={16} />
          <span className="max-sm:hidden">Song Info</span>
        </button>
        {canShowVideo && (
          <button
            className={`${actionButton} aria-pressed:text-primary`}
            aria-label={videoRequested ? 'Show Album Art' : 'Convert to Video'}
            aria-pressed={videoRequested}
            data-video-toggle
            onClick={toggleVideoMode}
          >
            {videoLoading ? (
              <Loader2 size={16} className="animate-spin" />
            ) : videoRequested ? (
              <Disc3 size={16} />
            ) : (
              <Video size={16} />
            )}
            <span>{videoLoading ? 'Loading Video…' : videoRequested ? 'Show Album Art' : 'Convert to Video'}</span>
          </button>
        )}
        {!videoRequested && videoError && videoStatus !== 'unavailable' && (
          <div
            className="inline-flex items-center gap-2 rounded-pill bg-black/45 px-2.5 py-1 type-[500_12px/16px] text-secondary [backdrop-filter:blur(12px)]"
            role="status"
          >
            <span>{videoError}</span>
            <button
              type="button"
              className="cursor-pointer rounded-pill bg-white/10 px-2 py-0.5 type-[600_11px/14px] text-primary transition-colors hover:bg-white/20"
              data-video-retry
              onClick={retryVideoDiscovery}
            >
              Retry
            </button>
          </div>
        )}
      </div>
      {/* Up Next toggle in the bottom-right corner; volume sits directly below transport. */}
      <div className={`absolute right-5 bottom-5 z-1 flex items-center transition-opacity duration-300${hidden}`}>
        <button
          className={`${chromeButton} aria-pressed:text-primary`}
          aria-label="Up Next"
          aria-pressed={showQueue}
          onClick={() => togglePanel('queue')}
        >
          <UpNextIcon size={18} />
        </button>
      </div>
    </div>
  );
}
