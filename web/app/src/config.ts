/** Build-time configuration, from Vite's `VITE_*` environment variables. */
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
  /** Hello Music's Listen Together server. vite.config.ts refuses a production build without it. */
  partyServerUrl: import.meta.env.VITE_PARTY_SERVER_URL ?? '',
  /** This build's version (web/app/package.json), compared with the releases the server announces. */
  appVersion: __APP_VERSION__,
  /**
   * The release server: the same backend as Listen Together unless set apart.
   * Empty turns the update notices off.
   */
  updateServerUrl: (import.meta.env.VITE_UPDATE_SERVER_URL || import.meta.env.VITE_PARTY_SERVER_URL || '').replace(/\/+$/, ''),
  /** How long "Remind Me Later" keeps an update quiet. */
  updateRemindHours: Math.max(1, Number(import.meta.env.VITE_UPDATE_REMIND_HOURS) || 24),
} as const;
