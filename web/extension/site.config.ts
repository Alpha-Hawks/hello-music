/** The desktop/product homepage URL (manifest homepage_url requires https/http). */
export const PRODUCTION_ORIGIN = 'https://hellomusic.in';

/** Tauri 2 Windows WebView2 local origins. */
export const TAURI_HTTP_ORIGIN = 'http://tauri.localhost';
export const TAURI_HTTPS_ORIGIN = 'https://tauri.localhost';

/** The local Vite dev server (web/app/vite.config.ts pins port 5173). */
const DEV_ORIGIN = 'http://localhost:5173';

/**
 * Local and desktop origins the extension serves directly in addition to the
 * primary Chrome Native Messaging bridge (`com.hellomusic.desktop`).
 * Does not depend on any Netlify, Vercel, or cloud-hosted deployment URLs.
 */
export const SITE_ORIGINS: string[] = (
  process.env.HELLOMUSIC_SITE_ORIGINS ??
  [
    PRODUCTION_ORIGIN,
    TAURI_HTTP_ORIGIN,
    TAURI_HTTPS_ORIGIN,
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
