import { create } from 'zustand';
import { config } from '@/config';
import { savePlaybackForReload } from '@/state/player';
import { isLive, offerFrom, shouldPrompt, type PromptMemory, type UpdateOffer } from './releases';

/**
 * The web app's update channel. A release published in the admin dashboard
 * reaches an open tab three ways, so one failing never hides it:
 *  - a check when the app opens, and again when the tab comes back or goes online;
 *  - the server's event stream (SSE), which pushes it the moment it's published;
 *  - a slow poll, for networks and hosts that cut long-lived connections.
 * Every answer goes through the same function, so a duplicate is harmless and
 * the newest one wins.
 */

const PLATFORM = 'web';
const MEMORY_KEY = 'hellomusic:update-prompts';
const POLL_MS = 30 * 60_000;
/** A tab that comes back after this long checks again. */
const REFOCUS_CHECK_MS = 5 * 60_000;
const STREAM_RETRY_MIN_MS = 5_000;
const STREAM_RETRY_MAX_MS = 5 * 60_000;
/** "Update Now" waits this long for the new build to go live before it gives up. */
const LIVE_WAIT_MS = 2 * 60_000;
const LIVE_RETRY_MS = 5_000;

export type UpdatePhase = 'idle' | 'preparing' | 'reloading' | 'failed';

interface UpdateState {
  /** The newer release this build could move to, popup or not. */
  offer: UpdateOffer | null;
  /** The popup is showing [offer]. */
  open: boolean;
  phase: UpdatePhase;
  error: string | null;
  remindLater: () => void;
  dismiss: () => void;
  updateNow: () => Promise<void>;
}

function readMemory(): PromptMemory {
  try {
    return (JSON.parse(localStorage.getItem(MEMORY_KEY) ?? '{}') as PromptMemory) ?? {};
  } catch {
    return {};
  }
}

function writeMemory(memory: PromptMemory) {
  try {
    localStorage.setItem(MEMORY_KEY, JSON.stringify(memory));
  } catch {
    // Private mode or a full quota: the popup just comes back next time.
  }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export const useAppUpdate = create<UpdateState>()((set, get) => ({
  offer: null,
  open: false,
  phase: 'idle',
  error: null,

  remindLater() {
    const { offer } = get();
    if (!offer || offer.mandatory) return;
    writeMemory({
      ...readMemory(),
      snoozedVersion: offer.version,
      snoozedUntil: Date.now() + config.updateRemindHours * 3_600_000,
    });
    set({ open: false, phase: 'idle', error: null });
  },

  dismiss() {
    const { offer } = get();
    if (!offer || offer.mandatory) return;
    writeMemory({ ...readMemory(), dismissedVersion: offer.version });
    set({ open: false, phase: 'idle', error: null });
  },

  async updateNow() {
    const { offer, phase } = get();
    if (!offer || phase === 'preparing' || phase === 'reloading') return;
    set({ phase: 'preparing', error: null });
    const deadline = Date.now() + LIVE_WAIT_MS;
    for (;;) {
      const live = await liveVersion();
      // An old deployment without /version.json can't be checked: reload and trust it.
      if (live === 'missing' || (live !== 'offline' && isLive(live, offer.version))) break;
      if (live === 'offline' && !navigator.onLine) {
        set({ phase: 'failed', error: 'You’re offline. Connect and try again.' });
        return;
      }
      if (Date.now() >= deadline) {
        set({ phase: 'failed', error: 'The new version isn’t live yet. Try again in a minute.' });
        return;
      }
      await sleep(LIVE_RETRY_MS);
      // The release was pulled, or a newer one replaced it, while this waited.
      if (get().offer?.version !== offer.version) return set({ phase: 'idle' });
    }
    set({ phase: 'reloading' });
    // The queue and the position come back after the reload (player.ts);
    // settings, theme and library are already kept in localStorage.
    savePlaybackForReload();
    // Refresh the cached page itself, so the reload can't serve the old one.
    await fetch(location.href, { cache: 'reload', credentials: 'same-origin' }).catch(() => {});
    location.reload();
  },
}));

/** The version /version.json says is deployed; 'missing' without one, 'offline' when it can't be read. */
async function liveVersion(): Promise<string | 'missing' | 'offline'> {
  try {
    const response = await fetch(`/version.json?t=${Date.now()}`, { cache: 'no-store', signal: AbortSignal.timeout(10_000) });
    if (response.status === 404) return 'missing';
    if (!response.ok) return 'offline';
    const body = (await response.json()) as { version?: unknown };
    return typeof body.version === 'string' ? body.version : 'missing';
  } catch {
    return 'offline';
  }
}

/** Takes in one answer from the server, from whichever path it came. */
function apply(status: unknown) {
  const offer = offerFrom(status, config.appVersion);
  const state = useAppUpdate.getState();
  if (state.phase === 'reloading') return;
  if (!offer) {
    // Unpublished, or this build caught up: nothing to offer, nothing to show.
    if (state.offer || state.open) useAppUpdate.setState({ offer: null, open: false, phase: 'idle', error: null });
    return;
  }
  const sameVersion = state.offer?.version === offer.version;
  useAppUpdate.setState({
    // A corrected title or feature list replaces the one on screen.
    offer,
    open: (sameVersion && state.open) || shouldPrompt(offer, readMemory(), Date.now()),
    ...(sameVersion ? {} : { phase: 'idle' as const, error: null }),
  });
}

/** Shows a snoozed popup again once its time is up, and closes one dismissed in another tab. */
function reconsider() {
  const { offer, open, phase } = useAppUpdate.getState();
  if (!offer || phase !== 'idle') return;
  const wanted = shouldPrompt(offer, readMemory(), Date.now());
  if (wanted !== open) useAppUpdate.setState({ open: wanted });
}

export type ManualCheck = 'available' | 'current' | 'unreachable' | 'off';

/**
 * "Check for updates" in Settings: asks the server now. An update found opens
 * the popup even if it was dismissed or snoozed before.
 */
export async function checkForUpdateNow(): Promise<ManualCheck> {
  const server = config.updateServerUrl;
  if (!server) return 'off';
  try {
    const response = await fetch(`${server}/api/releases/latest?platform=${PLATFORM}`, {
      cache: 'no-store',
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) return 'unreachable';
    const status: unknown = await response.json();
    const offer = offerFrom(status, config.appVersion);
    apply(status);
    if (!offer) return 'current';
    useAppUpdate.setState({ open: true });
    return 'available';
  } catch {
    return 'unreachable';
  }
}

/**
 * Starts the channel; returns its stop. Without a release server
 * (VITE_UPDATE_SERVER_URL, or the Listen Together server) it does nothing.
 */
export function startUpdateChannel(): () => void {
  const server = config.updateServerUrl;
  if (!server) return () => {};
  const latestUrl = `${server}/api/releases/latest?platform=${PLATFORM}`;
  const eventsUrl = `${server}/api/releases/events?platform=${PLATFORM}`;

  let stopped = false;
  let lastCheck = 0;
  let checking: Promise<void> | null = null;
  let source: EventSource | null = null;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  let retryDelay = STREAM_RETRY_MIN_MS;

  const check = () => {
    checking ??= (async () => {
      try {
        const response = await fetch(latestUrl, { cache: 'no-store', signal: AbortSignal.timeout(15_000) });
        if (response.ok) apply(await response.json());
        lastCheck = Date.now();
      } catch {
        // Offline or the server is asleep; the stream, the poll or the next focus tries again.
      } finally {
        checking = null;
      }
    })();
    return checking;
  };

  const connect = () => {
    if (stopped || source || typeof EventSource === 'undefined') return;
    const es = new EventSource(eventsUrl);
    source = es;
    es.addEventListener('status', (event) => {
      retryDelay = STREAM_RETRY_MIN_MS;
      lastCheck = Date.now();
      try {
        apply(JSON.parse((event as MessageEvent<string>).data));
      } catch {
        // A garbled event is skipped; the next one or the poll corrects it.
      }
    });
    es.onerror = () => {
      // The browser reconnects by itself while it's CONNECTING. CLOSED means
      // it gave up (an HTTP error, or the server is full): back off and retry.
      if (es.readyState !== EventSource.CLOSED || stopped) return;
      es.close();
      source = null;
      const jitter = Math.random() * retryDelay * 0.3;
      retryTimer = setTimeout(connect, retryDelay + jitter);
      retryDelay = Math.min(retryDelay * 2, STREAM_RETRY_MAX_MS);
    };
  };

  const reconnectNow = () => {
    clearTimeout(retryTimer);
    retryDelay = STREAM_RETRY_MIN_MS;
    if (source?.readyState === EventSource.CLOSED) {
      source.close();
      source = null;
    }
    connect();
  };

  const onVisible = () => {
    if (document.visibilityState !== 'visible') return;
    reconsider();
    if (Date.now() - lastCheck > REFOCUS_CHECK_MS) void check();
    reconnectNow();
  };
  const onOnline = () => {
    void check();
    reconnectNow();
  };
  const onStorage = (event: StorageEvent) => event.key === MEMORY_KEY && reconsider();

  void check();
  connect();
  const poll = setInterval(() => void check(), POLL_MS);
  const ticker = setInterval(reconsider, 60_000);
  document.addEventListener('visibilitychange', onVisible);
  window.addEventListener('online', onOnline);
  window.addEventListener('storage', onStorage);

  return () => {
    stopped = true;
    clearTimeout(retryTimer);
    clearInterval(poll);
    clearInterval(ticker);
    source?.close();
    source = null;
    document.removeEventListener('visibilitychange', onVisible);
    window.removeEventListener('online', onOnline);
    window.removeEventListener('storage', onStorage);
  };
}
