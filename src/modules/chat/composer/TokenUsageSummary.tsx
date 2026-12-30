import { memo, useLayoutEffect, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import { Modal } from 'glisse';
import { useTranslation } from 'react-i18next';

import { LiquidGlassButton, LiquidGlassSegmentedControl } from '@/shared/ui/LiquidGlass';

type TokenUsageSummaryProps = {
  usage: Record<string, unknown> | null;
};

const DISPLAY_KEY = 'chat.contextDisplay';

const formatTokenCount = (value: number) => {
  if (!Number.isFinite(value) || value <= 0) return '0';
  const prefixes = ['', 'k', 'M', 'B', 'T'];
  let scaled = value;
  let prefix = 0;
  while (scaled >= 999.5 && prefix < prefixes.length - 1) {
    scaled /= 1_000;
    prefix += 1;
  }
  if (prefix === 0) return Math.round(value).toLocaleString();
  const digits = scaled < 9.95 ? 1 : 0;
  return `${scaled.toFixed(digits).replace(/\.0$/, '')}${prefixes[prefix]}`;
};

const readUsageNumber = (value: unknown) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
};

function contextHue(used: number, total: number) {
  const safeRemaining = Math.min(100_000, total);
  const remaining = Math.max(0, total - used);
  return safeRemaining > 0 ? 120 * Math.min(1, remaining / safeRemaining) : 120;
}

function capsuleLiquidWidth(percent: number, capsuleHeight: number, capsuleWidth: number) {
  if (percent <= 0 || capsuleWidth <= 0 || capsuleHeight <= 0) return 0;
  if (percent >= 1) return 1;

  const radius = capsuleHeight / 2;
  const straightArea = Math.max(0, capsuleWidth - capsuleHeight) * capsuleHeight;
  const totalArea = straightArea + Math.PI * radius ** 2;
  let low = 0;
  let high = capsuleWidth;

  for (let step = 0; step < 22; step += 1) {
    const position = (low + high) / 2;
    const area = position <= capsuleHeight
      ? (() => {
        const offset = radius - position;
        return radius ** 2 * Math.acos(offset / radius)
          - offset * Math.sqrt(Math.max(0, radius ** 2 - offset ** 2));
      })()
      : Math.PI * radius ** 2 + (position - capsuleHeight) * capsuleHeight;
    if (area / totalArea < percent) low = position;
    else high = position;
  }

  return ((low + high) / 2) / capsuleWidth;
}

/** Rendered by ChatComposer to show context occupancy and open its detailed usage panel. */
function TokenUsageSummary({ usage }: TokenUsageSummaryProps) {
  const { t } = useTranslation();
  // The selected conversation's live snapshot stays local to the only control that opens this panel.
  const [open, setOpen] = useState(false);
  // The capsule preference is shared across conversations on this browser.
  const [display, setDisplay] = useState(() => {
    try { return localStorage.getItem(DISPLAY_KEY) === 'used' ? 'used' : 'remaining'; }
    catch { return 'remaining'; }
  });
  const breakdown = usage?.breakdown && typeof usage.breakdown === 'object'
    ? usage.breakdown as Record<string, unknown> : {};
  const used = usage?.used != null ? readUsageNumber(usage.used) : readUsageNumber(usage?.inputTokens ?? breakdown.input) + readUsageNumber(usage?.outputTokens ?? breakdown.output);
  const total = readUsageNumber(usage?.total);
  const contextKnown = usage?.contextKnown !== false;
  const known = contextKnown && total > 0;
  const percent = known ? Math.min(100, Math.max(0, used / total * 100)) : 0;
  const level = !known ? 0 : display === 'used' ? percent : 100 - percent;
  const label = t(display === 'used' ? 'chat:misc.contextUsed' : 'chat:misc.contextRemaining');
  const value = known ? `${Math.round(level)}%` : '—';
  const hue = contextHue(used, total);
  const progressColor = `hsl(${hue} 96% 45% / .72)`;
  const liquidHaloColor = `hsl(${hue} 52% 40%)`;
  const summary = `${contextKnown ? formatTokenCount(used) : '—'} / ${total > 0 ? formatTokenCount(total) : '—'}`;
  const buttonTitle = t('chat:misc.contextUsageButton', { summary: `${label} ${value} · ${summary}` });
  const button = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    const element = button.current;
    if (!element) return;
    const updateLevel = () => {
      const width = capsuleLiquidWidth(level / 100, element.clientHeight, element.clientWidth);
      element.style.setProperty('--liquid-width', `${width * 100}%`);
    };
    updateLevel();
    const observer = new ResizeObserver(updateLevel);
    observer.observe(element);
    return () => observer.disconnect();
  }, [level]);
  const rows = [
    { key: 'input', label: t('chat:misc.contextInput'), value: readUsageNumber(usage?.inputTokens ?? breakdown.input) },
    { key: 'output', label: t('chat:misc.contextOutput'), value: readUsageNumber(usage?.outputTokens ?? breakdown.output) },
    { key: 'cached', label: t('chat:misc.contextCached'), value: readUsageNumber(usage?.cachedInputTokens ?? breakdown.cachedInputTokens) },
    { key: 'cacheWrite', label: t('chat:misc.contextCacheWrite'), value: readUsageNumber(usage?.cacheWriteInputTokens ?? breakdown.cacheWriteInputTokens) },
    { key: 'reasoning', label: t('chat:misc.contextReasoning'), value: readUsageNumber(usage?.reasoningOutputTokens ?? breakdown.reasoningOutputTokens) },
    { key: 'cumulative', label: t('chat:misc.contextCumulative'), value: readUsageNumber(usage?.cumulativeTokens) },
  ].filter(row => row.value > 0);

  return <>
    <LiquidGlassButton ref={button} variant="glass" size="lg" type="button" onClick={() => setOpen(true)}
      className="composer-toolbar-button composer-token-summary tabular-nums"
      style={{ '--context-hue': hue, '--context-progress': level / 100, '--context-color': progressColor, '--context-halo-color': liquidHaloColor } as CSSProperties}
      title={buttonTitle} aria-label={buttonTitle}>
      <span className="composer-token-progress" aria-hidden="true" />
      <span className="composer-token-content">
        <span className="composer-token-label">{label}</span>
        <span>{value}</span>
      </span>
      <span className="composer-token-liquid-halo" aria-hidden="true">
        <span className="composer-token-content">
          <span className="composer-token-label">{label}</span>
          <span>{value}</span>
        </span>
      </span>
    </LiquidGlassButton>

    <Modal open={open} onOpenChange={setOpen} title={t('chat:misc.contextUsageTitle')} size="sm" className="composer-context-modal">
      <Modal.Body className="composer-context-modal-body">
        <section className="composer-context-overview" aria-label={t('chat:misc.contextLabel')}>
          <div className="composer-context-overview-line">
            <span>{t('chat:misc.contextLabel')}</span>
            <strong>{summary}</strong>
          </div>
          <div className="composer-context-progress" role="progressbar" aria-label={t('chat:misc.contextLabel')}
            aria-valuemin={0} aria-valuemax={100} aria-valuenow={known ? Math.round(percent) : undefined}
            style={{ '--context-hue': hue, '--context-progress': percent / 100 } as CSSProperties}>
            <span />
          </div>
          <div className="composer-context-percent">{known ? t('chat:misc.contextPercent', { percent: Math.round(percent) }) : '—'}</div>
        </section>

        <div className="composer-context-display">
          <span>{t('chat:misc.contextDisplay')}</span>
          <LiquidGlassSegmentedControl size="md" aria-label={t('chat:misc.contextDisplay')} value={display}
            items={[{ value: 'remaining', label: t('chat:misc.contextRemaining') }, { value: 'used', label: t('chat:misc.contextUsed') }]}
            onValueChange={next => {
              setDisplay(next);
              try { localStorage.setItem(DISPLAY_KEY, next); } catch { /* Keep the current selection in memory. */ }
            }} />
        </div>
        <section className="composer-context-breakdown" aria-label={t('chat:misc.contextDetails')}>
          <div className="composer-context-row"><span>{t('chat:misc.contextTotal')}</span><strong>{contextKnown ? formatTokenCount(used) : '—'}</strong></div>
          {rows.map(row => <div className="composer-context-row" key={row.key}><span>{row.label}</span><strong>{formatTokenCount(row.value)}</strong></div>)}
          {rows.length === 0 && <p className="composer-context-unavailable">{t('chat:misc.contextBreakdownUnavailable')}</p>}
        </section>
      </Modal.Body>
    </Modal>
  </>;
}

export default memo(TokenUsageSummary);
