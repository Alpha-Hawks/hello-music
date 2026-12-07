import { Globe, Layers } from 'lucide-react';
import type { CSSProperties } from 'react';
import { LANGUAGE_OPTIONS, useLanguage, type LanguageId } from '@/state/language';

/** Display order matching the requested language set with All Languages cleanly positioned. */
const DISPLAY_ORDER: readonly LanguageId[] = [
  'all',
  'telugu',
  'hindi',
  'tamil',
  'malayalam',
  'kannada',
  'english',
  'punjabi',
  'bengali',
];

const ORDERED_OPTIONS = DISPLAY_ORDER.map((id) => LANGUAGE_OPTIONS.find((o) => o.id === id)!);

export interface LanguageSelectorProps {
  /** 'hero' renders sleek on-dark minimal pills directly inside the cinematic OTT header. */
  variant?: 'hero' | 'standalone';
}

/**
 * Clean, minimal language selector replacing the previous glassmorphism card grid.
 * Uses restrained pill/text controls with crisp active indication and zero card clutter,
 * while preserving single-select, All Languages reset, and optional multi-select filtering.
 */
export function LanguageSelector({ variant = 'hero' }: LanguageSelectorProps) {
  const selected = useLanguage((s) => s.selected);
  const multiSelect = useLanguage((s) => s.multiSelect);
  const selectLanguage = useLanguage((s) => s.selectLanguage);
  const setMultiSelect = useLanguage((s) => s.setMultiSelect);

  const onDark = variant === 'hero';

  return (
    <div
      aria-label="Choose Your Language"
      data-language-selector
      className={
        onDark
          ? 'flex w-full items-center justify-between gap-3 max-md:flex-col max-md:items-start max-md:gap-2'
          : 'mx-(--body-gutter) mt-4 flex items-center justify-between gap-3 max-sm:mx-4 max-md:flex-col max-md:items-start'
      }
    >
      <div
        role="group"
        aria-label="Listening language options"
        className="flex max-w-full flex-nowrap items-center gap-1.5 overflow-x-auto py-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden md:flex-wrap"
      >
        {ORDERED_OPTIONS.map((opt) => {
          const active = selected.includes(opt.id);
          return (
            <button
              key={opt.id}
              type="button"
              aria-pressed={active}
              data-language={opt.id}
              data-active={active ? 'true' : undefined}
              style={{ '--lang-accent': opt.accentRgb } as CSSProperties}
              className={`ott-lang-pill relative inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-[8px] px-2.5 type-[600_13px/16px] tracking-[0.01em] whitespace-nowrap select-none max-sm:px-2 max-sm:type-[600_12px/15px] ${
                onDark ? 'ott-lang-pill--dark' : 'ott-lang-pill--adaptive'
              }`}
              onClick={(e) => selectLanguage(opt.id, e.shiftKey || e.metaKey || e.ctrlKey)}
            >
              {opt.id === 'all' ? <Globe size={14} className="shrink-0 opacity-85" /> : null}
              <span>{opt.label}</span>
            </button>
          );
        })}
      </div>

      <button
        type="button"
        aria-pressed={multiSelect}
        data-multi-select-toggle
        onClick={() => setMultiSelect(!multiSelect)}
        className={`inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-[8px] px-2 type-[600_13px/16px] transition-[background-color,color,transform] duration-150 ease-in active:scale-95 max-sm:px-1.5 max-sm:type-[600_12px/14px] ${
          multiSelect
            ? onDark
              ? 'text-white underline decoration-2 underline-offset-6'
              : 'text-key'
            : onDark
              ? 'text-white/60 hover:bg-white/8 hover:text-white'
              : 'text-secondary hover:bg-quinary hover:text-primary'
        }`}
      >
        <Layers size={14} />
        <span>Multi-select</span>
      </button>
    </div>
  );
}
