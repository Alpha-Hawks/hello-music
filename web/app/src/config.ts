/** Build-time configuration for Hello Music Desktop & local development. */
export const config = {
  /** Pinned by the extension manifest `key` (web/extension/wxt.config.ts) or Chrome Web Store ID. */
  chromiumExtensionId: import.meta.env.VITE_EXTENSION_ID_CHROMIUM || DEV_EXTENSION_ID,
  /** Bundled local extension packages (web/extension: `package` copies them into public/downloads). */
  extensionChromeUrl: import.meta.env.VITE_EXTENSION_CHROME_URL || '/downloads/hellomusic-extension-chrome.zip',
  extensionFirefoxUrl: import.meta.env.VITE_EXTENSION_FIREFOX_URL || '/downloads/hellomusic-extension-firefox.zip',
  /** The version the zips above hold, for the "update available" notice. */
  extensionManifestUrl: import.meta.env.VITE_EXTENSION_MANIFEST_URL || '/downloads/extension.json',
  /** Where "Get the App" points. Empty hides the link and the banner's button. */
  androidAppUrl: import.meta.env.VITE_ANDROID_APP_URL || '',
  /** Optional Listen Together server URL when configured. */
  partyServerUrl: (import.meta.env.VITE_PARTY_SERVER_URL || '').replace(/\/+$/, ''),
  /** This build's version (web/app/package.json). */
  appVersion: __APP_VERSION__,
  /** Optional release server URL; empty keeps automatic web update prompts off in local desktop mode. */
  updateServerUrl: (import.meta.env.VITE_UPDATE_SERVER_URL || import.meta.env.VITE_PARTY_SERVER_URL || '').replace(/\/+$/, ''),
  /** How long "Remind Me Later" keeps an update quiet. */
  updateRemindHours: Math.max(1, Number(import.meta.env.VITE_UPDATE_REMIND_HOURS) || 24),
} as const;
