import { useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { RotateCcw } from 'lucide-react';

import { DEFAULT_EFFORT_VALUE } from '@/shared/constants';

type Level = { value: string; label: string; description?: string };

/** ComposerModelMenu uses a discrete range so extra reasoning levels don't lengthen the menu. */
export function ComposerEffortSlider({ levels, saved, current, currentLabel, defaultLevel, onSelect }: {
  levels: Level[];
  saved: string;
  current: string;
  currentLabel: string;
  defaultLevel?: string;
  onSelect: (value: string) => void;
}) {
  const { t } = useTranslation('chat');
  const anchor = useRef<HTMLSpanElement>(null);
  // Glisse wraps each label in a button. Mount the native controls beside its placeholder to avoid nesting buttons.
  const [host] = useState(() => document.createElement('div'));
  // Keep scrubbing local until release, so intermediate ticks never trigger writes.
  const [preview, setPreview] = useState<number | null>(null);
  const dragging = useRef(false);
  useLayoutEffect(() => {
    const row = anchor.current?.closest('.lg-menu-item');
    if (!row) return;
    row.before(host);
    return () => host.remove();
  }, [host]);

  const savedIndex = Math.max(0, levels.findIndex(item => item.value === saved));
  const last = levels.length - 1;
  const index = Math.min(last, preview ?? savedIndex);
  const level = levels[index];
  const description = level.value === 'ultra' ? t('agentGroup.ultra') : level.description;
  const pending = current !== saved;
  const reset = levels.find(item => item.value === defaultLevel);
  const resetLabel = t('composer.resetEffort', { effort: reset?.label ?? t('composer.effortDefault') });
  const commit = (position: number) => {
    if (levels[position] && position !== savedIndex) onSelect(levels[position].value);
  };
  const cancel = () => {
    dragging.current = false;
    setPreview(null);
  };

  return <>
    <span ref={anchor} className="composer-effort-anchor" />
    {createPortal(
      <div className="composer-effort" data-menu-control=""
        onPointerDown={event => event.stopPropagation()} onPointerMove={event => event.stopPropagation()}
        onClick={event => event.stopPropagation()}>
        <div className="composer-effort-header">
          <span className="composer-menu-heading">{t('composer.reasoning')}</span>
          <span className="composer-effort-values">
            {pending && <span data-current="true" title={t('composer.currentTurn')}>{currentLabel}</span>}
            <span data-pending={pending || undefined} title={description}>{level.label}</span>
          </span>
          <button type="button" className="lg-menu-item composer-effort-reset" aria-label={resetLabel} title={resetLabel}
            disabled={saved === (reset?.value ?? DEFAULT_EFFORT_VALUE)} onClick={() => onSelect(DEFAULT_EFFORT_VALUE)}>
            <RotateCcw aria-hidden="true" />
          </button>
        </div>
        <div className="composer-effort-rail" title={description}>
          <div className="composer-effort-track" aria-hidden="true">
            <span className="composer-effort-fill" style={{ width: `${last ? 100 * index / last : 0}%` }} />
            {levels.map((item, i) => <span key={item.value} className="composer-effort-stop" data-filled={i < index || undefined} />)}
          </div>
          <input type="range" className="lg-menu-item composer-effort-input" min={0} max={last} step={1} value={index}
            disabled={!last} aria-label={t('composer.reasoning')} aria-valuetext={level.label}
            onKeyDown={event => {
              if (['ArrowLeft', 'ArrowRight', 'Home', 'End', 'PageDown', 'PageUp'].includes(event.key)) event.stopPropagation();
            }}
            onPointerDown={event => {
              if (!event.isPrimary || event.button !== 0) return;
              dragging.current = true;
              event.currentTarget.setPointerCapture(event.pointerId);
            }}
            onChange={event => {
              const position = event.currentTarget.valueAsNumber;
              if (dragging.current) setPreview(position);
              else commit(position);
            }}
            onPointerUp={event => {
              if (!dragging.current || !event.isPrimary) return;
              commit(event.currentTarget.valueAsNumber);
              cancel();
            }}
            onPointerCancel={cancel} onLostPointerCapture={cancel} />
        </div>
      </div>, host)}
  </>;
}
