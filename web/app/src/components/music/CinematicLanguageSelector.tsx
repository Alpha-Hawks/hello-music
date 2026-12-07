import { Globe, Play, Sparkles, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import {
  actorDisplayUrl,
  actorSrcSet,
  CINEMATIC_LANGUAGES,
  getCinematicLanguage,
  type ActorPortrait,
  type CinematicLanguageId,
} from '@/data/languageActors';
import { useLanguage } from '@/state/language';

export interface CinematicLanguageSelectorProps {
  open: boolean;
  onClose: () => void;
}

const preloadedUrls = new Set<string>();

function preloadActors(actors: readonly ActorPortrait[]) {
  if (typeof Image === 'undefined') return;
  for (const actor of actors) {
    const url = actorDisplayUrl(actor);
    if (preloadedUrls.has(url)) continue;
    preloadedUrls.add(url);
    const img = new Image();
    img.decoding = 'async';
    img.referrerPolicy = 'no-referrer';
    img.src = url;
  }
}

/**
 * Responsive actor image with automatic fallback to original Wikimedia source
 * if a resized thumbnail fails, preserving face-centered cropping (`object-cover`).
 */
function ActorImage({
  actor,
  eager,
  sizes,
  className = '',
}: {
  actor: ActorPortrait;
  eager: boolean;
  sizes: string;
  className?: string;
}) {
  const [useOriginal, setUseOriginal] = useState(false);

  useEffect(() => {
    setUseOriginal(false);
  }, [actor.originalUrl]);

  const src = useOriginal ? actor.originalUrl : actorDisplayUrl(actor);
  const srcSet = useOriginal ? undefined : actorSrcSet(actor);

  return (
    <img
      src={src}
      srcSet={srcSet}
      sizes={sizes}
      alt={actor.name}
      loading={eager ? 'eager' : 'lazy'}
      decoding="async"
      referrerPolicy="no-referrer"
      draggable={false}
      onError={() => {
        if (!useOriginal && src !== actor.originalUrl) setUseOriginal(true);
      }}
      className={`size-full object-cover ${className}`}
      style={{ objectPosition: actor.objectPosition }}
    />
  );
}

/**
 * Pyramidal layered layout slots for 4 or 5 actors on the central cinematic stage:
 * center lead actor stands tallest in front, flanking pairs step slightly back in depth.
 */
function ensembleSlotStyle(index: number, count: number): {
  slotClass: string;
  depthFactor: number;
} {
  // Center-first visual ordering: slot 0 = center hero, 1 = inner-left, 2 = inner-right, 3 = outer-left, 4 = outer-right
  const slots5 = [
    { slotClass: 'z-30 left-1/2 -translate-x-1/2 bottom-0 w-[clamp(170px,22vw,290px)] h-[94%]', depthFactor: 1.0 },
    { slotClass: 'z-20 left-[29%] -translate-x-1/2 bottom-0 w-[clamp(145px,18vw,245px)] h-[84%] max-sm:left-[24%]', depthFactor: 0.65 },
    { slotClass: 'z-20 left-[71%] -translate-x-1/2 bottom-0 w-[clamp(145px,18vw,245px)] h-[84%] max-sm:left-[76%]', depthFactor: 0.65 },
    { slotClass: 'z-10 left-[12%] -translate-x-1/2 bottom-0 w-[clamp(130px,15vw,210px)] h-[72%] max-md:hidden', depthFactor: 0.35 },
    { slotClass: 'z-10 left-[88%] -translate-x-1/2 bottom-0 w-[clamp(130px,15vw,210px)] h-[72%] max-md:hidden', depthFactor: 0.35 },
  ];
  const slots4 = [
    { slotClass: 'z-30 left-[41%] -translate-x-1/2 bottom-0 w-[clamp(165px,21vw,280px)] h-[92%] max-sm:left-[38%]', depthFactor: 1.0 },
    { slotClass: 'z-25 left-[61%] -translate-x-1/2 bottom-0 w-[clamp(160px,20vw,268px)] h-[88%] max-sm:left-[64%]', depthFactor: 0.85 },
    { slotClass: 'z-15 left-[20%] -translate-x-1/2 bottom-0 w-[clamp(140px,17vw,230px)] h-[76%] max-sm:hidden', depthFactor: 0.45 },
    { slotClass: 'z-15 left-[80%] -translate-x-1/2 bottom-0 w-[clamp(140px,17vw,230px)] h-[76%] max-sm:hidden', depthFactor: 0.45 },
  ];
  const list = count >= 5 ? slots5 : slots4;
  return list[index] ?? slots5[0]!;
}

/**
 * Full-width cinematic actor-based music language selector.
 * One selected language is illuminated in vivid color and expands into focus while
 * all other language ensembles smoothly fade into dramatic dark shadow.
 */
export function CinematicLanguageSelector({ open, onClose }: CinematicLanguageSelectorProps) {
  const storedSelected = useLanguage((s) => s.selected);
  const selectLanguage = useLanguage((s) => s.selectLanguage);
  const setMultiSelect = useLanguage((s) => s.setMultiSelect);
  const resetToAll = useLanguage((s) => s.resetToAll);

  const initialLang: CinematicLanguageId = useMemo(() => {
    const firstSpecific = storedSelected.find((l) => l !== 'all');
    return (firstSpecific as CinematicLanguageId | undefined) ?? 'telugu';
  }, [storedSelected]);

  const [activeId, setActiveId] = useState<CinematicLanguageId>(initialLang);
  const stageRef = useRef<HTMLDivElement>(null);
  const closeBtnRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (open) {
      setActiveId(initialLang);
      closeBtnRef.current?.focus({ preventScroll: true });
    }
  }, [open, initialLang]);

  const activeShowcase = useMemo(() => getCinematicLanguage(activeId), [activeId]);

  // Preload active language portraits immediately and warm adjacent languages softly
  useEffect(() => {
    if (!open) return;
    preloadActors(activeShowcase.actors);
  }, [open, activeShowcase]);

  // Keyboard navigation: Escape to close, Left/Right arrows to glide across languages
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
        return;
      }
      if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
        e.preventDefault();
        const idx = CINEMATIC_LANGUAGES.findIndex((l) => l.id === activeId);
        const delta = e.key === 'ArrowRight' ? 1 : -1;
        const next = CINEMATIC_LANGUAGES[(idx + delta + CINEMATIC_LANGUAGES.length) % CINEMATIC_LANGUAGES.length]!;
        setActiveId(next.id);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, activeId, onClose]);

  const handlePointerMove = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    const el = stageRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const nx = ((e.clientX - rect.left) / Math.max(1, rect.width) - 0.5) * 2;
    const ny = ((e.clientY - rect.top) / Math.max(1, rect.height) - 0.5) * 2;
    el.style.setProperty('--cls-px', `${(nx * 10).toFixed(2)}px`);
    el.style.setProperty('--cls-py', `${(ny * 6).toFixed(2)}px`);
  }, []);

  const handlePointerLeave = useCallback(() => {
    const el = stageRef.current;
    if (!el) return;
    el.style.setProperty('--cls-px', '0px');
    el.style.setProperty('--cls-py', '0px');
  }, []);

  const handleConfirmListen = () => {
    setMultiSelect(false);
    selectLanguage(activeShowcase.id);
    onClose();
  };

  const handleAllLanguages = () => {
    resetToAll();
    onClose();
  };

  if (!open) return null;

  return (
    <div
      ref={stageRef}
      role="dialog"
      aria-modal="true"
      aria-label="Explore Music Languages"
      data-cinematic-language-selector
      data-active-language={activeShowcase.id}
      onPointerMove={handlePointerMove}
      onPointerLeave={handlePointerLeave}
      className="fixed inset-0 z-[calc(var(--z-contextual-menus)-1)] flex flex-col overflow-x-hidden overflow-y-auto bg-[#040407] text-white animate-fade-in"
      style={
        {
          '--cls-px': '0px',
          '--cls-py': '0px',
          '--cls-spot': activeShowcase.spotlightRgb,
          '--cls-sec': activeShowcase.secondaryRgb,
        } as CSSProperties
      }
    >
      {/* Dynamic dark cinematic spotlight backdrop behind the illuminated ensemble */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 -z-1 transition-[background] duration-700 ease-out"
        style={{
          background: `
            radial-gradient(ellipse 68% 54% at 50% 24%, rgb(${activeShowcase.spotlightRgb} / 0.34) 0%, rgb(${activeShowcase.secondaryRgb} / 0.14) 44%, transparent 74%),
            radial-gradient(ellipse 52% 42% at 50% 68%, rgb(${activeShowcase.secondaryRgb} / 0.16) 0%, transparent 70%),
            linear-gradient(180deg, #07070c 0%, #030306 58%, #020204 100%)
          `,
        }}
      />

      {/* Top header bar */}
      <header className="relative z-20 flex items-center justify-between px-6 pt-5 pb-2 max-sm:px-4 max-sm:pt-4">
        <div className="flex items-center gap-2.5">
          <span className="grid size-8 place-items-center rounded-full border border-white/15 bg-white/8 text-white/90 [backdrop-filter:blur(16px)]">
            <Sparkles size={15} />
          </span>
          <div className="flex flex-col">
            <span className="type-[700_14px/18px] tracking-[0.02em] text-white">Explore Languages</span>
            <span className="type-[500_11px/14px] text-white/55">Select a music language to tune your Home discovery</span>
          </div>
        </div>

        <button
          ref={closeBtnRef}
          type="button"
          aria-label="Close language explorer"
          onClick={onClose}
          className="grid size-9 place-items-center rounded-full border border-white/15 bg-white/10 text-white/85 [backdrop-filter:blur(18px)] transition-[background-color,color,transform] duration-150 hover:bg-white/20 hover:text-white active:scale-95"
        >
          <X size={18} />
        </button>
      </header>

      {/* Center hero ensemble stage: layered multi-actor spotlight composition */}
      <div className="relative flex min-h-[clamp(270px,42vh,440px)] flex-1 flex-col items-center justify-end overflow-hidden px-6 pt-2 max-sm:min-h-[250px] max-sm:px-4">
        {/* Soft overhead beam spotlight */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute top-0 left-1/2 h-[82%] w-[min(920px,96vw)] -translate-x-1/2 blur-[48px] transition-[background] duration-700"
          style={{
            background: `radial-gradient(ellipse 58% 64% at 50% 34%, rgb(${activeShowcase.spotlightRgb} / 0.42) 0%, transparent 72%)`,
          }}
        />

        {/* Layered actor portraits with parallax depth and dark bottom cinema mask */}
        <div
          key={`ensemble-${activeShowcase.id}`}
          data-hero-ensemble={activeShowcase.id}
          className="cls-ensemble-in relative h-[clamp(230px,36vh,390px)] w-[min(1080px,100%)] overflow-hidden [mask-image:linear-gradient(180deg,transparent_0%,black_10%,black_74%,transparent_100%)]"
        >
          {activeShowcase.actors.map((actor, idx) => {
            const { slotClass, depthFactor } = ensembleSlotStyle(idx, activeShowcase.actors.length);
            return (
              <div
                key={actor.name}
                className={`absolute overflow-hidden rounded-t-[28px] transition-transform duration-300 ease-out ${slotClass}`}
                style={{
                  transform: `translate3d(calc(var(--cls-px) * ${depthFactor}), calc(var(--cls-py) * ${depthFactor}), 0)`,
                  maskImage: 'radial-gradient(ellipse 76% 86% at 50% 42%, black 52%, transparent 100%)',
                  WebkitMaskImage: 'radial-gradient(ellipse 76% 86% at 50% 42%, black 52%, transparent 100%)',
                }}
              >
                <div className="cls-ken-burns size-full">
                  <ActorImage
                    actor={actor}
                    eager
                    sizes="(max-width: 640px) 45vw, (max-width: 1024px) 26vw, 320px"
                    className="brightness-105 contrast-105 saturate-108"
                  />
                </div>
                {/* Subtle rim light matching active language spotlight */}
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0"
                  style={{
                    background: `linear-gradient(180deg, rgb(${activeShowcase.spotlightRgb} / 0.14) 0%, transparent 32%, rgb(4 4 7 / 0.85) 100%)`,
                  }}
                />
              </div>
            );
          })}
        </div>

        {/* Animated language headline, native script, and actor roster */}
        <div
          key={`title-${activeShowcase.id}`}
          className="cls-title-reveal relative z-30 -mt-12 flex flex-col items-center text-center max-sm:-mt-8"
        >
          <span
            className="mb-1 inline-flex items-center rounded-full border border-white/15 bg-white/8 px-3 py-0.5 type-[700_12px/16px] tracking-[0.12em] uppercase text-white/90 [backdrop-filter:blur(16px)]"
            style={{ boxShadow: `0 0 24px rgb(${activeShowcase.spotlightRgb} / 0.35)` }}
          >
            {activeShowcase.nativeLabel}
          </span>
          <h1 className="type-[700_clamp(30px,4.4vw,52px)/1.08] tracking-[-0.02em] text-white drop-shadow-[0_4px_24px_rgb(0_0_0/0.8)]">
            {activeShowcase.label} Music
          </h1>
          <p className="mt-1.5 max-w-xl type-[500_14px/20px] text-white/70 max-sm:type-[500_12px/16px]">
            {activeShowcase.tagline}
          </p>
          <p className="mt-1 max-w-2xl type-[500_11px/15px] tracking-[0.04em] text-white/45 max-sm:hidden">
            {activeShowcase.actors.map((a) => a.name).join('  ·  ')}
          </p>
        </div>
      </div>

      {/* Full-width 8-language spotlight showcase strip: selected illuminates in color, all others fade to dark shadow */}
      <section
        aria-label="Cinematic Language Showcase"
        className="relative z-20 mx-auto mt-5 w-full max-w-[1440px] px-6 max-sm:mt-4 max-sm:px-3"
      >
        <div
          role="listbox"
          aria-label="Languages"
          className="flex h-[clamp(145px,21vh,210px)] w-full gap-2.5 max-md:h-[152px] max-md:snap-x max-md:snap-mandatory max-md:overflow-x-auto max-md:pb-1 max-md:[scrollbar-width:none] max-md:[&::-webkit-scrollbar]:hidden"
        >
          {CINEMATIC_LANGUAGES.map((lang) => {
            const isSelected = lang.id === activeId;
            const leadActor = lang.actors[0]!;
            const secondActor = lang.actors[1];
            return (
              <button
                key={lang.id}
                type="button"
                role="option"
                aria-selected={isSelected}
                data-cinematic-lang={lang.id}
                data-selected={isSelected ? 'true' : 'false'}
                onClick={() => setActiveId(lang.id)}
                className={`cls-panel group/panel relative flex min-w-0 flex-col justify-end overflow-hidden rounded-[18px] border text-left focus-visible:ring-2 focus-visible:ring-white/60 max-md:shrink-0 max-md:snap-start ${
                  isSelected
                    ? 'flex-[2.4] border-white/45 bg-black opacity-100 max-md:w-[196px] max-md:flex-none'
                    : 'flex-1 border-white/8 bg-[#050507] opacity-90 hover:border-white/22 max-md:w-[114px] max-md:flex-none'
                }`}
                style={
                  isSelected
                    ? {
                        boxShadow: `0 0 0 1px rgb(${lang.spotlightRgb} / 0.45), 0 14px 40px rgb(${lang.spotlightRgb} / 0.28), 0 8px 28px rgb(0 0 0 / 0.7)`,
                      }
                    : undefined
                }
              >
                {/* Portrait layers inside each language panel */}
                <div className="absolute inset-0 overflow-hidden">
                  {isSelected && secondActor ? (
                    <div className="grid size-full grid-cols-2">
                      <div className="relative overflow-hidden">
                        <ActorImage
                          actor={leadActor}
                          eager
                          sizes="(max-width: 768px) 120px, 240px"
                          className="cls-panel-img"
                        />
                      </div>
                      <div className="relative overflow-hidden">
                        <ActorImage
                          actor={secondActor}
                          eager
                          sizes="(max-width: 768px) 120px, 240px"
                          className="cls-panel-img"
                        />
                      </div>
                    </div>
                  ) : (
                    <ActorImage
                      actor={leadActor}
                      eager={isSelected}
                      sizes="(max-width: 768px) 130px, 220px"
                      className="cls-panel-img"
                    />
                  )}
                </div>

                {/* Darkness fade veil: unselected panels fade smoothly into near-black shadow */}
                <div
                  aria-hidden="true"
                  className={`pointer-events-none absolute inset-0 transition-opacity duration-700 ${
                    isSelected
                      ? 'bg-[linear-gradient(180deg,transparent_25%,rgb(0_0_0/0.82)_100%)] opacity-90'
                      : 'bg-[linear-gradient(180deg,rgb(0_0_0/0.55)_0%,rgb(0_0_0/0.88)_100%)] opacity-100 group-hover/panel:opacity-70'
                  }`}
                />

                {/* Subtle spotlight rim glow on the selected panel */}
                {isSelected && (
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-0"
                    style={{
                      background: `radial-gradient(ellipse 80% 60% at 50% 0%, rgb(${lang.spotlightRgb} / 0.34) 0%, transparent 72%)`,
                    }}
                  />
                )}

                {/* Language label */}
                <div
                  className={`relative z-10 flex flex-col px-3.5 py-3 transition-opacity duration-500 max-sm:px-2.5 max-sm:py-2.5 ${
                    isSelected ? 'opacity-100' : 'opacity-45 group-hover/panel:opacity-85'
                  }`}
                >
                  <span className="truncate type-[600_11px/14px] text-white/75">{lang.nativeLabel}</span>
                  <span className="truncate type-[700_15px/19px] text-white max-sm:type-[700_13px/16px]">{lang.label}</span>
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {/* Bottom CTA bar: dynamic "Listen to {Language} Songs" button */}
      <footer className="relative z-20 flex flex-wrap items-center justify-center gap-3 px-6 pt-5 pb-7 max-sm:px-4 max-sm:pt-4 max-sm:pb-6">
        <button
          type="button"
          data-listen-language-cta
          onClick={handleConfirmListen}
          className="inline-flex h-11 items-center gap-2.5 rounded-full border border-white/30 bg-white/16 px-6 type-[700_14px/18px] text-white shadow-[0_10px_32px_rgb(0_0_0/0.45),inset_0_1px_0.5px_rgb(255_255_255/0.55)] [backdrop-filter:blur(24px)_saturate(1.8)] transition-[transform,background-color,box-shadow] duration-200 hover:-translate-y-0.5 hover:bg-white/24 active:scale-97"
          style={{
            boxShadow: `0 12px 34px rgb(${activeShowcase.spotlightRgb} / 0.36), inset 0 1px 0.5px rgb(255 255 255 / 0.6)`,
          }}
        >
          <Play size={15} fill="currentColor" />
          <span>Listen to {activeShowcase.label} Songs</span>
        </button>

        <button
          type="button"
          onClick={handleAllLanguages}
          className="inline-flex h-11 items-center gap-2 rounded-full border border-white/14 bg-white/7 px-4 type-[600_13px/18px] text-white/80 [backdrop-filter:blur(20px)] transition-[background-color,color] duration-150 hover:bg-white/15 hover:text-white"
        >
          <Globe size={15} />
          <span>All Languages</span>
        </button>
      </footer>
    </div>
  );
}
