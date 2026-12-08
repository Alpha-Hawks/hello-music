function sameOriginBackendUrl(): string {
  const enabled = typeof __SAME_ORIGIN_BACKEND__ !== 'undefined' && __SAME_ORIGIN_BACKEND__;
  if (!enabled || typeof window === 'undefined') return '';
  const { protocol, origin } = window.location;
  return protocol === 'https:' || protocol === 'http:' ? origin : '';
}

/** Build-time & same-origin configuration, from Vite's `VITE_*` environment variables. */
export const config = {
  /** Pinned in development by the manifest `key` (web/extension/wxt.config.ts). */
  chromiumExtensionId: import.meta.env.VITE_EXTENSION_ID_CHROMIUM || DEV_EXTENSION_ID,
  /** The extension packages (web/extension: `pnpm package` copies them into public/downloads). */
  extensionChromeUrl: import.meta.env.VITE_EXTENSION_CHROME_URL || '/downloads/hellomusic-extension-chrome.zip',
  extensionFirefoxUrl: import.meta.env.VITE_EXTENSION_FIREFOX_URL || '/downloads/hellomusic-extension-firefox.zip',
  /** The version the zips above hold, for the "update available" notice. */
  extensionManifestUrl: import.meta.env.VITE_EXTENSION_MANIFEST_URL || '/downloads/extension.json',
  /** Where "Get the App" points. Empty hides the link and the banner's button. */
  androidAppUrl: import.meta.env.VITE_ANDROID_APP_URL || '',
  /**
   * Hello Music's Listen Together server. Uses VITE_PARTY_SERVER_URL when set, or
   * falls back to the current origin when hosted with the Go backend via vercel.json.
   */
  partyServerUrl: (import.meta.env.VITE_PARTY_SERVER_URL || sameOriginBackendUrl()).replace(/\/+$/, ''),
  /** This build's version (web/app/package.json), compared with the releases the server announces. */
  appVersion: __APP_VERSION__,
  /**
   * The release server: VITE_UPDATE_SERVER_URL, else the Listen Together server
   * (or same origin under Vercel). Empty turns update notices off.
   */
  updateServerUrl: (
    import.meta.env.VITE_UPDATE_SERVER_URL ||
    import.meta.env.VITE_PARTY_SERVER_URL ||
    sameOriginBackendUrl()
  ).replace(/\/+$/, ''),
  /** How long "Remind Me Later" keeps an update quiet. */
  updateRemindHours: Math.max(1, Number(import.meta.env.VITE_UPDATE_REMIND_HOURS) || 24),
  /** Optional Google OAuth 2.0 Web Client ID for extension-free Google Sign-In & YouTube playlists. */
  googleClientId: (import.meta.env.VITE_GOOGLE_CLIENT_ID || '').trim(),
} as const;
