import { memo, useCallback, useMemo, useState } from 'react';
import { Menu, MenuHeader, MenuItem, MenuSeparator } from '@/components/Menu';
import { qualityLabel, qualityOptionLabel, setVideoQuality, useVideo } from '@/state/video';

const STANDARD_MENU_TIERS = new Set([360, 480, 720, 1080, 1440, 2160]);

/**
 * Music video quality switcher in the full-screen player:
 * displays only the standard qualities actually offered by the current video
 * (Auto, 360p, 480p, 720p, 1080p, 1440p, 2160p (4K)).
 */
export const VideoQuality = memo(function VideoQuality({ className = '' }: { className?: string }) {
  const heights = useVideo((s) => s.heights);
  const quality = useVideo((s) => s.quality);
  const activeHeight = useVideo((s) => s.activeHeight);
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const close = useCallback(() => setAnchor(null), []);

  const menuHeights = useMemo(() => {
    const standard = heights.filter((h) => STANDARD_MENU_TIERS.has(h));
    return (standard.length ? standard : heights).slice().sort((a, b) => b - a);
  }, [heights]);

  // Nothing to switch between until the renditions are known.
  if (menuHeights.length < 2) return null;

  const selected = quality === 'auto' || !menuHeights.includes(quality) ? activeHeight : quality;
  const label = selected ? qualityLabel(selected) : 'Auto';

  return (
    <>
      <button
        className={`grid h-7 min-w-11 place-items-center overflow-hidden rounded-[8px] bg-white/10 px-2 [backdrop-filter:saturate(1.8)_blur(18px)] [interpolate-size:allow-keywords] [transition:width_0.3s_ease,background-color_0.1s_ease-in,opacity_0.3s_ease] hover:bg-white/20 ${className}`}
        aria-haspopup="menu"
        aria-label={`Video quality: ${quality === 'auto' ? `Auto (${label})` : qualityOptionLabel(selected ?? 0)}`}
        data-video-quality-trigger
        onClick={(event) => setAnchor(event.currentTarget)}
      >
        {/* Keyed on the reading, so each new one melts in over the last. */}
        <span
          key={label}
          className="animate-morph type-[700_11px/14px] tracking-[0.04em] text-white/70 tabular-nums mix-blend-plus-lighter motion-reduce:animate-none"
        >
          {label}
        </span>
      </button>
      {anchor && (
        <Menu anchor={anchor} placement="below-end" onClose={close} label="Video quality">
          <MenuItem
            checked={quality === 'auto'}
            trailing={quality === 'auto' && selected ? qualityLabel(selected) : undefined}
            onSelect={() => (close(), setVideoQuality('auto'))}
          >
            Auto
          </MenuItem>
          <MenuSeparator />
          <MenuHeader>Quality</MenuHeader>
          {menuHeights.map((height) => (
            <MenuItem
              key={height}
              checked={quality !== 'auto' && selected === height}
              trailing={height === 2160 ? '4K' : height === 1440 ? 'QHD' : height === 1080 ? 'Full HD' : height === 720 ? 'HD' : undefined}
              onSelect={() => (close(), setVideoQuality(height))}
            >
              {qualityOptionLabel(height)}
            </MenuItem>
          ))}
        </Menu>
      )}
    </>
  );
});
