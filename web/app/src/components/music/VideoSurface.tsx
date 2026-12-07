import { memo, useLayoutEffect, useRef } from 'react';
import { claimVideoSurface, type VideoFit } from '@/state/video';

/**
 * Hosts the single persistent GPU-composited <video> element (state/video.ts).
 * Memoized with CSS layout/paint containment so opening/closing player controls
 * never remounts the video element or triggers unnecessary repaints.
 */
export const VideoSurface = memo(function VideoSurface({
  fit = 'cover',
  className,
}: {
  fit?: VideoFit;
  className?: string;
}) {
  const host = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => claimVideoSurface(host.current!, fit), [fit]);
  return (
    <div
      ref={host}
      className={className}
      style={{ contain: 'layout paint' }}
      aria-hidden="true"
    />
  );
});
