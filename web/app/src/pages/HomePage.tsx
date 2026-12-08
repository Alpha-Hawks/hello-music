import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { PageHeader } from '@/components/PageHeader';
import { CinematicActorsHero } from '@/components/music/CinematicActorsHero';
import { CinematicComposersShowcase } from '@/components/music/CinematicComposersShowcase';
import { LanguageMoodAlbums } from '@/components/music/LanguageMoodAlbums';
import { SearchField } from '@/components/music/SearchField';
import { SongDiscoveryShelf } from '@/components/music/SongDiscoveryShelf';
import { UnifiedCinematicLanguageSelector } from '@/components/music/UnifiedCinematicLanguageSelector';
import { LoadError, LoadMoreError, NeedsExtension } from '@/components/music/States';
import {
  extractIndividualSongsFromShelves,
  mergeRecentlyPlayed,
  partitionMixedHomeSongs,
  totalSongsInSections,
} from '@/data/music/languageDiscovery';
import { useHome, useLanguageDiscovery, useLibrary, useYouTubeReady } from '@/data/music/queries';
import type { Track } from '@/data/music/types';
import { ShelfSkeleton } from '@/skeletons/ShelfSkeleton';
import { formatSelectedLanguages, useLanguage } from '@/state/language';
import { useRecentTracks } from '@/state/recentTracks';

const RECENT_TITLE = 'Recently Played';
const RECENT_LIMIT = 20;
const MIN_HOME_SONGS_BEFORE_SUPPLEMENT = 16;

function useRecentlyPlayed(): Track[] {
  const history = useLibrary('recent');
  const localRecent = useRecentTracks((s) => s.tracks);
  const ytRecent = history.data?.pages[0]?.data.tracks ?? [];
  return useMemo(() => mergeRecentlyPlayed(localRecent, ytRecent, RECENT_LIMIT), [localRecent, ytRecent]);
}

/**
 * Cinematic OTT-style song-first Home discovery screen:
 * - Deep dark cinematic hero featuring all 8 iconic film-industry actors as isolated
 *   transparent WebP cutouts with subtle animation and integrated minimal language pills.
 * - Individual playable song cards organized into Made for You, Trending Songs,
 *   Recently Played, Popular Right Now, and Discover More — never album collections.
 */
export default function HomePage() {
  const navigate = useNavigate();
  const { missing } = useYouTubeReady();
  const [exploreOpen, setExploreOpen] = useState(false);
  const selected = useLanguage((s) => s.selected);
  const resetToAll = useLanguage((s) => s.resetToAll);

  const isAllLanguages = selected.length === 0 || (selected.length === 1 && selected[0] === 'all');
  const languageLabel = formatSelectedLanguages(selected);

  const home = useHome();
  const recent = useRecentlyPlayed();

  const mixedHomeSongs = useMemo(() => {
    const shelves = home.data?.pages.flatMap((page) => page.data) ?? [];
    return extractIndividualSongsFromShelves(shelves);
  }, [home.data]);

  const needsAllSupplement = isAllLanguages && !!home.data && mixedHomeSongs.length < MIN_HOME_SONGS_BEFORE_SUPPLEMENT;
  const languageFeed = useLanguageDiscovery(selected, !isAllLanguages || needsAllSupplement);

  const sentinel = useRef<HTMLDivElement>(null);

  // In All Languages mode, continue loading additional Home pages to grow Discover More with individual songs.
  useEffect(() => {
    if (!isAllLanguages) return;
    const el = sentinel.current;
    if (!el || !home.hasNextPage || home.isFetchNextPageError) return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry?.isIntersecting && !home.isFetchingNextPage) void home.fetchNextPage();
      },
      { root: document.getElementById('scrollable-page'), rootMargin: '600px' },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [isAllLanguages, home.hasNextPage, home.isFetchingNextPage, home.isFetchNextPageError, home.fetchNextPage]);

  const sections = useMemo(() => {
    if (!isAllLanguages) {
      return languageFeed.data ?? null;
    }
    if (!home.data) return null;
    return partitionMixedHomeSongs(mixedHomeSongs, needsAllSupplement ? languageFeed.data : null);
  }, [isAllLanguages, languageFeed.data, home.data, mixedHomeSongs, needsAllSupplement]);

  if (missing) {
    return (
      <>
        <PageHeader title="Home" />
        <NeedsExtension />
      </>
    );
  }

  const isLoading = isAllLanguages
    ? !home.data || (needsAllSupplement && languageFeed.isLoading && mixedHomeSongs.length === 0)
    : languageFeed.isLoading && !languageFeed.data;

  const activeError = isAllLanguages ? (home.isError && !home.data ? home.error : null) : languageFeed.isError && !languageFeed.data ? languageFeed.error : null;

  const retryActive = () => {
    if (isAllLanguages) void home.refetch();
    else void languageFeed.refetch();
  };

  const hasSongs = totalSongsInSections(sections) > 0;

  return (
    <>
      <CinematicActorsHero onOpenExplorer={() => setExploreOpen(true)} />
      <UnifiedCinematicLanguageSelector open={exploreOpen} onClose={() => setExploreOpen(false)} />

      <div className="flex justify-center px-(--body-gutter) pt-5 pb-4 max-sm:px-4" data-home-search-bar>
        <SearchField
          initial=""
          onSearch={(q) => {
            if (q) navigate(`/search?q=${encodeURIComponent(q)}`);
          }}
        />
      </div>

      <CinematicComposersShowcase onOpenExplorer={() => setExploreOpen(true)} />

      {activeError ? (
        <LoadError error={activeError} onRetry={retryActive} />
      ) : isLoading ? (
        <>
          <ShelfSkeleton kind="square" />
          <ShelfSkeleton kind="square" />
        </>
      ) : !hasSongs && recent.length === 0 ? (
        <section
          className="mx-(--body-gutter) my-8 flex flex-col items-start gap-3 rounded-[16px] border border-divider bg-shelf p-6 max-sm:mx-4"
          data-empty-language-state
        >
          <h2 className="type-title-3-emphasized text-primary">
            {languageLabel ? `No ${languageLabel} songs found right now` : 'No songs available right now'}
          </h2>
          <p className="max-w-lg type-body text-secondary">
            {languageLabel
              ? `We couldn't find enough ${languageLabel} songs from your music library right now. Try refreshing or switching back to All Languages.`
              : 'Try refreshing your Home feed to load fresh song recommendations.'}
          </p>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className="rounded-full bg-key px-4 py-1.5 type-[600_13px/18px] text-white transition-opacity hover:opacity-90"
              onClick={retryActive}
            >
              Try Again
            </button>
            {languageLabel && (
              <button
                type="button"
                className="rounded-full bg-quinary px-4 py-1.5 type-[600_13px/18px] text-primary transition-colors hover:bg-quaternary"
                onClick={resetToAll}
              >
                Show All Languages
              </button>
            )}
          </div>
        </section>
      ) : (
        <div className="transition-opacity duration-200" data-home-discovery-feed>
          {!isAllLanguages && languageLabel && (
            <LanguageMoodAlbums selected={selected} languageLabel={languageLabel} />
          )}

          {sections && sections.madeForYou.length > 0 && (
            <SongDiscoveryShelf
              title="Made for You"
              subtitle={languageLabel}
              tracks={sections.madeForYou}
              source={{ title: `Made for You${languageLabel ? ` • ${languageLabel}` : ''}`, type: 'home' }}
            />
          )}

          {sections && sections.trending.length > 0 && (
            <SongDiscoveryShelf
              title="Trending Songs"
              subtitle={languageLabel}
              tracks={sections.trending}
              source={{ title: `Trending Songs${languageLabel ? ` • ${languageLabel}` : ''}`, type: 'home' }}
            />
          )}

          {recent.length > 0 && (
            <SongDiscoveryShelf
              title={RECENT_TITLE}
              to="/library/recent"
              tracks={recent}
              source={{ title: RECENT_TITLE, type: 'home' }}
            />
          )}

          {sections && sections.popular.length > 0 && (
            <SongDiscoveryShelf
              title="Popular Right Now"
              subtitle={languageLabel}
              tracks={sections.popular}
              source={{ title: `Popular Right Now${languageLabel ? ` • ${languageLabel}` : ''}`, type: 'home' }}
            />
          )}
        </div>
      )}

      {isAllLanguages && <div ref={sentinel} />}
      {isAllLanguages && home.isFetchingNextPage && <ShelfSkeleton kind="square" />}
      {isAllLanguages && home.isFetchNextPageError && <LoadMoreError onRetry={() => void home.fetchNextPage()} />}
    </>
  );
}
