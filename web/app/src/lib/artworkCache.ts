import { artworkCandidates, isYtPlaceholder, previewArtwork, sizedArtwork } from './artwork';

/**
 * Decoded artwork image cache shared by AlbumArtwork and queue preloading so
 * skipping to the next track paints immediately without flashing or re-decoding.
 */
const DECODED_LIMIT = 24;
const decoded = new Map<string, HTMLImageElement>();
const inflight = new Map<string, Promise<HTMLImageElement>>();

export function getDecodedArtwork(url: string): HTMLImageElement | null {
  const kept = decoded.get(url);
  if (!kept) return null;
  decoded.delete(url);
  decoded.set(url, kept);
  return kept;
}

export function invalidateDecodedArtwork(url: string): void {
  decoded.delete(url);
}

export function decodeArtworkCandidate(url: string): Promise<HTMLImageElement> {
  const kept = getDecodedArtwork(url);
  if (kept) return Promise.resolve(kept);

  const running = inflight.get(url);
  if (running) return running;

  const image = new Image();
  image.decoding = 'async';
  image.referrerPolicy = 'no-referrer';
  image.src = url;

  const promise = image
    .decode()
    .then(() => {
      if (isYtPlaceholder(url, image)) {
        throw new Error('YouTube 120x90 placeholder');
      }
      decoded.set(url, image);
      while (decoded.size > DECODED_LIMIT) {
        decoded.delete(decoded.keys().next().value!);
      }
      return image;
    })
    .finally(() => {
      inflight.delete(url);
    });

  inflight.set(url, promise);
  return promise;
}

export async function decodeBestArtwork(
  candidates: readonly string[],
): Promise<{ image: HTMLImageElement; url: string } | null> {
  for (const url of candidates) {
    try {
      const image = await decodeArtworkCandidate(url);
      return { image, url };
    } catch {
      // Advance to the next authentic resolution fallback for the same image.
    }
  }
  return null;
}

/**
 * Preloads the thumbnail and full-resolution cover for an upcoming track in the background
 * so song transitions happen without flicker or black flashes.
 */
export function preloadArtworkUrl(url: string | null | undefined): void {
  if (!url || typeof Image === 'undefined') return;
  const thumb = sizedArtwork(url, 226);
  void decodeArtworkCandidate(thumb).catch(() => undefined);

  const preview = previewArtwork(url);
  if (preview && preview !== thumb) {
    void decodeArtworkCandidate(preview).catch(() => undefined);
  }

  const fullCandidates = artworkCandidates(url);
  if (fullCandidates.length) {
    void decodeBestArtwork(fullCandidates).catch(() => undefined);
  }
}
