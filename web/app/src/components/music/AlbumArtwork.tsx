import { useEffect, useRef, useState } from 'react';
import type { AlbumArt } from '@/data/artwork/albumArt';

/**
 * Decoded covers kept alive, newest last: going back to the previous track
 * shows its cover at once instead of decoding a 3000px JPEG again.
 */
const DECODED_LIMIT = 12;
const decoded = new Map<string, HTMLImageElement>();

function decode(url: string): Promise<HTMLImageElement> {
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
    decoded.set(url, image);
    while (decoded.size > DECODED_LIMIT) decoded.delete(decoded.keys().next().value!);
    return image;
  });
}

interface Layer {
  id: number;
  videoId: string;
  url: string;
  source: AlbumArt['source'];
  size: number;
  shown: boolean;
}

const FADE_MS = 450;

/**
 * The now-playing cover, crossfading between tracks (Apple Music's sleeve).
 *
 * - A cover is only put on screen once fully decoded, so it never paints in
 *   halves or flashes at a lower resolution.
 * - On a skip the previous track's cover fades out straight away, whether or
 *   not the next one has arrived: a stale cover is worse than a moment of none.
 * - A better copy for the same track (YouTube's, then Apple's master) fades in
 *   over the one showing, so the upgrade doesn't flicker.
 * - A cover that fails to load falls back to [fallback].
 */
export function AlbumArtwork({
  videoId,
  art,
  fallback,
  className = '',
}: {
  videoId: string;
  art: AlbumArt | null;
  fallback: AlbumArt | null;
  className?: string;
}) {
  const [layers, setLayers] = useState<Layer[]>([]);
  const next = useRef(0);
  const current = useRef(videoId);
  current.current = videoId;
  const shownRef = useRef(layers);
  shownRef.current = layers;

  // A new track: everything on screen belongs to the old one.
  useEffect(() => {
    setLayers((all) => all.map((l) => (l.videoId === videoId ? l : { ...l, shown: false })));
  }, [videoId]);

  useEffect(() => {
    const wanted = art ?? fallback;
    if (!wanted) return;
    let cancelled = false;
    const show = (image: HTMLImageElement, used: AlbumArt) => {
      if (cancelled || current.current !== videoId) return;
      if (shownRef.current.some((l) => l.shown && l.url === used.url && l.videoId === videoId)) return;
      const id = ++next.current;
      setLayers((all) => [...all, { id, videoId, url: used.url, source: used.source, size: image.naturalWidth, shown: true }]);
      // Once the new cover has faded in, the same track's older ones under it go.
      setTimeout(() => setLayers((all) => all.filter((l) => l.id >= id || l.videoId !== videoId)), FADE_MS + 50);
    };
    decode(wanted.url)
      .then((image) => show(image, wanted))
      .catch(() => {
        if (fallback && fallback.url !== wanted.url) return decode(fallback.url).then((image) => show(image, fallback));
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [videoId, art?.url, fallback?.url]); // eslint-disable-line react-hooks/exhaustive-deps

  // Faded-out layers of other tracks leave once their fade is over.
  useEffect(() => {
    if (!layers.some((l) => !l.shown)) return;
    const timer = setTimeout(() => setLayers((all) => all.filter((l) => l.shown)), FADE_MS + 50);
    return () => clearTimeout(timer);
  }, [layers]);

  const top = [...layers].reverse().find((l) => l.shown && l.videoId === videoId);
  return (
    <div
      // Positioned by the caller (the full-screen player lays it over its square); relative on its own.
      className={`overflow-hidden ${/\b(absolute|fixed|sticky)\b/.test(className) ? '' : 'relative '}${className}`}
      data-art-source={top?.source}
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
