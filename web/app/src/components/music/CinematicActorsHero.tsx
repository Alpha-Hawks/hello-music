import { Expand } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { UNIFIED_ACTORS, type UnifiedActorEntry, type UnifiedLanguageId } from '@/data/unifiedActors';
import { formatSelectedLanguages, useLanguage } from '@/state/language';
import { LanguageSelector } from './LanguageSelector';

export interface CinematicActorsHeroProps {
  onOpenExplorer?: () => void;
}

type ActorVisualState = 'ensemble' | 'illuminated' | 'dimmed';

function HeroActorCutout({
  entry,
  visualState,
  eager,
  onSelect,
}: {
  entry: UnifiedActorEntry;
  visualState: ActorVisualState;
  eager: boolean;
  onSelect: () => void;
}) {
  const [failed, setFailed] = useState(false);
  const illuminated = visualState === 'illuminated';
  const { leftPct, bottomPct, heightPct, zIndex, depth, enterDelayMs, floatDurationSec } = entry.stage;

  const wrapperStyle = {
    left: `${leftPct}%`,
    bottom: `${bottomPct}%`,
    height: `${heightPct}%`,
    aspectRatio: `${entry.width} / ${entry.height}`,
    zIndex: illuminated ? 35 : zIndex,
    '--ott-glow': entry.glowRgb,
    '--ott-delay': `${enterDelayMs}ms`,
    '--ott-float-dur': `${floatDurationSec}s`,
    transform: `translate3d(calc(-50% + var(--ott-px) * ${depth}), calc(var(--ott-py) * ${depth}), 0) scale(${illuminated ? 1.055 : 1})`,
  } as CSSProperties;

  return (
    <button
      type="button"
      data-hero-actor={entry.languageId}
      data-actor-name={entry.actor}
      data-actor-state={visualState}
      aria-pressed={illuminated}
      aria-label={`${entry.actor} — ${entry.languageLabel} (${entry.industry})`}
      onClick={onSelect}
      style={wrapperStyle}
      className="ott-actor-cutout group/actor absolute cursor-pointer select-none border-0 bg-transparent p-0 focus-visible:outline-none"
    >
      <span className="ott-actor-enter block size-full">
        <span className="ott-actor-float block size-full">
          <img
            src={failed ? entry.fallbackUrl : entry.imageUrl}
            alt={entry.actor}
            width={entry.width}
            height={entry.height}
            loading={eager ? 'eager' : 'lazy'}
            decoding="async"
            fetchPriority={eager ? 'high' : 'auto'}
            draggable={false}
            onError={() => {
              if (!failed) setFailed(true);
            }}
            className="ott-actor-img pointer-events-none block size-full object-contain object-bottom"
          />
        </span>
      </span>

      {/* Clean simple text actor caption (no pill or circle container) */}
      <span
        aria-hidden="true"
        className={`pointer-events-none absolute bottom-[10%] left-1/2 -translate-x-1/2 whitespace-nowrap type-[600_12px/15px] tracking-[0.03em] text-white/95 [text-shadow:0_2px_12px_rgb(0_0_0/0.95),0_1px_3px_rgb(0_0_0/0.9)] transition-opacity duration-200 max-sm:hidden ${
          illuminated ? 'opacity-100' : 'opacity-0 group-hover/actor:opacity-95 group-focus-visible/actor:opacity-95'
        }`}
      >
        {entry.actor} · {entry.languageLabel}
      </span>
    </button>
  );
}

/**
 * Premium OTT-style dark cinematic hero banner at the top of the Home screen.
 *
 * Renders all 8 iconic film-industry representatives as individually background-removed
 * transparent WebP cutouts overlapping horizontally across a deep black atmospheric stage
 * (no glass panels behind the actors, no rectangular photo frames), paired directly with
 * the minimal inline language selector bar and fading smoothly into Home's song shelves.
 */
export function CinematicActorsHero({ onOpenExplorer }: CinematicActorsHeroProps) {
  const selected = useLanguage((s) => s.selected);
  const selectLanguage = useLanguage((s) => s.selectLanguage);

  const heroRef = useRef<HTMLElement>(null);
  const scrollerRef = useRef<HTMLDivElement>(null);

  const isAll = selected.length === 0 || (selected.length === 1 && selected[0] === 'all');
  const activeLanguages = useMemo(
    () => new Set<UnifiedLanguageId>(selected.filter((id): id is UnifiedLanguageId => id !== 'all')),
    [selected],
  );

  // Primary focused actor drives atmospheric lighting coordinates & cinema eyebrow title
  const primaryActor = useMemo(() => {
    if (isAll) return null;
    const first = selected.find((id): id is UnifiedLanguageId => id !== 'all');
    return UNIFIED_ACTORS.find((a) => a.languageId === first) ?? null;
  }, [isAll, selected]);

  const activeSummary = formatSelectedLanguages(selected);

  // On narrow viewports where the panoramic 8-actor ensemble scrolls horizontally, keep the active actor centered
  useEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller || scroller.scrollWidth <= scroller.clientWidth + 8) return;
    const targetPct = primaryActor ? primaryActor.stage.leftPct : 50;
    const targetLeft = (scroller.scrollWidth * targetPct) / 100 - scroller.clientWidth / 2;
    scroller.scrollTo?.({ left: Math.max(0, targetLeft), behavior: 'smooth' });
  }, [primaryActor]);

  const handlePointerMove = useCallback((e: React.PointerEvent<HTMLElement>) => {
    const el = heroRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const nx = ((e.clientX - rect.left) / Math.max(1, rect.width) - 0.5) * 2;
    const ny = ((e.clientY - rect.top) / Math.max(1, rect.height) - 0.5) * 2;
    el.style.setProperty('--ott-px', `${(nx * 10).toFixed(2)}px`);
    el.style.setProperty('--ott-py', `${(ny * 4).toFixed(2)}px`);
  }, []);

  const handlePointerLeave = useCallback(() => {
    const el = heroRef.current;
    if (!el) return;
    el.style.setProperty('--ott-px', '0px');
    el.style.setProperty('--ott-py', '0px');
  }, []);

  const spotX = primaryActor ? primaryActor.stage.spotX : 50;
  const spotY = primaryActor ? primaryActor.stage.spotY : 44;
  const glowRgb = primaryActor ? primaryActor.glowRgb : '168 182 214';
  const secondaryGlowRgb = primaryActor ? primaryActor.secondaryGlowRgb : '76 92 128';

  return (
    <section
      ref={heroRef}
      aria-label="Cinematic Language Discovery"
      data-cinematic-actors-hero
      data-hero-mode={isAll ? 'all' : [...activeLanguages].join(',')}
      onPointerMove={handlePointerMove}
      onPointerLeave={handlePointerLeave}
      className="relative w-full overflow-hidden bg-[#050508] text-white"
      style={
        {
          '--ott-px': '0px',
          '--ott-py': '0px',
        } as CSSProperties
      }
    >
      {/* Deep black OTT atmospheric background gradients (zero glass panels) */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_92%_74%_at_50%_38%,#12131d_0%,#07070c_56%,#040407_100%)]"
      />

      {/* Soft gliding atmospheric spotlight behind the illuminated actor (or wide soft backlight in All mode) */}
      <div
        aria-hidden="true"
        className="ott-spotlight-glow pointer-events-none absolute h-[min(520px,130%)] w-[min(640px,72%)] -translate-x-1/2 -translate-y-1/2 rounded-full"
        style={{
          left: `${spotX}%`,
          top: `${spotY}%`,
          opacity: primaryActor ? 0.62 : 0.28,
          background: `radial-gradient(ellipse at center, rgb(${glowRgb} / 0.42) 0%, rgb(${secondaryGlowRgb} / 0.16) 46%, transparent 74%)`,
        }}
      />

      {/* Top row: crisp Home heading + active cinema industry subtitle + optional fullscreen explorer button */}
      <div className="relative z-40 mx-(--body-gutter) flex flex-wrap items-center justify-between gap-3 pt-6 pb-1 max-sm:mx-4 max-sm:pt-4">
        <div className="flex min-w-0 items-baseline gap-3">
          <h1 className="type-header-emphasized text-white">Home</h1>
          <span
            key={activeSummary ?? 'all'}
            data-active-language-summary
            className="truncate type-[600_12px/16px] tracking-[0.14em] uppercase text-white/55 transition-opacity duration-300"
          >
            {primaryActor && activeLanguages.size === 1
              ? `${primaryActor.languageLabel} · ${primaryActor.actor}`
              : activeSummary
                ? activeSummary
                : 'All Languages'}
          </span>
        </div>

        {onOpenExplorer && (
          <button
            type="button"
            data-explore-languages-btn
            onClick={onOpenExplorer}
            className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-[8px] px-2 type-[600_13px/16px] text-white/65 transition-[background-color,color,transform] duration-150 ease-in hover:bg-white/8 hover:text-white active:scale-95"
          >
            <Expand size={14} />
            <span>Explore Languages</span>
          </button>
        )}
      </div>

      {/* Continuous horizontal 8-actor isolated cutout stage */}
      <div
        ref={scrollerRef}
        className="relative z-10 w-full overflow-x-auto overflow-y-hidden [scrollbar-width:none] [&::-webkit-scrollbar]:hidden md:overflow-hidden"
      >
        <div
          data-hero-actors-stage
          className="relative mx-auto h-[clamp(245px,29vw,390px)] w-full min-w-[740px] max-w-[1440px] px-4 md:min-w-0"
        >
          {UNIFIED_ACTORS.map((entry) => {
            const visualState: ActorVisualState = isAll
              ? 'ensemble'
              : activeLanguages.has(entry.languageId)
                ? 'illuminated'
                : 'dimmed';
            const isCenterHero = entry.stage.zIndex >= 21;
            return (
              <HeroActorCutout
                key={entry.id}
                entry={entry}
                visualState={visualState}
                eager={isCenterHero}
                onSelect={() => selectLanguage(entry.languageId)}
              />
            );
          })}

          {/* Soft dark floor gradient anchoring actor silhouettes cleanly without hard edges */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 bottom-0 z-30 h-[32%] bg-[linear-gradient(180deg,transparent_0%,rgb(5_5_8/0.55)_52%,rgb(5_5_8/0.94)_100%)]"
          />
        </div>
      </div>

      {/* Minimal inline language selector bar sitting cleanly along the hero footer */}
      <div className="relative z-40 mx-(--body-gutter) pt-1 pb-6 max-sm:mx-4 max-sm:pb-5">
        <LanguageSelector variant="hero" />
      </div>

      {/* Gentle bottom transition melting the deep black OTT hero seamlessly into Home's page background */}
      <div
        aria-hidden="true"
        className="pointer-events-none relative z-30 -mt-3 h-7 w-full bg-[linear-gradient(180deg,#050508_0%,var(--pageBG)_100%)]"
      />
    </section>
  );
}
