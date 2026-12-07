import { DynamicAlbumBackground } from '@/components/DynamicAlbumBackground';

export { DynamicAlbumBackground };

/**
 * Compatibility wrapper delegating to [DynamicAlbumBackground].
 */
export function MeshBackdrop({ artworkUrl, playing: _playing }: { artworkUrl: string | null; playing: boolean }) {
  return <DynamicAlbumBackground artworkUrl={artworkUrl} variant="fullscreen" />;
}
