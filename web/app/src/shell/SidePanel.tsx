import { lazy, Suspense } from 'react';
import { DynamicAlbumBackground } from '@/components/DynamicAlbumBackground';
import { usePlayer } from '@/state/player';
import { useUi } from '@/state/ui';
import { UpNext } from './UpNext';

// am-lyrics is large; it loads the first time the panel opens (prompt §3).
const LyricsPanel = lazy(() => import('./LyricsPanel').then((m) => ({ default: m.LyricsPanel })));

/** Up Next / Lyrics glass panel (report §7). */
export function SidePanel() {
  const panel = useUi((s) => s.sidePanel);
  // Hidden under the full-screen player, which has its own lyrics: one am-lyrics at a time.
  const fullScreen = useUi((s) => s.fullScreen);
  const artworkUrl = usePlayer((s) => s.nowPlaying?.artworkUrl ?? null);
  if (!panel || fullScreen) return null;

  return (
    <aside
      className="absolute inset-y-0 right-0 z-(--z-web-chrome) isolate flex w-(--side-panel-width) animate-slide-in flex-col overflow-hidden glass-material shadow-glass max-sm:w-full"
      aria-label={panel === 'up-next' ? 'Up Next' : 'Lyrics'}
    >
      {artworkUrl && <DynamicAlbumBackground artworkUrl={artworkUrl} variant="panel" />}
      {panel === 'up-next' ? (
        <UpNext />
      ) : (
        <Suspense fallback={null}>
          <LyricsPanel />
        </Suspense>
      )}
    </aside>
  );
}
