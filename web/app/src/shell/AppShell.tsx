import { lazy, Suspense, useEffect } from 'react';
import { resumeSession } from '@/party/listenTogether';
import { startPartySync } from '@/party/partySync';
import { useDiscordPresence } from '@/playback/discordPresence';
import { startHistoryReporting } from '@/playback/historyReporting';
import { startLivePresence } from '@/playback/livePresence';
import { Outlet } from 'react-router';
import { DynamicAlbumBackground } from '@/components/DynamicAlbumBackground';
import { PrefetchLink } from '@/components/PrefetchLink';
import { config } from '@/config';
import { DesktopSetupModal } from '@/desktop/DesktopSetupModal';
import { isTauriDesktop } from '@/desktop/tauriClient';
import { startDesktopConnectionMonitor, useDesktopConnection } from '@/desktop/useDesktopConnection';
import { useExtension } from '@/extension/useExtension';
import { isMobileBrowser } from '@/lib/platform';
import { restorePlaybackAfterReload, usePlayer } from '@/state/player';
import { useUi } from '@/state/ui';
import { UpdateDialog } from '@/updates/UpdateDialog';
import { startUpdateChannel } from '@/updates/useAppUpdate';
import { useKeyboardShortcuts } from './useKeyboardShortcuts';
import { Banner, bannerButtonClass } from './Banner';
import { MobileTopBar } from './MobileTopBar';
import { PlayerBar } from './PlayerBar';
import { SidePanel } from './SidePanel';
import { Sidebar } from './Sidebar';

const mobile = isMobileBrowser();

// It carries am-lyrics; loaded the first time it opens, as the side panel's lyrics are.
const FullScreenPlayer = lazy(() => import('./FullScreenPlayer').then((m) => ({ default: m.FullScreenPlayer })));

/**
 * The app frame (report §1): glass sidebar, the scrolling page, the floating
 * player pill, the side panel, and the bottom band when there is one.
 */
export function AppShell() {
  useKeyboardShortcuts();
  useDiscordPresence();
  // Listen Together: pick a party back up after a reload, and keep the player in step with it.
  useEffect(() => {
    resumeSession();
    return startPartySync();
  }, []);
  // Plays into the account's YouTube Music history (Settings › Share Listening Activity).
  useEffect(() => startHistoryReporting(), []);
  // Counts this tab in the "listening now" figure beside the phone and PC apps.
  useEffect(() => startLivePresence(), []);
  // New releases from the admin dashboard: checked on open, pushed live, polled as a fallback.
  useEffect(() => startUpdateChannel(), []);
  // After "Update Now" reloaded the page: the same queue, track and second as before.
  useEffect(() => restorePlaybackAfterReload(), []);
  // Desktop Native Messaging & YouTube Music Connected Mode monitor + network status.
  useEffect(() => startDesktopConnectionMonitor(), []);
  const extension = useExtension();
  const online = useDesktopConnection((s) => s.online);
  const bannerDismissed = useUi((s) => s.installBannerDismissed);
  const dismissBanner = useUi((s) => s.dismissInstallBanner);
  const fullScreen = useUi((s) => s.fullScreen);
  const artworkUrl = usePlayer((s) => s.nowPlaying?.artworkUrl ?? null);
  const isPlaying = usePlayer((s) => s.status === 'playing' || s.status === 'buffering');
  const siteAmbientActive = isPlaying && !!artworkUrl && !fullScreen;

  let banner = null;
  if (!online) {
    banner = (
      <Banner
        title="You’re offline."
        detail="Your local Hello Music interface and saved preferences remain available. Connect to the internet for music streaming and YouTube Music sync."
        action={null}
      />
    );
  } else if (mobile) {
    banner = (
      <Banner
        title="Hello Music is better in the app."
        detail="Phone browsers can’t run the Hello Music extension. The Android app has everything."
        action={
          config.androidAppUrl && (
            <a className={bannerButtonClass} href={config.androidAppUrl} target="_blank" rel="noreferrer">
              Get the App
            </a>
          )
        }
      />
    );
  } else if (!isTauriDesktop() && extension.state === 'missing' && !bannerDismissed) {
    banner = (
      <Banner
        title="Play YouTube Music with the Hello Music extension."
        detail="Playback, YouTube Music sign-in, Spotify and Discord need the extension. Addons and lyrics work without it."
        action={
          <PrefetchLink className={bannerButtonClass} to="/extension">
            Get the Extension
          </PrefetchLink>
        }
        onDismiss={dismissBanner}
      />
    );
  }

  return (
    <div className="grid h-full grid-rows-[minmax(0,1fr)_auto]">
      {/* The side panel slides in from beyond the right edge; never let it scroll the page. */}
      <div className="relative isolate min-h-0 overflow-hidden">
        {/* Whole-website single-color animated artwork ambience while a song is playing. */}
        <DynamicAlbumBackground
          artworkUrl={artworkUrl}
          variant="page"
          paused={!siteAmbientActive}
          className={`transition-opacity duration-700 ease-out ${siteAmbientActive ? 'opacity-100' : 'opacity-0'}`}
        />
        <Sidebar />
        <MobileTopBar />
        {/* The page scrolls under the fixed sidebar and the floating player. */}
        <main
          id="scrollable-page"
          className="absolute inset-0 overflow-x-hidden overflow-y-auto pl-(--web-navigation-width) [scrollbar-gutter:stable] data-tint:bg-(--page-tint) data-tint:transition-[background-color] data-tint:duration-300 data-tint:ease-in max-sm:pt-(--mobile-top-bar-height) max-sm:pl-0"
        >
          {/* Clears the floating pill: its height, its offset, and some air. */}
          <div className="min-h-full pb-[calc(var(--player-pill-height)+var(--player-bottom-offset)+40px)]">
            <Outlet />
          </div>
        </main>
        <PlayerBar />
        <SidePanel />
      </div>
      {banner}
      {fullScreen && (
        <Suspense fallback={null}>
          <FullScreenPlayer />
        </Suspense>
      )}
      <UpdateDialog />
      <DesktopSetupModal />
    </div>
  );
}
