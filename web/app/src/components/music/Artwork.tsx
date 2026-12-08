import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import { invalidateAlbumArt } from '@/data/artwork/albumArt';
import { artworkCandidates, isYtPlaceholder } from '@/lib/artwork';
import { invalidateDecodedArtwork } from '@/lib/artworkCache';
import { cachedLetterboxCrop, cropTransformStyle, measureLetterboxCrop, type LetterboxCrop } from '@/lib/artworkCrop';

interface ArtworkProps {
  src: string | null;
  /** The CSS pixel width it renders at, so the CDN is asked for a sharp size. */
  displayWidth: number;
  /** width / height. */
  aspect?: number;
  radius?: CSSProperties['borderRadius'];
  className?: string;
  /** Eager for above-the-fold heroes; lazy everywhere else. */
  eager?: boolean;
}

const frame = 'relative isolate w-full overflow-hidden';

/**
 * Fixed-aspect artwork with automatic high-resolution candidate upgrade,
 * baked-in letterbox removal, and fallback.
 * Renders edge-to-edge without black bezels or decorative borders.
 */
export function Artwork({ src, displayWidth, aspect = 1, radius, className, eager }: ArtworkProps) {
  const candidates = useMemo(() => artworkCandidates(src, displayWidth, aspect), [src, displayWidth, aspect]);
  const [index, setIndex] = useState(0);
  const [retry, setRetry] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const [crop, setCrop] = useState<LetterboxCrop | null>(() => cachedLetterboxCrop(candidates[0]));

  const url = candidates[index] ?? null;

  useEffect(() => {
    setIndex(0);
    setRetry(0);
    setLoaded(false);
    setCrop(cachedLetterboxCrop(candidates[0]));
  }, [src, displayWidth, aspect, candidates]);

  const advance = () => {
    if (url) {
      invalidateDecodedArtwork(url);
      invalidateAlbumArt(url);
    }
    if (index + 1 < candidates.length) {
      setLoaded(false);
      setRetry(0);
      setCrop(cachedLetterboxCrop(candidates[index + 1]));
      setIndex((i) => i + 1);
    } else if (retry === 0) {
      // googleusercontent occasionally answers bursts with 429; retry once after a short pause.
      setTimeout(() => setRetry(1), 1500);
    }
  };

  const widthAttr = Math.max(1, Math.round(displayWidth));
  const heightAttr = Math.max(1, Math.round(displayWidth / aspect));

  return (
    <div
      className={`${frame} ${loaded ? '' : 'bg-quinary/40 '}${className ?? ''}`}
      style={{ aspectRatio: String(aspect), borderRadius: radius }}
    >
      {url && (
        <img
          key={`${url}#${retry}`}
          className="absolute inset-0 size-full object-cover opacity-0 transition-opacity duration-250 ease-in data-loaded:opacity-100"
          style={cropTransformStyle(crop, aspect)}
          data-loaded={loaded || undefined}
          src={url}
          width={widthAttr}
          height={heightAttr}
          alt=""
          // googleusercontent throttles hotlinked images (429) by Referer;
          // without one every artwork on a page loads (measured on Artist).
          referrerPolicy="no-referrer"
          loading={eager ? 'eager' : 'lazy'}
          decoding="async"
          draggable={false}
          onLoad={(e) => {
            if (isYtPlaceholder(url, e.currentTarget)) {
              advance();
              return;
            }
            const targetUrl = url;
            void measureLetterboxCrop(targetUrl, e.currentTarget)
              .then((detected) => {
                if (detected) setCrop(detected);
              })
              .catch(() => undefined);
            setLoaded(true);
          }}
          onError={advance}
        />
      )}
    </div>
  );
}
