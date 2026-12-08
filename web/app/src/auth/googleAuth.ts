import { create } from 'zustand';
import { config } from '@/config';

/**
 * Extension-free Google OAuth 2.0 sign-in using Google Identity Services (GIS).
 *
 * Verifies the user's Google account via OAuth 2.0 (`openid email profile`) and
 * optionally reads their YouTube playlists & liked music via the official
 * YouTube Data API v3 (`youtube.readonly`).
 */

const GIS_SCRIPT_URL = 'https://accounts.google.com/gsi/client';
const OAUTH_SCOPES = 'openid email profile https://www.googleapis.com/auth/youtube.readonly';
const SESSION_KEY = 'hellomusic.googleAuth.v1';
const CLIENT_ID_STORAGE_KEY = 'hellomusic.googleClientId';

export interface GoogleUser {
  sub: string;
  name: string;
  email: string;
  emailVerified: boolean;
  picture: string | null;
}

export interface GoogleYouTubePlaylist {
  id: string;
  title: string;
  thumbnailUrl: string | null;
  itemCount: number;
}

export interface GoogleYouTubeTrack {
  videoId: string;
  title: string;
  artist: string;
  thumbnailUrl: string | null;
  durationSec?: number;
}

interface StoredSession {
  user: GoogleUser;
  accessToken: string;
  expiresAt: number;
}

interface GoogleTokenResponse {
  access_token?: string;
  expires_in?: number;
  error?: string;
  error_description?: string;
}

interface GoogleTokenClient {
  requestAccessToken(overrideConfig?: { prompt?: string }): void;
}

interface GoogleAccountsOAuth2 {
  initTokenClient(cfg: {
    client_id: string;
    scope: string;
    callback: (resp: GoogleTokenResponse) => void;
    error_callback?: (err: { type?: string; message?: string }) => void;
  }): GoogleTokenClient;
  revoke(token: string, done?: () => void): void;
}

declare global {
  interface Window {
    google?: {
      accounts?: {
        oauth2?: GoogleAccountsOAuth2;
      };
    };
  }
}

let gisPromise: Promise<GoogleAccountsOAuth2> | null = null;

function loadGis(): Promise<GoogleAccountsOAuth2> {
  if (typeof window === 'undefined') return Promise.reject(new Error('Google Sign-In requires a browser'));
  const existing = window.google?.accounts?.oauth2;
  if (existing) return Promise.resolve(existing);
  if (gisPromise) return gisPromise;

  gisPromise = new Promise<GoogleAccountsOAuth2>((resolve, reject) => {
    const script = document.createElement('script');
    script.src = GIS_SCRIPT_URL;
    script.async = true;
    script.defer = true;
    script.onload = () => {
      const oauth2 = window.google?.accounts?.oauth2;
      if (oauth2) resolve(oauth2);
      else reject(new Error('Google Identity Services loaded without oauth2'));
    };
    script.onerror = () => {
      gisPromise = null;
      reject(new Error('Could not load Google Identity Services (accounts.google.com)'));
    };
    document.head.appendChild(script);
  });
  return gisPromise;
}

export function getGoogleClientId(): string {
  if (config.googleClientId) return config.googleClientId;
  if (typeof window === 'undefined') return '';
  try {
    return (window.localStorage.getItem(CLIENT_ID_STORAGE_KEY) || '').trim();
  } catch {
    return '';
  }
}

export function saveGoogleClientId(clientId: string): void {
  if (typeof window === 'undefined') return;
  try {
    const trimmed = clientId.trim();
    if (trimmed) window.localStorage.setItem(CLIENT_ID_STORAGE_KEY, trimmed);
    else window.localStorage.removeItem(CLIENT_ID_STORAGE_KEY);
  } catch {
    // ignore storage errors
  }
}

function readSession(): StoredSession | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.sessionStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredSession>;
    if (!parsed.user || !parsed.accessToken || !parsed.expiresAt) return null;
    if (Date.now() >= parsed.expiresAt - 30_000) {
      window.sessionStorage.removeItem(SESSION_KEY);
      return null;
    }
    return parsed as StoredSession;
  } catch {
    return null;
  }
}

function writeSession(session: StoredSession | null): void {
  if (typeof window === 'undefined') return;
  try {
    if (session) window.sessionStorage.setItem(SESSION_KEY, JSON.stringify(session));
    else window.sessionStorage.removeItem(SESSION_KEY);
  } catch {
    // ignore storage errors
  }
}

async function fetchGoogleUser(accessToken: string): Promise<GoogleUser> {
  const res = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!res.ok) throw new Error(`Google profile request failed (${res.status})`);
  const data = (await res.json()) as {
    sub?: string;
    name?: string;
    email?: string;
    email_verified?: boolean;
    picture?: string;
  };
  if (!data.sub || !data.email) throw new Error('Google profile response missing account info');
  return {
    sub: data.sub,
    name: data.name || data.email,
    email: data.email,
    emailVerified: Boolean(data.email_verified),
    picture: data.picture ?? null,
  };
}

interface GoogleAuthStore {
  user: GoogleUser | null;
  accessToken: string | null;
  expiresAt: number | null;
  signingIn: boolean;
  error: string | null;
  signIn: (overrideClientId?: string) => Promise<void>;
  signOut: () => void;
  clearError: () => void;
}

const initial = readSession();

export const useGoogleAuth = create<GoogleAuthStore>((set, get) => ({
  user: initial?.user ?? null,
  accessToken: initial?.accessToken ?? null,
  expiresAt: initial?.expiresAt ?? null,
  signingIn: false,
  error: null,

  async signIn(overrideClientId?: string) {
    const clientId = (overrideClientId ?? getGoogleClientId()).trim();
    if (!clientId) {
      set({ error: 'Add your Google OAuth Client ID first.' });
      return;
    }
    if (overrideClientId) saveGoogleClientId(clientId);

    set({ signingIn: true, error: null });
    try {
      const oauth2 = await loadGis();
      const tokenResponse = await new Promise<GoogleTokenResponse>((resolve, reject) => {
        const client = oauth2.initTokenClient({
          client_id: clientId,
          scope: OAUTH_SCOPES,
          callback: (resp) => {
            if (resp.error || !resp.access_token) {
              reject(new Error(resp.error_description || resp.error || 'Google sign-in was cancelled'));
              return;
            }
            resolve(resp);
          },
          error_callback: (err) => {
            reject(new Error(err.message || err.type || 'Google sign-in popup was closed'));
          },
        });
        client.requestAccessToken({ prompt: 'consent' });
      });

      const accessToken = tokenResponse.access_token!;
      const expiresAt = Date.now() + (tokenResponse.expires_in ?? 3600) * 1000;
      const user = await fetchGoogleUser(accessToken);
      writeSession({ user, accessToken, expiresAt });
      set({ user, accessToken, expiresAt, signingIn: false, error: null });
    } catch (err) {
      set({
        signingIn: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  },

  signOut() {
    const token = get().accessToken;
    writeSession(null);
    set({ user: null, accessToken: null, expiresAt: null, error: null });
    if (token && typeof window !== 'undefined' && window.google?.accounts?.oauth2) {
      try {
        window.google.accounts.oauth2.revoke(token);
      } catch {
        // best-effort revoke
      }
    }
  },

  clearError() {
    set({ error: null });
  },
}));

/** Best thumbnail URL from a YouTube Data API v3 snippet. */
function bestThumb(
  thumbs?: Record<string, { url?: string } | undefined>,
): string | null {
  return (
    thumbs?.maxres?.url ??
    thumbs?.high?.url ??
    thumbs?.medium?.url ??
    thumbs?.default?.url ??
    null
  );
}

/** Parses ISO 8601 duration like PT3M45S into seconds. */
function parseIsoDuration(iso?: string): number | undefined {
  if (!iso) return undefined;
  const match = /^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/.exec(iso);
  if (!match) return undefined;
  const h = Number(match[1] ?? 0);
  const m = Number(match[2] ?? 0);
  const s = Number(match[3] ?? 0);
  return h * 3600 + m * 60 + s;
}

/** Lists the signed-in user's YouTube playlists via YouTube Data API v3. */
export async function fetchGoogleYouTubePlaylists(accessToken: string): Promise<GoogleYouTubePlaylist[]> {
  const url = 'https://www.googleapis.com/youtube/v3/playlists?part=snippet,contentDetails&mine=true&maxResults=50';
  const res = await fetch(url, { headers: { Authorization: `Bearer ${accessToken}` } });
  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    throw new Error(`YouTube Data API error (${res.status}): ${detail.slice(0, 180)}`);
  }
  const data = (await res.json()) as {
    items?: Array<{
      id: string;
      snippet?: { title?: string; thumbnails?: Record<string, { url?: string }> };
      contentDetails?: { itemCount?: number };
    }>;
  };
  return (data.items ?? []).map((item) => ({
    id: item.id,
    title: item.snippet?.title || 'Untitled Playlist',
    thumbnailUrl: bestThumb(item.snippet?.thumbnails),
    itemCount: item.contentDetails?.itemCount ?? 0,
  }));
}

/** Fetches the user's liked YouTube videos via YouTube Data API v3. */
export async function fetchGoogleLikedTracks(accessToken: string): Promise<GoogleYouTubeTrack[]> {
  const url = 'https://www.googleapis.com/youtube/v3/videos?part=snippet,contentDetails&myRating=like&maxResults=50';
  const res = await fetch(url, { headers: { Authorization: `Bearer ${accessToken}` } });
  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    throw new Error(`YouTube Data API error (${res.status}): ${detail.slice(0, 180)}`);
  }
  const data = (await res.json()) as {
    items?: Array<{
      id: string;
      snippet?: {
        title?: string;
        channelTitle?: string;
        thumbnails?: Record<string, { url?: string }>;
      };
      contentDetails?: { duration?: string };
    }>;
  };
  return (data.items ?? []).map((item) => ({
    videoId: item.id,
    title: item.snippet?.title || 'Untitled',
    artist: (item.snippet?.channelTitle || 'YouTube').replace(/\s*-\s*Topic$/i, ''),
    thumbnailUrl: bestThumb(item.snippet?.thumbnails),
    durationSec: parseIsoDuration(item.contentDetails?.duration),
  }));
}

/** Fetches tracks inside one YouTube playlist via YouTube Data API v3. */
export async function fetchGooglePlaylistTracks(
  accessToken: string,
  playlistId: string,
): Promise<GoogleYouTubeTrack[]> {
  const url = `https://www.googleapis.com/youtube/v3/playlistItems?part=snippet,contentDetails&playlistId=${encodeURIComponent(playlistId)}&maxResults=50`;
  const res = await fetch(url, { headers: { Authorization: `Bearer ${accessToken}` } });
  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    throw new Error(`YouTube Data API error (${res.status}): ${detail.slice(0, 180)}`);
  }
  const data = (await res.json()) as {
    items?: Array<{
      snippet?: {
        title?: string;
        videoOwnerChannelTitle?: string;
        channelTitle?: string;
        thumbnails?: Record<string, { url?: string }>;
        resourceId?: { videoId?: string };
      };
      contentDetails?: { videoId?: string };
    }>;
  };
  const tracks: GoogleYouTubeTrack[] = [];
  for (const item of data.items ?? []) {
    const videoId = item.contentDetails?.videoId ?? item.snippet?.resourceId?.videoId;
    const title = item.snippet?.title;
    if (!videoId || !title || title === 'Deleted video' || title === 'Private video') continue;
    tracks.push({
      videoId,
      title,
      artist: (item.snippet?.videoOwnerChannelTitle || item.snippet?.channelTitle || 'YouTube').replace(
        /\s*-\s*Topic$/i,
        '',
      ),
      thumbnailUrl: bestThumb(item.snippet?.thumbnails),
    });
  }
  return tracks;
}
