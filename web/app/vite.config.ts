import { readFileSync } from 'node:fs';
import { fileURLToPath, URL } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, loadEnv, type Plugin } from 'vite';
import { localProxy } from './localProxy';

// The web app's version is package.json's. Bump it for every deploy that a
// release in the admin dashboard announces (platform "web").
function packageVersion(): string {
  const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version?: string };
  if (!pkg.version || !/^\d+\.\d+\.\d+$/.test(pkg.version)) throw new Error('web/app/package.json needs a version like 1.0.0');
  return pkg.version;
}

// /version.json says which build is live. "Update Now" reads it before it
// reloads, so it never reloads into the old bundle while a deploy is still
// rolling out. In development a version bump in package.json restarts the dev
// server, which stands in for a deploy.
function appVersion(version: string, builtAt: string): Plugin {
  const manifest = JSON.stringify({ version, builtAt });
  return {
    name: 'hello-music-version',
    configureServer(server) {
      server.middlewares.use('/version.json', (_req, res) => {
        res.setHeader('Content-Type', 'application/json');
        res.setHeader('Cache-Control', 'no-store');
        res.end(manifest);
      });
      const pkg = fileURLToPath(new URL('./package.json', import.meta.url));
      server.watcher.add(pkg);
      server.watcher.on('change', (file) => {
        if (file.replaceAll('\\', '/') !== pkg.replaceAll('\\', '/')) return;
        let next = version;
        try {
          next = packageVersion();
        } catch {
          return;
        }
        if (next !== version) void server.restart();
      });
    },
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'version.json', source: manifest });
    },
  };
}

// The development extension's id, pinned by its manifest `key`
// (web/extension/dev-key/). Read at build time so the page can message it.
function devExtensionId(): string {
  try {
    return readFileSync(new URL('../extension/dev-key/extension-id.txt', import.meta.url), 'utf8').trim();
  } catch {
    return '';
  }
}

// The party server's address stays out of the repo: .env.local here, or an
// environment variable for standalone static builds. When building inside Vercel
// (multi-service project), vercel.json routes /api/* and /ws/* to the backend
// on the same origin, so VITE_PARTY_SERVER_URL is optional.
function requirePartyServer(mode: string): void {
  if (process.env.VERCEL || process.env.NETLIFY) return;
  const env = loadEnv(mode, fileURLToPath(new URL('.', import.meta.url)), 'VITE_');
  if (!env.VITE_PARTY_SERVER_URL?.trim()) {
    throw new Error('VITE_PARTY_SERVER_URL is not set (app/.env.local, or the deploy environment).');
  }
}

export default defineConfig(({ command, mode }) => {
  if (command === 'build') requirePartyServer(mode);
  const version = packageVersion();
  return {
    plugins: [react(), tailwindcss(), localProxy(), appVersion(version, new Date().toISOString())],
    define: {
      DEV_EXTENSION_ID: JSON.stringify(devExtensionId()),
      __APP_VERSION__: JSON.stringify(version),
      __SAME_ORIGIN_BACKEND__: JSON.stringify(Boolean(process.env.VERCEL)),
    },
    resolve: {
      alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
    },
    // AutoMix's analysis worker (playback/automix): essentia.js's 2021-era
    // Emscripten glue breaks under dep pre-bundling, and the worker is a module.
    optimizeDeps: { exclude: ['essentia.js'] },
    worker: { format: 'es' },
    server: {
      // The extension's externally_connectable and DNR rules name this origin
      // exactly, so the port must not drift to 5174 when 5173 is busy.
      port: 5173,
      strictPort: true,
    },
  };
});
