import { CheckCircle2, ListMusic, LogOut, Play, ShieldCheck } from 'lucide-react';
import { useEffect, useState } from 'react';
import {
  fetchGoogleLikedTracks,
  fetchGooglePlaylistTracks,
  fetchGoogleYouTubePlaylists,
  getGoogleClientId,
  saveGoogleClientId,
  useGoogleAuth,
  type GoogleYouTubePlaylist,
  type GoogleYouTubeTrack,
} from '@/auth/googleAuth';
import { playList } from '@/components/music/play';
import { PageHeader } from '@/components/PageHeader';
import type { Track } from '@/data/music/types';
import { settingsUi } from './settingsStyles';

function toPlayerTrack(t: GoogleYouTubeTrack, idx: number): Track {
  return {
    videoId: t.videoId,
    title: t.title,
    artists: [{ name: t.artist, id: null }],
    album: null,
    durationSec: t.durationSec ?? null,
    explicit: false,
    thumbnail: t.thumbnailUrl,
    index: idx + 1,
    plays: null,
  };
}

export default function GoogleLibraryPage() {
  const { user, accessToken, signingIn, error, signIn, signOut, clearError } = useGoogleAuth();
  const [clientIdInput, setClientIdInput] = useState(() => getGoogleClientId());
  const [playlists, setPlaylists] = useState<GoogleYouTubePlaylist[]>([]);
  const [selectedId, setSelectedId] = useState<string>('__liked__');
  const [tracks, setTracks] = useState<GoogleYouTubeTrack[]>([]);
  const [loading, setLoading] = useState(false);
  const [apiError, setApiError] = useState<string | null>(null);

  const origin = typeof window !== 'undefined' ? window.location.origin : 'https://hello-music.netlify.app';

  useEffect(() => {
    if (!accessToken) {
      setPlaylists([]);
      setTracks([]);
      setApiError(null);
      return;
    }
    let cancelled = false;
    fetchGoogleYouTubePlaylists(accessToken)
      .then((list) => {
        if (!cancelled) setPlaylists(list);
      })
      .catch((err: unknown) => {
        if (!cancelled) setApiError(err instanceof Error ? err.message : String(err));
      });
    return () => {
      cancelled = true;
    };
  }, [accessToken]);

  useEffect(() => {
    if (!accessToken) return;
    let cancelled = false;
    setLoading(true);
    setApiError(null);
    const loader =
      selectedId === '__liked__'
        ? fetchGoogleLikedTracks(accessToken)
        : fetchGooglePlaylistTracks(accessToken, selectedId);
    loader
      .then((list) => {
        if (!cancelled) setTracks(list);
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setTracks([]);
          setApiError(err instanceof Error ? err.message : String(err));
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [accessToken, selectedId]);

  const activePlaylistTitle =
    selectedId === '__liked__'
      ? 'Liked Videos & Songs'
      : playlists.find((p) => p.id === selectedId)?.title ?? 'Playlist';

  return (
    <div className={settingsUi.centered}>
      <PageHeader title="Google Account" />
      <div className={settingsUi.body}>
        {user ? (
          <>
            <section className={settingsUi.group}>
              <div className="flex items-center gap-3.5 px-4 py-3.5">
                {user.picture ? (
                  <img
                    src={user.picture}
                    alt=""
                    width={48}
                    height={48}
                    referrerPolicy="no-referrer"
                    className="size-12 flex-none rounded-full object-cover"
                  />
                ) : (
                  <span className="grid size-12 flex-none place-items-center rounded-full bg-quinary type-headline text-primary">
                    {user.name.slice(0, 1).toUpperCase()}
                  </span>
                )}
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5 type-headline text-primary">
                    <span className="truncate">{user.name}</span>
                    {user.emailVerified && (
                      <CheckCircle2 size={16} className="flex-none text-[#30d158]" aria-label="Verified Google Account" />
                    )}
                  </div>
                  <div className="truncate type-subhead text-secondary">{user.email}</div>
                  <div className="mt-0.5 inline-flex items-center gap-1 type-caption-1 text-[#30d158]">
                    <ShieldCheck size={13} />
                    <span>{user.emailVerified ? 'Verified via Google OAuth 2.0' : 'Signed in via Google OAuth 2.0'}</span>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={signOut}
                  className="inline-flex items-center gap-1.5 rounded-full bg-quinary px-3.5 py-1.5 type-subhead-emphasized text-primary hover:brightness-110"
                >
                  <LogOut size={14} />
                  <span>Sign Out</span>
                </button>
              </div>
            </section>

            <h2 className={settingsUi.sectionHeader}>Your YouTube Library</h2>
            <div className="mb-3 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => setSelectedId('__liked__')}
                className={`inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 type-subhead-emphasized transition-colors ${
                  selectedId === '__liked__'
                    ? 'bg-key text-white'
                    : 'bg-quinary text-primary hover:brightness-110'
                }`}
              >
                <ListMusic size={14} />
                <span>Liked Songs</span>
              </button>
              {playlists.map((pl) => (
                <button
                  key={pl.id}
                  type="button"
                  onClick={() => setSelectedId(pl.id)}
                  className={`inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 type-subhead-emphasized transition-colors ${
                    selectedId === pl.id
                      ? 'bg-key text-white'
                      : 'bg-quinary text-primary hover:brightness-110'
                  }`}
                >
                  <span className="max-w-[200px] truncate">{pl.title}</span>
                  <span className="opacity-70">{pl.itemCount}</span>
                </button>
              ))}
            </div>

            {apiError && (
              <p className="mb-3 rounded-[10px] bg-key/15 px-3.5 py-2.5 type-subhead text-primary">
                {apiError}. Make sure the <strong>YouTube Data API v3</strong> is enabled in your Google Cloud project.
              </p>
            )}

            <section className={settingsUi.group}>
              {loading ? (
                <div className="px-4 py-6 text-center type-subhead text-secondary">Loading {activePlaylistTitle}…</div>
              ) : tracks.length === 0 ? (
                <div className="px-4 py-6 text-center type-subhead text-secondary">
                  No playable tracks found in {activePlaylistTitle}.
                </div>
              ) : (
                tracks.map((track, idx) => (
                  <button
                    key={`${track.videoId}-${idx}`}
                    type="button"
                    onClick={() =>
                      playList(
                        tracks.map((t, i) => toPlayerTrack(t, i)),
                        idx,
                        { source: { title: activePlaylistTitle, type: 'playlist' } },
                      )
                    }
                    className="flex w-full items-center gap-3 px-4 py-2.5 text-start transition-colors hover:bg-quinary/70"
                  >
                    {track.thumbnailUrl ? (
                      <img
                        src={track.thumbnailUrl}
                        alt=""
                        width={40}
                        height={40}
                        referrerPolicy="no-referrer"
                        className="size-10 flex-none rounded-[6px] object-cover"
                      />
                    ) : (
                      <div className="grid size-10 flex-none place-items-center rounded-[6px] bg-quinary text-secondary">
                        <Play size={15} />
                      </div>
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="truncate type-body-reduced text-primary">{track.title}</div>
                      <div className="truncate type-subhead text-secondary">{track.artist}</div>
                    </div>
                    <Play size={15} className="flex-none text-secondary" />
                  </button>
                ))
              )}
            </section>
          </>
        ) : (
          <>
            <section className={settingsUi.group}>
              <div className="flex flex-col gap-3 px-4 py-4">
                <div className="flex items-center gap-2 type-headline text-primary">
                  <ShieldCheck size={20} className="text-key" />
                  <span>Sign in with Google (No Extension Required)</span>
                </div>
                <p className="type-subhead text-secondary">
                  Verify your Google account using official Google OAuth 2.0 and access your YouTube playlists and liked
                  songs directly in Hello Music.
                </p>

                <label className="flex flex-col gap-1.5">
                  <span className="type-caption-1 text-secondary">Google OAuth 2.0 Web Client ID</span>
                  <input
                    type="text"
                    value={clientIdInput}
                    onChange={(e) => {
                      setClientIdInput(e.target.value);
                      saveGoogleClientId(e.target.value);
                      if (error) clearError();
                    }}
                    placeholder="xxxxxxxxxxxx-xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx.apps.googleusercontent.com"
                    className="w-full rounded-[8px] border border-white/10 bg-black/30 px-3 py-2 type-subhead text-primary placeholder:text-tertiary focus:border-key focus:outline-none"
                  />
                </label>

                {error && (
                  <p className="rounded-[8px] bg-key/15 px-3 py-2 type-subhead text-primary">{error}</p>
                )}

                <div className="flex items-center gap-3 pt-1">
                  <button
                    type="button"
                    disabled={signingIn || !clientIdInput.trim()}
                    onClick={() => void signIn(clientIdInput)}
                    className="inline-flex items-center gap-2 rounded-full bg-key px-5 py-2 type-subhead-emphasized text-white hover:brightness-110 disabled:opacity-50"
                  >
                    {signingIn ? 'Verifying with Google…' : 'Sign in with Google'}
                  </button>
                </div>
              </div>
            </section>

            <h2 className={settingsUi.sectionHeader}>Quick 2-minute Google Cloud Setup</h2>
            <ol className={settingsUi.steps}>
              <li>
                Open Google Cloud Console → <strong>APIs &amp; Services → Library</strong> and enable{' '}
                <strong>YouTube Data API v3</strong>.
              </li>
              <li>
                Go to <strong>APIs &amp; Services → Credentials → Create Credentials → OAuth client ID</strong> (Web
                application).
              </li>
              <li>
                Under <strong>Authorized JavaScript origins</strong>, add <code>{origin}</code>.
              </li>
              <li>
                Copy the Client ID and either paste it above or set <code>VITE_GOOGLE_CLIENT_ID</code> in Netlify
                Environment Variables so all visitors can sign in with one click.
              </li>
            </ol>
          </>
        )}
      </div>
    </div>
  );
}
