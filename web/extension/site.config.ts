/** The web player's primary production origin (Netlify deployment). */
export const PRODUCTION_ORIGIN = 'https://hello-music.netlify.app';

/** Additional hosted origins for the web player. */
const VERCEL_ORIGIN = 'https://app-topaz-eight-84.vercel.app';
const ALT_VERCEL_ORIGIN = 'https://app-3olg.vercel.app';
const LEGACY_ORIGIN = 'https://hellomusic.in';
const PAGES_ORIGIN = 'https://hellomusic-8bw.pages.dev';

/** The Vite dev server (web/app/vite.config.ts pins the port). */
const DEV_ORIGIN = 'http://localhost:5173';

/**
 * The web app origins this extension serves. Every message is checked against
 * this list, and it becomes externally_connectable (Chromium), the relay's
 * content-script matches (Firefox) and the DNR rules' initiatorDomains.
 *
 * hello-music.netlify.app, Vercel deploys, hellomusic.in and its pages.dev
 * address always, and the dev server too except in a store build
 * (HELLOMUSIC_STORE_BUILD=1), so a published extension never answers a page on
 * localhost. HELLOMUSIC_SITE_ORIGINS (comma-separated) replaces the list. The
 * first origin is the one the popup and homepage_url link to.
 */
export const SITE_ORIGINS: string[] = (
  process.env.HELLOMUSIC_SITE_ORIGINS ??
  [
    PRODUCTION_ORIGIN,
    VERCEL_ORIGIN,
    ALT_VERCEL_ORIGIN,
    LEGACY_ORIGIN,
    PAGES_ORIGIN,
    ...(process.env.HELLOMUSIC_STORE_BUILD === '1' ? [] : [DEV_ORIGIN]),
  ].join(',')
)
  .split(',')
  .map((o) => o.trim().replace(/\/+$/, ''))
  .filter(Boolean);

/**
 * Match patterns can't carry a port, so `http://localhost:5173` becomes
 * `http://localhost/*`. The exact origin, port included, is still enforced at
 * runtime against SITE_ORIGINS.
 */
export function matchPatternsFor(origins: string[]): string[] {
  return [...new Set(origins.map((o) => {
    const url = new URL(o);
    return `${url.protocol}//${url.hostname}/*`;
  }))];
}
