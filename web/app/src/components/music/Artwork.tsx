import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import { isTauriDesktop } from '@/desktop/tauriClient';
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
/** Retries after every candidate failed: googleusercontent answers bursts (a whole Home page) with 429. */
const RETRY_DELAYS_MS = [1500, 4000, 9000, 20000];

/** The same image through the desktop app's in-process proxy, which isn't throttled like the WebView. */
function desktopProxied(url: string): string {
  return `http://hmproxy.localhost/proxy/${encodeURIComponent(url)}`;
}

export function Artwork({ src, displayWidth, aspect = 1, radius, className, eager }: ArtworkProps) {
  const candidates = useMemo(() => {
    const direct = artworkCandidates(src, displayWidth, aspect);
    // Inside the Windows app, a failed direct load gets a second chance through the proxy.
    return isTauriDesktop() ? [...direct, ...direct.map(desktopProxied)] : direct;
  }, [src, displayWidth, aspect]);
  const [index, setIndex] = useState(0);
  const [retry, setRetry] = useState(0);
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const [crop, setCrop] = useState<LetterboxCrop | null>(() => cachedLetterboxCrop(candidates[0]));

  const url = candidates[index] ?? null;
  const imgKey = url ? `${url}#${retry}` : null;
  // Tied to the exact element that loaded, so a stale flag never hides (or shows) a new image.
  const loaded = imgKey !== null && loadedKey === imgKey;

  useEffect(() => {
    setIndex(0);
    setRetry(0);
    setCrop(cachedLetterboxCrop(candidates[0]));
  }, [candidates]);

  const advance = () => {
    if (url) {
      invalidateDecodedArtwork(url);
    }
    if (index + 1 < candidates.length) {
      setCrop(cachedLetterboxCrop(candidates[index + 1]));
      setIndex((i) => i + 1);
    } else if (retry < RETRY_DELAYS_MS.length) {
      // Start the chain again after a pause, longer each time.
      const delay = RETRY_DELAYS_MS[retry]!;
      setTimeout(() => {
        setIndex(0);
        setRetry((r) => r + 1);
      }, delay);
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
          key={imgKey}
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
            setLoadedKey(imgKey);
          }}
          onError={advance}
        />
      )}
    </div>
  );
}
