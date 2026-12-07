import { Globe, Play, Sparkles, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import {
  getUnifiedActorByLanguage,
  UNIFIED_ACTORS,
  UNIFIED_DISPLAY_ORDER,
  type UnifiedActorEntry,
  type UnifiedLanguageId,
} from '@/data/unifiedActors';
import { useLanguage } from '@/state/language';

export interface UnifiedCinematicLanguageSelectorProps {
  open: boolean;
  onClose: () => void;
}

function ActorSilhouetteLayer({
  entry,
  state,
  onSelect,
}: {
  entry: UnifiedActorEntry;
  state: 'idle' | 'illuminated' | 'dimmed';
  onSelect: () => void;
}) {
  const [useFallback, setUseFallback] = useState(false);
  const illuminated = state === 'illuminated';
  const { leftPct, bottomPct, heightPct, zIndex, depth } = entry.stage;

  const layerStyle = {
    left: `${leftPct}%`,
    bottom: `${bottomPct}%`,
    height: `${Math.min(92, heightPct + 2)}%`,
    aspectRatio: `${entry.width} / ${entry.height}`,
    zIndex: illuminated ? 35 : zIndex,
    '--ucls-glow': entry.glowRgb,
    transform: `translate3d(calc(-50% + var(--ucls-px) * ${depth}), calc(var(--ucls-py) * ${depth}), 0) scale(${illuminated ? 1.06 : 1})`,
  } as CSSProperties;

  return (
    <button
      type="button"
      data-unified-actor={entry.languageId}
      data-actor-name={entry.actor}
      data-state={state}
      aria-pressed={illuminated}
      aria-label={`${entry.actor} — ${entry.languageLabel} (${entry.industry})`}
      onClick={onSelect}
      style={layerStyle}
      className="ucls-actor-layer group/actor absolute cursor-pointer select-none border-0 bg-transparent p-0 focus-visible:outline-none"
    >
      <img
        src={useFallback ? entry.fallbackUrl : entry.imageUrl}
        alt={entry.actor}
        width={entry.width}
        height={entry.height}
        loading="eager"
        decoding="async"
        draggable={false}
        onError={() => {
          if (!useFallback) setUseFallback(true);
        }}
        className="pointer-events-none block size-full object-contain object-bottom"
      />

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
 * Fullscreen Unified Multi-Industry Actor Cinematic Language Explorer.
 *
 * Uses the same individually background-removed transparent WebP cutouts across
 * ONE continuous dark stage with exclusive spotlight illumination.
 */
export function UnifiedCinematicLanguageSelector({ open, onClose }: UnifiedCinematicLanguageSelectorProps) {
  const selectLanguage = useLanguage((s) => s.selectLanguage);
  const setMultiSelect = useLanguage((s) => s.setMultiSelect);
  const resetToAll = useLanguage((s) => s.resetToAll);

  const [selectedLangId, setSelectedLangId] = useState<UnifiedLanguageId | null>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const closeBtnRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (open) {
      setSelectedLangId(null);
      closeBtnRef.current?.focus({ preventScroll: true });
    }
  }, [open]);

  const activeEntry = useMemo(() => getUnifiedActorByLanguage(selectedLangId), [selectedLangId]);

  const orderedEntries = useMemo(
    () => UNIFIED_DISPLAY_ORDER.map((langId) => UNIFIED_ACTORS.find((a) => a.languageId === langId)!),
    [],
  );

  const handleSelectActor = useCallback(
    (langId: UnifiedLanguageId) => {
      setSelectedLangId(langId);
      setMultiSelect(false);
      selectLanguage(langId);
    },
    [selectLanguage, setMultiSelect],
  );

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
        const currentIdx = selectedLangId ? UNIFIED_DISPLAY_ORDER.indexOf(selectedLangId) : -1;
        const delta = e.key === 'ArrowRight' ? 1 : -1;
        const nextIdx =
          currentIdx === -1
            ? e.key === 'ArrowRight'
              ? 0
              : UNIFIED_DISPLAY_ORDER.length - 1
            : (currentIdx + delta + UNIFIED_DISPLAY_ORDER.length) % UNIFIED_DISPLAY_ORDER.length;
        handleSelectActor(UNIFIED_DISPLAY_ORDER[nextIdx]!);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, selectedLangId, handleSelectActor, onClose]);

  const handlePointerMove = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    const el = stageRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const nx = ((e.clientX - rect.left) / Math.max(1, rect.width) - 0.5) * 2;
    const ny = ((e.clientY - rect.top) / Math.max(1, rect.height) - 0.5) * 2;
    el.style.setProperty('--ucls-px', `${(nx * 10).toFixed(2)}px`);
    el.style.setProperty('--ucls-py', `${(ny * 5).toFixed(2)}px`);
  }, []);

  const handlePointerLeave = useCallback(() => {
    const el = stageRef.current;
    if (!el) return;
    el.style.setProperty('--ucls-px', '0px');
    el.style.setProperty('--ucls-py', '0px');
  }, []);

  const handleListen = () => {
    if (!activeEntry) return;
    setMultiSelect(false);
    selectLanguage(activeEntry.languageId);
    onClose();
  };

  const handleAllLanguages = () => {
    resetToAll();
    onClose();
  };

  if (!open) return null;

  const spotX = activeEntry ? activeEntry.stage.spotX : 50;
  const spotY = activeEntry ? activeEntry.stage.spotY : 42;
  const glowRgb = activeEntry ? activeEntry.glowRgb : '160 164 180';
  const secondaryGlowRgb = activeEntry ? activeEntry.secondaryGlowRgb : '72 74 88';

  return (
    <div
      ref={stageRef}
      role="dialog"
      aria-modal="true"
      aria-label="Explore Music Languages"
      data-unified-cinematic-selector
      data-selected-language={activeEntry?.languageId ?? 'none'}
      onPointerMove={handlePointerMove}
      onPointerLeave={handlePointerLeave}
      className="fixed inset-0 z-[calc(var(--z-contextual-menus)-1)] flex flex-col overflow-hidden bg-[#030306] text-white animate-fade-in"
      style={
        {
          '--ucls-px': '0px',
          '--ucls-py': '0px',
        } as CSSProperties
      }
    >
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 -z-1 bg-[radial-gradient(ellipse_90%_70%_at_50%_45%,#0b0b12_0%,#040407_62%,#020204_100%)]"
      />
      <div
        aria-hidden="true"
        className="ucls-spotlight-beam pointer-events-none absolute -z-1 h-[min(680px,78vh)] w-[min(680px,78vw)] -translate-x-1/2 -translate-y-1/2 rounded-full blur-[72px]"
        style={{
          left: `${spotX}%`,
          top: `${spotY}%`,
          opacity: activeEntry ? 0.85 : 0.14,
          background: `radial-gradient(circle, rgb(${glowRgb} / 0.54) 0%, rgb(${secondaryGlowRgb} / 0.24) 44%, transparent 74%)`,
        }}
      />

      <header className="relative z-40 flex items-start justify-between gap-4 px-7 pt-5 pb-2 max-sm:px-4 max-sm:pt-4">
        <div className="flex items-center gap-2.5">
          <span className="grid size-8 place-items-center rounded-full border border-white/15 bg-white/8 text-white/90">
            <Sparkles size={15} />
          </span>
          <div className="flex flex-col">
            <span className="type-[700_14px/18px] tracking-[0.02em] text-white">Explore Languages</span>
            <span className="type-[500_11px/14px] text-white/55">Click any icon in the scene to illuminate their language</span>
          </div>
        </div>

        <div className="flex items-center gap-4">
          {activeEntry && (
            <div
              key={activeEntry.languageId}
              data-unified-language-title
              className="cls-title-reveal flex flex-col items-end text-right max-sm:hidden"
            >
              <span className="type-[700_11px/14px] tracking-[0.18em] uppercase text-white/60">
                {activeEntry.industry} · {activeEntry.nativeLabel}
              </span>
              <h1
                className="type-[700_clamp(24px,3.2vw,42px)/1.05] tracking-[0.06em] uppercase text-white"
                style={{ textShadow: `0 0 36px rgb(${activeEntry.glowRgb} / 0.55)` }}
              >
                {activeEntry.languageLabel}
              </h1>
              <span className="mt-0.5 type-[500_12px/15px] text-white/75">{activeEntry.actor}</span>
            </div>
          )}

          <button
            ref={closeBtnRef}
            type="button"
            aria-label="Close language explorer"
            onClick={onClose}
            className="grid size-9 shrink-0 place-items-center rounded-full border border-white/15 bg-white/10 text-white/85 transition-[background-color,color,transform] duration-150 hover:bg-white/20 hover:text-white active:scale-95"
          >
            <X size={18} />
          </button>
        </div>
      </header>

      <div className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden px-4 max-sm:px-2">
        <div
          data-unified-composition
          className="relative h-full max-h-[640px] w-full max-w-[1440px] overflow-hidden"
        >
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 bottom-0 z-30 h-[24%] bg-[linear-gradient(180deg,transparent_0%,rgb(3_3_6/0.68)_58%,#030306_100%)]"
          />

          {UNIFIED_ACTORS.map((entry) => {
            const state: 'idle' | 'illuminated' | 'dimmed' = !selectedLangId
              ? 'idle'
              : selectedLangId === entry.languageId
                ? 'illuminated'
                : 'dimmed';
            return (
              <ActorSilhouetteLayer
                key={entry.id}
                entry={entry}
                state={state}
                onSelect={() => handleSelectActor(entry.languageId)}
              />
            );
          })}
        </div>
      </div>

      <footer className="relative z-40 flex flex-col items-center gap-3 px-6 pt-1 pb-6 max-sm:gap-2.5 max-sm:px-4 max-sm:pb-5">
        {activeEntry ? (
          <div key={`m-${activeEntry.languageId}`} className="cls-title-reveal hidden flex-col items-center text-center max-sm:flex">
            <span className="type-[700_11px/14px] tracking-[0.16em] uppercase text-white/60">
              {activeEntry.actor} · {activeEntry.industry}
            </span>
            <span className="type-[700_24px/28px] tracking-[0.06em] uppercase text-white">
              {activeEntry.languageLabel}
            </span>
          </div>
        ) : (
          <p className="type-[500_13px/18px] tracking-[0.02em] text-white/65" data-initial-prompt>
            Select an actor to illuminate their music language
          </p>
        )}

        <div role="group" aria-label="Select music language" className="flex max-w-full flex-wrap items-center justify-center gap-1.5">
          {orderedEntries.map((entry) => {
            const isSelected = selectedLangId === entry.languageId;
            return (
              <button
                key={entry.languageId}
                type="button"
                data-language-chip={entry.languageId}
                aria-pressed={isSelected}
                onClick={() => handleSelectActor(entry.languageId)}
                className={`rounded-[8px] px-2.5 py-1 type-[600_13px/16px] transition-[background-color,color,transform] duration-150 active:scale-95 ${
                  isSelected
                    ? 'text-white underline decoration-2 underline-offset-6'
                    : 'text-white/55 hover:bg-white/8 hover:text-white/95'
                }`}
              >
                {entry.languageLabel}
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center justify-center gap-2.5 pt-0.5">
          {activeEntry ? (
            <button
              type="button"
              data-unified-listen-cta
              onClick={handleListen}
              className="inline-flex h-11 items-center gap-2.5 rounded-full border border-white/35 bg-white/18 px-6 type-[700_14px/18px] text-white transition-[transform,background-color,box-shadow] duration-200 hover:-translate-y-0.5 hover:bg-white/26 active:scale-97"
              style={{
                boxShadow: `0 12px 34px rgb(${activeEntry.glowRgb} / 0.42)`,
              }}
            >
              <Play size={15} fill="currentColor" />
              <span>Listen to {activeEntry.languageLabel} Songs</span>
            </button>
          ) : null}

          <button
            type="button"
            onClick={handleAllLanguages}
            className="inline-flex h-11 items-center gap-2 rounded-full border border-white/15 bg-white/7 px-4 type-[600_13px/18px] text-white/80 transition-[background-color,color] duration-150 hover:bg-white/16 hover:text-white"
          >
            <Globe size={15} />
            <span>All Languages</span>
          </button>
        </div>
      </footer>
    </div>
  );
}
