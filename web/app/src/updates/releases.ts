/**
 * The release server's answer (backend/releases), and the two decisions made
 * from it: is there an update for this build, and should it pop up now.
 * Pure functions, so the rules are tested without a server or a clock.
 */

/** What the server announces for one platform: GET /api/releases/latest and each SSE "status" event. */
export interface ReleaseStatus {
  platform: string;
  latest: unknown;
  requiredVersion?: string;
}

/** A published release that is newer than this build, ready to show. */
export interface UpdateOffer {
  version: string;
  title: string;
  description: string;
  features: string[];
  /** The user can't put it off: the release says so, or this build is below the required version. */
  mandatory: boolean;
}

/** What the user did with earlier popups (localStorage). */
export interface PromptMemory {
  /** Closed with ✕: this version doesn't pop up again on its own. */
  dismissedVersion?: string;
  /** "Remind Me Later": this version stays quiet until [snoozedUntil]. */
  snoozedVersion?: string;
  snoozedUntil?: number;
}

const MAX_FEATURES = 20;

/** "1.2.3" (or "v1.2.3") as numbers; null for anything else. */
export function parseVersion(text: string): [number, number, number] | null {
  const match = /^v?(\d{1,6})\.(\d{1,6})\.(\d{1,6})$/.exec(text.trim());
  return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : null;
}

/** Negative, zero or positive, as a is older than, the same as or newer than b. NaN when either is unreadable. */
export function compareVersions(a: string, b: string): number {
  const left = parseVersion(a);
  const right = parseVersion(b);
  if (!left || !right) return Number.NaN;
  for (let i = 0; i < 3; i++) if (left[i] !== right[i]) return Math.sign(left[i]! - right[i]!);
  return 0;
}

const text = (value: unknown, max: number) => (typeof value === 'string' ? value.trim().slice(0, max) : '');

/**
 * The update [status] offers a build at [current], or null. Anything
 * malformed is no update: a broken answer must never pop up a broken dialog.
 */
export function offerFrom(status: unknown, current: string): UpdateOffer | null {
  if (!status || typeof status !== 'object') return null;
  const { latest, requiredVersion } = status as ReleaseStatus;
  if (!latest || typeof latest !== 'object') return null;
  const release = latest as Record<string, unknown>;
  const version = text(release.version, 20).replace(/^v/, '');
  if (!(compareVersions(version, current) > 0)) return null;

  const features = Array.isArray(release.features)
    ? release.features.map((f) => text(f, 200)).filter(Boolean).slice(0, MAX_FEATURES)
    : [];
  const required = text(requiredVersion, 20);
  return {
    version,
    title: text(release.title, 120) || `Hello Music ${version}`,
    description: text(release.description, 2000),
    features,
    mandatory: release.mandatory === true || compareVersions(required, current) > 0,
  };
}

/** Whether [offer] pops up now, given what the user did with it before. */
export function shouldPrompt(offer: UpdateOffer, memory: PromptMemory, now: number): boolean {
  if (offer.mandatory) return true;
  if (memory.dismissedVersion === offer.version) return false;
  if (memory.snoozedVersion === offer.version && now < (memory.snoozedUntil ?? 0)) return false;
  return true;
}

/** Whether the build serving /version.json is [wanted] or newer. */
export function isLive(liveVersion: unknown, wanted: string): boolean {
  return typeof liveVersion === 'string' && compareVersions(liveVersion, wanted) >= 0;
}
