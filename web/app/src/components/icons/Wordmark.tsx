import '@fontsource/sacramento/latin-400.css';

/** The app's name, "hello", in a flowing monoline script. */
export const APP_NAME = 'hello';

/**
 * Sacramento (SIL Open Font License) is a thin monoline script; a hairline
 * stroke in the text colour gives it the weight of hand lettering at small sizes.
 */
export function Wordmark({ size = 34, className = '' }: { size?: number; className?: string }) {
  return (
    <span
      className={`inline-block leading-none select-none ${className}`}
      style={{
        fontFamily: "'Sacramento', cursive",
        fontSize: size,
        WebkitTextStroke: `${Math.max(0.4, size / 48).toFixed(2)}px currentColor`,
        letterSpacing: '0.01em',
        // The script's descender-free baseline sits high; nudge it to the row's centre.
        transform: 'translateY(0.06em)',
      }}
    >
      {APP_NAME}
    </span>
  );
}
