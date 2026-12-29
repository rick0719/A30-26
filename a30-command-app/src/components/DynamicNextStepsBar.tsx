import React, { useEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronUp, CornerDownLeft, Sparkles } from 'lucide-react';

export interface NextStepActionItem {
  id: string;
  label: string;
  onSelect: () => void;
}

export function extractNextStepSuggestions(rawContent: string): {
  cleanText: string;
  suggestions: string[];
} {
  const text = String(rawContent || '');
  const extracted: string[] = [];

  const sanitizeSuggestionLine = (rawLine: string): string =>
    rawLine
      .replace(/^\s*(?:[-*•]|\d+[.)])\s*/, '')
      .replace(/^\s*\[[ xX]?\]\s*/, '')
      .replace(/\*\*|__/g, '')
      .replace(/^`([^`]+)`$/, '$1')
      .trim();

  const blockMatch = text.match(/\[PROXIMOS_PASSOS\]([\s\S]*?)(?:\[\/PROXIMOS_PASSOS\]|$)/i);
  if (blockMatch) {
    for (const line of blockMatch[1].split(/\r?\n/)) {
      const cleanedLine = sanitizeSuggestionLine(line);
      if (cleanedLine && cleanedLine.length >= 6 && cleanedLine.length <= 140) {
        extracted.push(cleanedLine);
      }
    }
  }

  const cleanText = text
    .replace(/\[PROXIMOS_PASSOS\][\s\S]*?(?:\[\/PROXIMOS_PASSOS\]|$)/gi, '')
    .replace(/\[FLASHCARDS\][\s\S]*?(?:\[\/FLASHCARDS\]|$)/gi, '')
    .replace(/\[QUIZ\][\s\S]*?(?:\[\/QUIZ\]|$)/gi, '')
    .trim();

  if (extracted.length === 0) {
    const fallbackMatch = cleanText.match(
      /(?:^|\n)\s*(?:#{1,4}\s*)?(?:\*\*|__)?(?:pr[oó]ximos?\s+passos(?:\s*(?:\([^)\n]+\)|sugeridos?|recomendados?|opcionais?))?|o\s+que\s+(?:gostaria|deseja)\s+de\s+fazer[^:\n]*|sugest[oõ]es(?:\s+de\s+pr[oó]ximos?\s+passos)?)(?:\*\*|__)?\s*:?(?:\*\*|__)?\s*\n((?:\s*(?:[-*•]|\d+[.)])\s+(?:\[[ xX]?\]\s*)?[^\n]+\n?){1,6})/i
    );
    if (fallbackMatch) {
      for (const line of fallbackMatch[1].split(/\r?\n/)) {
        const cleanedLine = sanitizeSuggestionLine(line);
        if (cleanedLine && cleanedLine.length >= 6 && cleanedLine.length <= 140) {
          extracted.push(cleanedLine);
        }
      }
    }
  }

  return {
    cleanText,
    suggestions: [...new Set(extracted)].slice(0, 4),
  };
}

export function extractStudyArtifacts(rawContent: string): {
  flashcards: Array<{ front: string; back: string }>;
  quiz: Array<{ question: string; options: string[]; correctIndex: number; explanation: string }>;
} {
  const text = String(rawContent || '');
  const flashcards: Array<{ front: string; back: string }> = [];
  const quiz: Array<{ question: string; options: string[]; correctIndex: number; explanation: string }> = [];

  const fcMatch = text.match(/\[FLASHCARDS\]([\s\S]*?)\[\/FLASHCARDS\]/i);
  if (fcMatch) {
    try {
      const cleaned = fcMatch[1].replace(/```json|```/gi, '').trim();
      const parsed = JSON.parse(cleaned);
      if (Array.isArray(parsed)) {
        for (const item of parsed) {
          if (item && typeof item.front === 'string' && typeof item.back === 'string') {
            flashcards.push({ front: item.front.trim(), back: item.back.trim() });
          }
        }
      }
    } catch {
      // ignore partial/malformed JSON while streaming
    }
  }

  const qMatch = text.match(/\[QUIZ\]([\s\S]*?)\[\/QUIZ\]/i);
  if (qMatch) {
    try {
      const cleaned = qMatch[1].replace(/```json|```/gi, '').trim();
      const parsed = JSON.parse(cleaned);
      if (Array.isArray(parsed)) {
        for (const item of parsed) {
          if (
            item &&
            typeof item.question === 'string' &&
            Array.isArray(item.options) &&
            item.options.length >= 2
          ) {
            quiz.push({
              question: item.question.trim(),
              options: item.options.map((o: unknown) => String(o || '').trim()),
              correctIndex:
                typeof item.correctIndex === 'number' &&
                item.correctIndex >= 0 &&
                item.correctIndex < item.options.length
                  ? item.correctIndex
                  : 0,
              explanation: typeof item.explanation === 'string' ? item.explanation.trim() : '',
            });
          }
        }
      }
    } catch {
      // ignore partial/malformed JSON while streaming
    }
  }

  return { flashcards, quiz };
}

interface DynamicNextStepsBarProps {
  contextLabel: string;
  suggestions: Array<string | NextStepActionItem>;
  disabled?: boolean;
  hintText?: string;
  onSelectPrompt?: (prompt: string) => void;
  onFillPrompt?: (prompt: string) => void;
  className?: string;
  placement?: 'top' | 'bottom';
  align?: 'left' | 'right';
}

export const DynamicNextStepsBar: React.FC<DynamicNextStepsBarProps> = ({
  contextLabel,
  suggestions,
  disabled = false,
  hintText,
  onSelectPrompt,
  onFillPrompt,
  className = '',
  placement = 'top',
  align = 'left',
}) => {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const handleOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEsc);
    };
  }, [open]);

  if (!suggestions || suggestions.length === 0) return null;

  return (
    <div ref={containerRef} className={`relative inline-flex items-center max-w-full ${className}`}>
      <button
        type="button"
        disabled={disabled}
        aria-expanded={open}
        aria-haspopup="menu"
        onClick={() => setOpen((prev) => !prev)}
        className={`h-8 px-3 rounded-lg border text-xs font-medium inline-flex items-center gap-2 transition-colors whitespace-nowrap max-w-full disabled:opacity-40 ${
          open
            ? 'border-emerald-400/70 bg-emerald-500/15 text-emerald-100'
            : 'border-emerald-500/30 bg-[#070C11] hover:border-emerald-400/60 hover:bg-emerald-500/10 text-emerald-200'
        }`}
      >
        <Sparkles className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
        <span>Sugestões</span>
        <span className="font-mono text-[11px] text-emerald-400 tabular-nums leading-none">
          {suggestions.length}
        </span>
        {open ? (
          <ChevronDown className="w-3.5 h-3.5 text-emerald-400/80 shrink-0" />
        ) : (
          <ChevronUp className="w-3.5 h-3.5 text-emerald-400/80 shrink-0" />
        )}
      </button>

      {open && (
        <div
          role="menu"
          className={`absolute z-40 ${
            placement === 'bottom' ? 'top-full mt-2' : 'bottom-full mb-2'
          } ${
            align === 'right' ? 'right-0' : 'left-0'
          } w-80 sm:w-96 max-w-[calc(100vw-2rem)] rounded-xl border border-emerald-500/35 bg-[#060B10]/98 backdrop-blur-xl shadow-[0_14px_40px_rgba(0,0,0,0.85)] p-2 space-y-1.5`}
        >
          <div className="px-2.5 py-1.5 flex items-center justify-between gap-2 border-b border-emerald-500/15">
            <span className="text-[11px] font-medium text-emerald-200 truncate">
              {contextLabel}
            </span>
            <span className="text-[11px] text-slate-400 shrink-0">
              {hintText || 'Clique para enviar'}
            </span>
          </div>

          <div className="max-h-64 overflow-y-auto space-y-1 py-0.5">
            {suggestions.map((item) => {
              const isStr = typeof item === 'string';
              const key = isStr ? item : item.id;
              const label = isStr ? item : item.label;
              return (
                <div
                  key={key}
                  className="flex items-stretch gap-1 rounded-lg border border-transparent hover:border-emerald-500/30 hover:bg-emerald-500/10 transition-colors"
                >
                  <button
                    type="button"
                    role="menuitem"
                    disabled={disabled}
                    onClick={() => {
                      setOpen(false);
                      if (isStr) {
                        onSelectPrompt?.(item);
                      } else {
                        item.onSelect();
                      }
                    }}
                    className="flex-1 min-w-0 px-2.5 py-2 text-left text-xs text-slate-200 hover:text-emerald-100 leading-snug flex items-start gap-2"
                  >
                    <span className="font-mono text-emerald-400/80 shrink-0 mt-0.5">&gt;</span>
                    <span className="break-words">{label}</span>
                  </button>
                  {isStr && onFillPrompt && (
                    <button
                      type="button"
                      disabled={disabled}
                      title="Colocar na barra para editar antes de enviar"
                      aria-label="Colocar sugestão na barra"
                      onClick={(e) => {
                        e.stopPropagation();
                        setOpen(false);
                        onFillPrompt(item);
                      }}
                      className="px-2 text-slate-400 hover:text-emerald-300 shrink-0 flex items-center justify-center rounded-r-lg transition-colors"
                    >
                      <CornerDownLeft className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
