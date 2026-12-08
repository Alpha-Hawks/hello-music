/**
 * Universal album artwork sizing, resolution upgrade, and fallback utilities.
 *
 * - Google / YouTube Music CDN (`googleusercontent.com`, `ggpht.com`): snaps UI cards
 *   to crisp cached sizes (minimum 226px at high JPEG quality 95) and requests `=s0`
 *   (the original uploaded master, up to 4K) for fullscreen display without artificial upscaling.
 * - YouTube video thumbnails (`i.ytimg.com`, `img.youtube.com`): upgrades low-res
 *   `default.jpg` / `mqdefault.jpg` / `hqdefault.jpg` (including `?sqp=...` cropped URLs)
 *   to `maxresdefault.jpg` -> `sddefault.jpg` -> `hqdefault.jpg` -> original URL, with
 *   120x90 missing-HD placeholder detection.
 * - Apple / iTunes CDN (`mzstatic.com`): delivers right-sized WebP thumbnails for small UI
 *   cards (`160..600px`) and full high-resolution original masters (`3000px+`) for large views.
 */

const SQUARE_SIZES = [120, 226, 544, 1200];
const APPLE_UI_SIZES = [160, 300, 600, 1200, 3000];

const GOOGLE_CDN = /googleusercontent\.com|ggpht\.com/i;
const YTIMG_THUMB = /^https?:\/\/(?:i\d?\.ytimg\.com|img\.youtube\.com)\/vi(?:_webp)?\/([^/?#]+)\/([^/?#]+)(?:\?.*)?$/i;
const APPLE_CDN = /mzstatic\.com/i;
const APPLE_SIZE_SUFFIX = /\/\d+x\d+[a-z]*(?:-\d+)?\.(jpg|png|webp)$/i;

export interface SizedThumbnail {
  url: string;
  width: number;
  height: number;
}

/** Extracts the YouTube video ID from an i.ytimg.com / img.youtube.com thumbnail URL, or null. */
export function ytImgVideoId(url: string): string | null {
  const match = YTIMG_THUMB.exec(url);
  return match?.[1] ?? null;
}

/** Whether [url] comes from YouTube / Google media hosts that can carry baked-in letterboxing. */
export function isYouTubeHostedArtwork(url: string): boolean {
  return GOOGLE_CDN.test(url) || YTIMG_THUMB.test(url);
}

/**
 * Strips any existing Google size parameter (`=w...-h...`, `=s...`) and applies
 * an exact square pixel size. Used by Media Session and small canvas samplers.
 */
export function artworkAtPixels(url: string, px: number, quality = 90): string {
  if (!GOOGLE_CDN.test(url)) {
    if (APPLE_CDN.test(url) && APPLE_SIZE_SUFFIX.test(url)) {
      const snapped = APPLE_UI_SIZES.find((s) => s >= px) ?? 3000;
      const ext = snapped <= 600 ? 'bb.webp' : 'bb-100.jpg';
      return url.replace(APPLE_SIZE_SUFFIX, `/${snapped}x${snapped}${ext}`);
    }
    return url;
  }
  const base = url.replace(/=[^/=]*$/, '');
  return `${base}=w${px}-h${px}-l${quality}-rj`;
}

/**
 * Requests the authentic highest-resolution original cover from the artwork's own host
 * (never swaps to a different track/album and never artificially enlarges).
 */
export function highResArtwork(url: string): string {
  if (GOOGLE_CDN.test(url)) {
    return `${url.replace(/=[^/=]*$/, '')}=s0`;
  }
  const ytId = ytImgVideoId(url);
  if (ytId) {
    return `https://i.ytimg.com/vi/${ytId}/maxresdefault.jpg`;
  }
  if (APPLE_CDN.test(url) && APPLE_SIZE_SUFFIX.test(url)) {
    // Preserve genuine 4K/above-3000 templates (e.g. 3840x3840) when already present.
    const match = url.match(/\/(\d+)x(\d+)[a-z]*(?:-\d+)?\.(jpg|png|webp)$/i);
    if (match && Number(match[1]) > 3000) {
      return url.replace(APPLE_SIZE_SUFFIX, `/${match[1]}x${match[2]}bb-100.jpg`);
    }
    return url.replace(APPLE_SIZE_SUFFIX, '/3000x3000bb-100.jpg');
  }
  return url;
}

/**
 * Asks the artwork CDN for a crisp size matching the rendered CSS pixels.
 * Enforces a minimum 226px floor for UI square covers (`cssPx >= 30`) so small
 * cards and mini-player thumbnails stay sharp on every display density without
 * downloading 4K masters for tiny thumbnails.
 */
export function sizedArtwork(url: string, cssPx: number, aspect = 1): string {
  const dpr = Math.min(typeof window === 'undefined' ? 2 : window.devicePixelRatio || 1, 3);
  if (GOOGLE_CDN.test(url)) {
    if (Math.abs(aspect - 1) > 0.01) return url;
    const floor = cssPx >= 30 ? 226 : cssPx;
    const needed = Math.max(floor, cssPx * dpr);
    const size = SQUARE_SIZES.find((s) => s >= needed) ?? SQUARE_SIZES[SQUARE_SIZES.length - 1]!;
    return artworkAtPixels(url, size, 95);
  }
  const ytId = ytImgVideoId(url);
  if (ytId) {
    return cssPx >= 80
      ? `https://i.ytimg.com/vi/${ytId}/maxresdefault.jpg`
      : `https://i.ytimg.com/vi/${ytId}/sddefault.jpg`;
  }
  if (APPLE_CDN.test(url) && APPLE_SIZE_SUFFIX.test(url)) {
    if (cssPx >= 300) return highResArtwork(url);
    const needed = Math.max(160, cssPx * dpr);
    const size = APPLE_UI_SIZES.find((s) => s >= needed) ?? 600;
    const suffix = size <= 600 ? `${size}x${size}bb.webp` : `${size}x${size}bb-100.jpg`;
    return url.replace(APPLE_SIZE_SUFFIX, `/${suffix}`);
  }
  return url;
}

/**
 * A lightweight ~226px preview URL for progressive loading while a 4K/master
 * asset downloads in the background. Returns null when no separate preview exists.
 */
export function previewArtwork(url: string | null | undefined): string | null {
  if (!url) return null;
  const full = highResArtwork(url);
  if (GOOGLE_CDN.test(url)) {
    const preview = artworkAtPixels(url, 226, 90);
    return preview !== full ? preview : null;
  }
  if (APPLE_CDN.test(url) && APPLE_SIZE_SUFFIX.test(url)) {
    const preview = url.replace(APPLE_SIZE_SUFFIX, '/300x300bb.webp');
    return preview !== full ? preview : null;
  }
  const ytId = ytImgVideoId(url);
  if (ytId) {
    const preview = `https://i.ytimg.com/vi/${ytId}/mqdefault.jpg`;
    return preview !== full ? preview : null;
  }
  return null;
}

/**
 * Ordered deduplicated fallback chain for displaying an artwork URL at crisp quality.
 * When `cssPx` is omitted, prioritizes the authentic full-resolution original (`highResArtwork`).
 */
export function artworkCandidates(url: string | null | undefined, cssPx?: number, aspect = 1): string[] {
  if (!url) return [];
  const list: string[] = [];
  const push = (candidate: string | null | undefined) => {
    if (candidate && !list.includes(candidate)) list.push(candidate);
  };

  const ytId = ytImgVideoId(url);
  if (ytId) {
    push(`https://i.ytimg.com/vi/${ytId}/maxresdefault.jpg`);
    push(`https://i.ytimg.com/vi/${ytId}/sddefault.jpg`);
    push(`https://i.ytimg.com/vi/${ytId}/hqdefault.jpg`);
    push(url);
    return list;
  }

  if (GOOGLE_CDN.test(url)) {
    if (cssPx === undefined) {
      push(highResArtwork(url));
      push(artworkAtPixels(url, 1200, 95));
      push(url);
    } else {
      push(sizedArtwork(url, cssPx, aspect));
      push(url);
    }
    return list;
  }

  if (APPLE_CDN.test(url) && APPLE_SIZE_SUFFIX.test(url)) {
    if (cssPx === undefined) {
      push(highResArtwork(url));
      push(url.replace(APPLE_SIZE_SUFFIX, '/3000x3000bb-100.jpg'));
      push(url.replace(APPLE_SIZE_SUFFIX, '/1200x1200bb-100.jpg'));
      push(url);
    } else {
      push(sizedArtwork(url, cssPx, aspect));
      push(url.replace(APPLE_SIZE_SUFFIX, '/600x600bb-100.jpg'));
      push(url);
    }
    return list;
  }

  push(url);
  return list;
}

/**
 * YouTube serves a 120x90 grey placeholder when `maxresdefault.jpg` or `sddefault.jpg`
 * does not exist for an older video. Detect it so callers immediately advance to the next fallback.
 */
export function isYtPlaceholder(url: string, img: { naturalWidth: number; naturalHeight: number }): boolean {
  if (!/ytimg\.com|img\.youtube\.com/i.test(url)) return false;
  if (!/\/(?:maxresdefault|sddefault)\.jpg(?:\?|$)/i.test(url)) return false;
  return img.naturalWidth <= 120 && img.naturalHeight <= 90;
}

/**
 * Chooses the highest-quality authentic cover from a track's available thumbnail URLs.
 * Prefers square Google/YouTube Music album covers (clean 1:1 art without video letterboxing)
 * over low-resolution `i.ytimg.com` frames, then picks the largest pixel area.
 */
export function bestTrackArtwork(
  primary: string | null | undefined,
  thumbnails: readonly SizedThumbnail[] = [],
): string | null {
  const candidates: SizedThumbnail[] = [];
  const seen = new Set<string>();

  if (primary) {
    const isGoogle = GOOGLE_CDN.test(primary);
    const dimMatch = primary.match(/=w(\d+)-h(\d+)/);
    const w = dimMatch ? Number(dimMatch[1]) : isGoogle ? 544 : 480;
    const h = dimMatch ? Number(dimMatch[2]) : isGoogle ? 544 : 360;
    const primaryIsSquareGoogle = isGoogle && Math.abs(w / h - 1) <= 0.12;
    // Preserve the song's exact original square cover identity whenever already present
    // (resolution is upgraded on its own host via highResArtwork/sizedArtwork without swapping covers).
    if (primaryIsSquareGoogle || APPLE_CDN.test(primary)) {
      return primary;
    }
    seen.add(primary);
    candidates.push({ url: primary, width: w, height: h });
  }

  for (const t of thumbnails) {
    if (!t?.url || seen.has(t.url)) continue;
    seen.add(t.url);
    candidates.push(t);
  }

  if (!candidates.length) return null;

  const isSquareGoogle = (t: SizedThumbnail) => {
    if (!GOOGLE_CDN.test(t.url)) return false;
    if (!t.width || !t.height) return true;
    return Math.abs(t.width / t.height - 1) <= 0.12;
  };

  candidates.sort((a, b) => {
    const aGoogle = isSquareGoogle(a) ? 1 : 0;
    const bGoogle = isSquareGoogle(b) ? 1 : 0;
    if (aGoogle !== bGoogle) return bGoogle - aGoogle;
    return b.width * b.height - a.width * a.height;
  });

  return candidates[0]!.url;
}
