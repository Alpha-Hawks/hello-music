import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import { artworkCandidates, isYtPlaceholder } from '@/lib/artwork';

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

const frame = 'relative isolate w-full overflow-hidden bg-joe artwork-stroke';

/**
 * Fixed-aspect artwork with automatic high-resolution candidate upgrade and fallback.
 * Upgrades low-res Google/YouTube Music thumbnails and `i.ytimg.com` video thumbnails
 * while preserving the exact artwork identity and 1:1 aspect ratio.
 */
export function Artwork({ src, displayWidth, aspect = 1, radius, className, eager }: ArtworkProps) {
  const candidates = useMemo(() => artworkCandidates(src, displayWidth, aspect), [src, displayWidth, aspect]);
  const [index, setIndex] = useState(0);
  const [retry, setRetry] = useState(0);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    setIndex(0);
    setRetry(0);
    setLoaded(false);
  }, [src, displayWidth, aspect]);

  const url = candidates[index] ?? null;

  const advance = () => {
    if (index + 1 < candidates.length) {
      setLoaded(false);
      setRetry(0);
      setIndex((i) => i + 1);
    } else if (retry === 0) {
      // googleusercontent occasionally answers bursts with 429; retry once after a short pause.
      setTimeout(() => setRetry(1), 1500);
    }
  };

  return (
    <div
      className={className ? `${frame} ${className}` : frame}
      style={{ aspectRatio: String(aspect), borderRadius: radius }}
    >
      {url && (
        <img
          key={`${url}#${retry}`}
          className="absolute inset-0 size-full object-cover opacity-0 transition-opacity duration-250 ease-in data-loaded:opacity-100"
          data-loaded={loaded || undefined}
          src={url}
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
            setLoaded(true);
          }}
          onError={advance}
        />
      )}
    </div>
  );
}
