import markSvg from '@/assets/logo-mark.svg?raw';

// The Hello Music mark (an M drawn by a jack cable), in currentColor so it
// follows the text colour it sits in. `size` is its height; it's a little narrower.
const markup = markSvg.replace(/width="[\d.]+" height="[\d.]+"/, 'width="100%" height="100%"');

export function LogoMark({ size = 20, className }: { size?: number; className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={className}
      style={{ display: 'inline-flex', width: (size * 177.49) / 198.91, height: size }}
      dangerouslySetInnerHTML={{ __html: markup }}
    />
  );
}
