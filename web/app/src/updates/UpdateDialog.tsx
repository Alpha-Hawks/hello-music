import { ChevronDown, CircleCheck, LoaderCircle, Sparkles, X } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { LogoMark } from '@/components/icons/LogoMark';
import { useAppUpdate } from './useAppUpdate';

/** Features shown before "Explore What's New" opens the rest. */
const COLLAPSED_FEATURES = 3;
const EXIT_MS = 160;

const glass = {
  background: 'linear-gradient(180deg, rgba(48,48,52,0.78) 0%, rgba(24,24,26,0.88) 100%)',
  backdropFilter: 'blur(40px) saturate(180%)',
  WebkitBackdropFilter: 'blur(40px) saturate(180%)',
  boxShadow:
    'inset 0 1px 0 rgba(255,255,255,0.14), 0 0 0 0.5px rgba(255,255,255,0.16), 0 30px 80px rgba(0,0,0,0.55)',
} as const;

const secondaryButton =
  'inline-flex h-11 w-full items-center justify-center gap-1.5 rounded-pill type-[600_14px/18px] transition-[background-color,transform] duration-150 active:scale-[0.98] disabled:opacity-50';

/**
 * The "new update" popup: dark glass over a dimmed app, the release's own
 * title and feature list (nothing here is written per release), and the
 * three choices. A mandatory release can't be closed or put off.
 */
export function UpdateDialog() {
  const { offer, open, phase, error, remindLater, dismiss, updateNow } = useAppUpdate();
  const [expanded, setExpanded] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const primary = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const bodyId = useId();

  const mandatory = offer?.mandatory ?? false;
  const busy = phase === 'preparing' || phase === 'reloading';
  const visible = open && !!offer;

  // Another version on screen starts collapsed.
  useEffect(() => setExpanded(false), [offer?.version]);
  useEffect(() => {
    if (visible) primary.current?.focus();
  }, [visible]);

  /** Plays the exit, then [action] (which closes the popup in the store). */
  const leave = (action: () => void) => {
    if (mandatory || leaving) return;
    setLeaving(true);
    const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    setTimeout(() => {
      action();
      setLeaving(false);
    }, reduced ? 0 : EXIT_MS);
  };

  useEffect(() => {
    if (!visible) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !mandatory && !busy) leave(remindLater);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  if (!visible || !offer) return null;

  const features = expanded ? offer.features : offer.features.slice(0, COLLAPSED_FEATURES);
  const hidden = offer.features.length - features.length;
  const showDescription = !!offer.description && (expanded || offer.features.length === 0);

  let primaryLabel = 'Update Now';
  if (phase === 'preparing') primaryLabel = 'Getting it ready…';
  else if (phase === 'reloading') primaryLabel = 'Restarting…';
  else if (phase === 'failed') primaryLabel = 'Try Again';

  return createPortal(
    <div
      className={`fixed inset-0 z-(--z-modal) grid animate-fade place-items-center bg-[#0000008c] p-4 transition-opacity duration-150 [backdrop-filter:blur(6px)] ${leaving ? 'opacity-0' : ''}`}
      onPointerDown={(e) => e.target === e.currentTarget && !busy && leave(remindLater)}
    >
      <section
        role={mandatory ? 'alertdialog' : 'dialog'}
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={bodyId}
        className={`relative flex max-h-[calc(100dvh-32px)] w-[min(400px,100%)] animate-zoom flex-col overflow-hidden rounded-[28px] text-white transition-[opacity,transform] duration-150 ${leaving ? 'scale-[0.96] opacity-0' : ''}`}
        style={glass}
      >
        {/* The key colour, as light falling in from the top edge. */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 h-44 bg-[radial-gradient(120%_100%_at_50%_0%,rgba(250,35,59,0.38),transparent_70%)]"
        />

        <div className="relative overflow-y-auto px-6 pt-6 pb-5">
          <header className="flex items-center gap-3.5 pr-8">
            <div className="grid size-[52px] shrink-0 place-items-center rounded-[16px] bg-[linear-gradient(145deg,#ff5a6e,#c4001a)] shadow-[0_8px_24px_rgba(250,35,59,0.45),inset_0_1px_0_rgba(255,255,255,0.35)]">
              <LogoMark size={28} className="text-white" />
            </div>
            <div className="min-w-0">
              <p className="type-[700_11px/14px] tracking-[0.14em] text-[#ff8d9a] uppercase">
                {mandatory ? 'Update required' : 'New update available'}
              </p>
              <p className="mt-0.5 type-[700_26px/30px] tracking-[-0.01em]">v{offer.version}</p>
            </div>
          </header>
          {!mandatory && (
            <button
              className="absolute top-5 right-5 grid size-[30px] place-items-center rounded-full bg-[#ffffff1a] text-[#ffffffb3] transition-colors hover:bg-[#ffffff2e] hover:text-white disabled:opacity-40"
              aria-label="Close"
              disabled={busy}
              onClick={() => leave(dismiss)}
            >
              <X size={16} strokeWidth={2.4} />
            </button>
          )}

          <h2 id={titleId} className="mt-5 type-[700_20px/26px]">
            {offer.title}
          </h2>
          <p id={bodyId} className="mt-1.5 type-[400_15px/21px] text-[#ffffffb3]">
            {mandatory
              ? 'This version is needed to keep Hello Music working. It only takes a moment.'
              : 'Your music experience just got better!'}
          </p>

          {(features.length > 0 || showDescription) && (
            <div className="mt-5 rounded-[18px] border border-[#ffffff14] bg-[#ffffff0d] p-4">
              <p className="flex items-center gap-1.5 type-[700_11px/14px] tracking-[0.12em] text-[#ffffff8c] uppercase">
                <Sparkles size={12} strokeWidth={2.4} />
                What’s new
              </p>
              {features.length > 0 && (
                <ul className="mt-3 space-y-2.5">
                  {features.map((feature, i) => (
                    <li key={`${i}-${feature}`} className="flex gap-2.5 type-[400_14px/20px] text-[#ffffffe6]">
                      <CircleCheck size={18} strokeWidth={2.2} className="mt-px shrink-0 text-[#ff5a6e]" />
                      <span className="min-w-0 break-words">{feature}</span>
                    </li>
                  ))}
                </ul>
              )}
              {hidden > 0 && <p className="mt-2.5 pl-[28px] type-[500_13px/18px] text-[#ffffff80]">+{hidden} more</p>}
              {showDescription && (
                <p
                  className={`type-[400_13.5px/20px] whitespace-pre-line text-[#ffffffb3] ${features.length > 0 ? 'mt-3 border-t border-[#ffffff14] pt-3' : 'mt-3'}`}
                >
                  {offer.description}
                </p>
              )}
            </div>
          )}

          {phase === 'failed' && error && (
            <p role="alert" className="mt-4 type-[500_13px/18px] text-[#ff8d9a]">
              {error}
            </p>
          )}

          <div className="mt-6 flex flex-col gap-2.5">
            <button
              ref={primary}
              className="inline-flex h-12 w-full items-center justify-center gap-2 rounded-pill bg-[linear-gradient(180deg,#ff4d62,#dd0f29)] type-[600_15px/20px] text-white shadow-[0_10px_30px_rgba(250,35,59,0.4),inset_0_1px_0_rgba(255,255,255,0.25)] transition-[filter,transform] duration-150 hover:brightness-110 active:scale-[0.98] disabled:cursor-progress disabled:brightness-90"
              disabled={busy}
              onClick={() => void updateNow()}
            >
              {busy && <LoaderCircle size={18} className="animate-spin" />}
              {primaryLabel}
            </button>
            <button
              className={`${secondaryButton} border border-[#ffffff1a] bg-[#ffffff14] text-white hover:bg-[#ffffff22]`}
              aria-expanded={expanded}
              onClick={() => setExpanded((on) => !on)}
            >
              {expanded ? 'Show Less' : 'Explore What’s New'}
              <ChevronDown size={16} strokeWidth={2.4} className={`transition-transform duration-200 ${expanded ? 'rotate-180' : ''}`} />
            </button>
            {!mandatory && (
              <button
                className={`${secondaryButton} text-[#ffffffbf] hover:bg-[#ffffff0f] hover:text-white`}
                disabled={busy}
                onClick={() => leave(remindLater)}
              >
                Remind Me Later
              </button>
            )}
          </div>

          <p className="mt-4 text-center type-[400_12px/16px] text-[#ffffff73]">
            Your library, settings and queue stay as they are.
          </p>
        </div>
      </section>
    </div>,
    document.body,
  );
}
