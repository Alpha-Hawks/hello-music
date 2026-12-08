import { detectExtension, type DetectedExtension } from '@hellomusic/shared/bridge';
import { useQuery } from '@tanstack/react-query';
import { config } from '@/config';
import { queryClient } from '@/lib/queryClient';
import { detectLocalBridge, setLocalProxyEnabled } from './localBridge';

export type ExtensionStatus =
  | { state: 'checking' }
  | { state: 'missing' }
  | { state: 'present'; extension: DetectedExtension };

export const extensionQueryKey = ['extension', 'detect'] as const;

/** Re-pings after a miss: an MV3 service worker waking from sleep can miss the first one. */
const RECHECKS = 4;
const RECHECK_MS = 1500;
/** After those, a still-missing extension is polled slowly, so one that wakes late (or is installed meanwhile) is picked up without a reload. */
const SLOW_RECHECK_MS = 5000;

/**
 * One ping. When the extension was already known, a miss gets a second, more
 * patient ping, and if that misses too the known extension is kept: a worker
 * that fell asleep or restarted must not flip the site to "not installed" and
 * strand everything that reads the bridge (history reporting, lyrics) until a
 * reload. A bridge is only a function over chrome.runtime, so it recovers on
 * its own when the worker is back; a removed extension fails each call instead.
 */
async function detect(): Promise<DetectedExtension | null> {
  // Prefer a real installed browser extension when present so YouTube sign-in,
  // Spotify, and Discord work; fall back to the server /__bridge otherwise.
  const known = queryClient.getQueryData<DetectedExtension | null>(extensionQueryKey) ?? null;
  const knownReal = known && known.bridge.transport !== 'local' ? known : null;
  const found = await detectExtension({ chromiumExtensionId: config.chromiumExtensionId });
  if (found) {
    setLocalProxyEnabled(false);
    return found;
  }
  if (knownReal) {
    const retried = await detectExtension({ chromiumExtensionId: config.chromiumExtensionId, timeoutMs: 4000 });
    if (retried) {
      setLocalProxyEnabled(false);
      return retried;
    }
    setLocalProxyEnabled(false);
    return knownReal;
  }
  return detectLocalBridge();
}

/** Resolves the extension or local bridge once on demand (used before failing playback on startup). */
export async function ensureExtension(): Promise<DetectedExtension | null> {
  const known = queryClient.getQueryData<DetectedExtension | null>(extensionQueryKey);
  if (known) return known;
  return queryClient.fetchQuery({
    queryKey: extensionQueryKey,
    queryFn: detect,
    staleTime: 30_000,
    gcTime: Infinity,
    retry: false,
  });
}

/**
 * Whether the companion extension is installed (prompt §4.2: a `ping` on
 * startup). A miss is reported at once, so a visitor without the extension
 * sees the install prompt straight away, but re-checked a few times: a
 * sleeping worker answering late flips the page to its content on its own.
 */
export function useExtension(): ExtensionStatus {
  const query = useQuery({
    queryKey: extensionQueryKey,
    queryFn: detect,
    staleTime: 30_000,
    gcTime: Infinity,
    retry: false,
    // Re-pinged when the tab comes back, so an extension updated or reloaded
    // meanwhile reports its new version (useExtensionUpdate).
    refetchOnWindowFocus: true,
    refetchInterval: (q) =>
      q.state.data === null ? (q.state.dataUpdateCount <= RECHECKS ? RECHECK_MS : SLOW_RECHECK_MS) : false,
  });
  if (query.isPending) return { state: 'checking' };
  if (!query.data) return { state: 'missing' };
  return { state: 'present', extension: query.data };
}
