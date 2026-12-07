import { useEffect, useRef, useState } from 'react';
import { artworkCandidates, isYtPlaceholder } from '@/lib/artwork';

/**
 * Decoded covers kept alive, newest last: returning to a recent track paints
 * immediately without re-decoding a full-resolution cover.
 */
const DECODED_LIMIT = 16;
const decoded = new Map<string, HTMLImageElement>();

function decodeCandidate(url: string): Promise<HTMLImageElement> {
  const kept = decoded.get(url);
  if (kept) {
    decoded.delete(url);
    decoded.set(url, kept);
    return Promise.resolve(kept);
  }
  const image = new Image();
  image.decoding = 'async';
  image.referrerPolicy = 'no-referrer';
  image.src = url;
  return image.decode().then(() => {
    if (isYtPlaceholder(url, image)) {
      throw new Error('YouTube 120x90 placeholder');
    }
    decoded.set(url, image);
    while (decoded.size > DECODED_LIMIT) decoded.delete(decoded.keys().next().value!);
    return image;
  });
}

async function decodeBest(candidates: string[]): Promise<{ image: HTMLImageElement; url: string } | null> {
  for (const url of candidates) {
    try {
      const image = await decodeCandidate(url);
      return { image, url };
    } catch {
      // Advance to the next authentic resolution fallback for the same image
    }
  }
  return null;
}

interface Layer {
  id: number;
  videoId: string;
  url: string;
  size: number;
  shown: boolean;
}

const FADE_MS = 320;

/**
 * Full-resolution cover synchronized strictly to the playing track's canonical
 * `artworkUrl` (never swaps to an independently searched different album cover).
 *
 * - Decodes off-screen before revealing so artwork never flashes half-loaded.
 * - Immediately fades out prior track artwork on song skip so stale covers never linger.
 * - Steps cleanly down authentic same-image fallbacks (`=s0` -> `1200px` -> raw;
 *   `maxresdefault.jpg` -> `sddefault.jpg` -> `hqdefault.jpg`) rejecting YouTube's
 *   120x90 missing-HD placeholder automatically.
 */
export function AlbumArtwork({
  videoId,
  artworkUrl,
  className = '',
}: {
  videoId: string;
  artworkUrl: string | null;
  className?: string;
}) {
  const [layers, setLayers] = useState<Layer[]>([]);
  const next = useRef(0);
  const current = useRef({ videoId, artworkUrl });
  current.current = { videoId, artworkUrl };
  const shownRef = useRef(layers);
  shownRef.current = layers;

  // Immediately clear stale covers whenever the active song changes.
  useEffect(() => {
    setLayers((all) => all.map((l) => (l.videoId === videoId ? l : { ...l, shown: false })));
  }, [videoId]);

  useEffect(() => {
    const candidates = artworkCandidates(artworkUrl);
    if (!candidates.length) {
      setLayers((all) => all.map((l) => ({ ...l, shown: false })));
      return;
    }

    let cancelled = false;
    void decodeBest(candidates).then((result) => {
      if (!result || cancelled) return;
      if (current.current.videoId !== videoId || current.current.artworkUrl !== artworkUrl) return;
      if (shownRef.current.some((l) => l.shown && l.url === result.url && l.videoId === videoId)) return;

      const id = ++next.current;
      setLayers((all) => [...all, { id, videoId, url: result.url, size: result.image.naturalWidth, shown: true }]);
      setTimeout(() => setLayers((all) => all.filter((l) => l.id >= id || l.videoId !== videoId)), FADE_MS + 50);
    });

    return () => {
      cancelled = true;
    };
  }, [videoId, artworkUrl]);

  // Remove faded-out previous track layers after transition finishes.
  useEffect(() => {
    if (!layers.some((l) => !l.shown)) return;
    const timer = setTimeout(() => setLayers((all) => all.filter((l) => l.shown)), FADE_MS + 50);
    return () => clearTimeout(timer);
  }, [layers]);

  const top = [...layers].reverse().find((l) => l.shown && l.videoId === videoId);
  return (
    <div
      className={`overflow-hidden ${/\b(absolute|fixed|sticky)\b/.test(className) ? '' : 'relative '}${className}`}
      data-art-url={top?.url ?? artworkUrl ?? undefined}
      data-art-size={top?.size}
      aria-busy={!top || undefined}
    >
      {layers.map((layer) => (
        <img
          key={layer.id}
          src={layer.url}
          alt=""
          draggable={false}
          referrerPolicy="no-referrer"
          decoding="async"
          className="absolute inset-0 size-full object-cover opacity-0 transition-opacity ease-out [backface-visibility:hidden] [image-rendering:auto] data-shown:opacity-100"
          style={{ transitionDuration: `${FADE_MS}ms` }}
          data-shown={(layer.shown && layer.videoId === videoId) || undefined}
        />
      ))}
    </div>
  );
}
