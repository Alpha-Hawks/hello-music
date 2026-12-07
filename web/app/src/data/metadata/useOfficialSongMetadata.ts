import { useCallback, useEffect, useRef, useState } from 'react';
import { officialSongMetadataService } from './officialMetadata';
import type { OfficialSongMetadata, SongMetadataQuery } from './types';

export interface UseOfficialSongMetadataResult {
  metadata: OfficialSongMetadata | null;
  loading: boolean;
  refresh: () => void;
}

/**
 * Loads officially verified song metadata for the active track with instant
 * cache hydration, stale-response protection across rapid song switches, and
 * manual refresh for incomplete metadata.
 */
export function useOfficialSongMetadata(
  query: SongMetadataQuery | null,
): UseOfficialSongMetadataResult {
  const [metadata, setMetadata] = useState<OfficialSongMetadata | null>(() =>
    query ? officialSongMetadataService.peek(query) : null,
  );
  const [loading, setLoading] = useState<boolean>(false);
  const [refreshTick, setRefreshTick] = useState(0);
  const requestIdRef = useRef(0);

  const trackId = query?.trackId ?? '';
  const title = query?.title ?? '';
  const artist = query?.artist ?? '';
  const album = query?.album ?? null;
  const language = query?.language ?? null;
  const durationSec = query?.durationSec ?? null;
  const isrc = query?.isrc ?? null;
  const releaseVersion = query?.releaseVersion ?? null;

  useEffect(() => {
    if (!trackId || !title.trim()) {
      setMetadata(null);
      setLoading(false);
      return;
    }

    const activeQuery: SongMetadataQuery = {
      trackId,
      title,
      artist,
      album,
      language,
      durationSec,
      isrc,
      releaseVersion,
    };

    const forceRefresh = refreshTick > 0;
    const reqId = ++requestIdRef.current;

    if (!forceRefresh) {
      const cached = officialSongMetadataService.peek(activeQuery);
      if (cached) {
        setMetadata(cached);
        setLoading(false);
        return;
      }
      setMetadata(null);
    }

    setLoading(true);
    void officialSongMetadataService
      .resolve(activeQuery, { forceRefresh })
      .then((resolved) => {
        if (reqId !== requestIdRef.current) return;
        setMetadata(resolved);
        setLoading(false);
      })
      .catch(() => {
        if (reqId !== requestIdRef.current) return;
        setLoading(false);
      });
  }, [trackId, title, artist, album, language, durationSec, isrc, releaseVersion, refreshTick]);

  // Reset refresh counter when track changes so new tracks use cache normally
  useEffect(() => {
    setRefreshTick(0);
  }, [trackId]);

  const refresh = useCallback(() => {
    if (!trackId) return;
    officialSongMetadataService.invalidate(trackId);
    setRefreshTick((n) => n + 1);
  }, [trackId]);

  return { metadata, loading, refresh };
}
