import { useQuery } from '@tanstack/react-query';
import { artKey, fallbackArt, lookupAlbumArt, type AlbumArt, type ArtQuery } from './albumArt';

/**
 * The cover to show for the playing track: YouTube's original at once, then
 * the catalogue's master when the lookup finds one. The answer is keyed by the
 * track, so a lookup that finishes after a skip can never land on the next
 * track's player.
 */
export function useAlbumArt(q: ArtQuery | null): { videoId: string | null; art: AlbumArt | null; fallback: AlbumArt | null; searching: boolean } {
  const query = useQuery({
    queryKey: ['album-art', q ? artKey(q) : ''],
    queryFn: () => lookupAlbumArt(q!),
    enabled: !!q?.title.trim() && !!q?.artist.trim(),
    staleTime: Infinity,
    gcTime: 60 * 60_000,
    retry: 1,
  });
  const fallback = q ? fallbackArt(q) : null;
  return {
    videoId: q?.videoId ?? null,
    art: query.data ?? fallback,
    fallback,
    searching: query.isFetching,
  };
}
