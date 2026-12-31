import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import { Modal } from 'glisse';
import { useTranslation } from 'react-i18next';

import { api, readApiJson } from '@/shared/api';
import { LiquidGlassButton, LiquidGlassSegmentedControl } from '@/shared/ui/LiquidGlass';

type TokenUsageSummaryProps = {
  usage: Record<string, unknown> | null;
  codex?: boolean;
  running?: boolean;
};

type UsageWindow = { usedPercent: number; windowDurationMins: number | null; resetsAt: number | null };
const DISPLAY_KEY = 'chat.usageDisplay';

function preference(key: string) {
  try { return localStorage.getItem(key); } catch { return null; }
}

function remember(key: string, value: string) {
  try { localStorage.setItem(key, value); } catch { /* Keep the current selection in memory. */ }
}

function useCodexWindows(enabled: boolean, running: boolean, open: boolean) {
  // Account limits are independent of the current conversation's token budget.
  const [windows, setWindows] = useState<UsageWindow[]>([]);
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    let pending = false;
    const refresh = async () => {
      if (document.hidden || pending) return;
      pending = true;
      try {
        const response = await api.providers.codexUsageWindows({ signal: controller.signal });
        const { data } = await readApiJson<{ data: UsageWindow[] }>(response);
        if (!controller.signal.aborted) {
          setWindows(Array.isArray(data) ? data.filter(item => Number.isFinite(item?.usedPercent)) : []);
        }
      } catch {
        if (!controller.signal.aborted) setWindows([]);
      } finally { pending = false; }
    };
    void refresh();
    const timer = setInterval(refresh, running || open ? 60_000 : 300_000);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      controller.abort();
      clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [enabled, running, open]);
  return enabled ? windows : [];
}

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

function UsageCapsule({ label, value, level, hue, buttonTitle, onOpen, quotaMode }: {
  label: string; value: string; level: number; hue: number; buttonTitle: string; onOpen: () => void; quotaMode: boolean;
}) {
  const progressColor = `hsl(${hue} 96% 45% / .72)`;
  const liquidHaloColor = `hsl(${hue} 52% 40%)`;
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

  return (
    <LiquidGlassButton ref={button} variant="glass" size="lg" type="button" onClick={onOpen}
      className="composer-toolbar-button composer-token-summary tabular-nums"
      data-quota={quotaMode || undefined}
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
  );
}

/** Rendered by ChatComposer to show context occupancy and open its detailed usage panel. */
function TokenUsageSummary({ usage, codex = false, running = false }: TokenUsageSummaryProps) {
  const { t } = useTranslation();
  // The selected conversation's live snapshot stays local to the only control that opens this panel.
  const [open, setOpen] = useState(false);
  // The capsule preference is shared across conversations on this browser.
  const [display, setDisplay] = useState(() => {
    const saved = preference(DISPLAY_KEY);
    return saved === 'used' || saved === 'context' ? saved : 'remaining';
  });
  const windows = useCodexWindows(codex && (display !== 'context' || open), running, open);
  const periods = windows.map((window, index) => {
    const mins = window.windowDurationMins;
    const name = mins === 10080 ? t('chat:misc.quotaWeekly')
      : !mins ? t('chat:misc.quotaWindow', { number: index + 1 })
      : mins % 60 === 0 ? t('chat:misc.quotaHours', { count: mins / 60 })
      : t('chat:misc.quotaMinutes', { count: mins });
    return { ...window, name, key: String(mins ?? `index-${index}`) };
  }).sort((a, b) => (a.windowDurationMins ?? Infinity) - (b.windowDurationMins ?? Infinity));
  // Codex can return these in either order. A fully spent five-hour window still takes priority.
  const quota = periods.find(item => item.windowDurationMins === 300)
    ?? periods.find(item => item.windowDurationMins === 10080)
    ?? periods[0];
  const breakdown = usage?.breakdown && typeof usage.breakdown === 'object'
    ? usage.breakdown as Record<string, unknown> : {};
  const used = usage?.used != null ? readUsageNumber(usage.used) : readUsageNumber(usage?.inputTokens ?? breakdown.input) + readUsageNumber(usage?.outputTokens ?? breakdown.output);
  const total = readUsageNumber(usage?.total);
  const contextKnown = usage?.contextKnown !== false;
  const known = contextKnown && total > 0;
  const percent = known ? Math.min(100, Math.max(0, used / total * 100)) : 0;
  const hue = contextHue(used, total);
  const summary = `${contextKnown ? formatTokenCount(used) : '—'} / ${total > 0 ? formatTokenCount(total) : '—'}`;
  const rows = [
    { key: 'input', label: t('chat:misc.contextInput'), value: readUsageNumber(usage?.inputTokens ?? breakdown.input) },
    { key: 'output', label: t('chat:misc.contextOutput'), value: readUsageNumber(usage?.outputTokens ?? breakdown.output) },
    { key: 'cached', label: t('chat:misc.contextCached'), value: readUsageNumber(usage?.cachedInputTokens ?? breakdown.cachedInputTokens) },
    { key: 'cacheWrite', label: t('chat:misc.contextCacheWrite'), value: readUsageNumber(usage?.cacheWriteInputTokens ?? breakdown.cacheWriteInputTokens) },
    { key: 'reasoning', label: t('chat:misc.contextReasoning'), value: readUsageNumber(usage?.reasoningOutputTokens ?? breakdown.reasoningOutputTokens) },
    { key: 'cumulative', label: t('chat:misc.contextCumulative'), value: readUsageNumber(usage?.cumulativeTokens) },
  ].filter(row => row.value > 0);

  // The preference determines the metric even before the account request resolves.
  const showQuota = codex && display !== 'context';
  const quotaLevel = quota ? (display === 'used' ? quota.usedPercent : 100 - quota.usedPercent) : null;
  const quotaValue = quotaLevel === null ? '–%' : `${Math.round(quotaLevel)}%`;
  const quotaLabel = t(display === 'used' ? 'chat:misc.contextUsed' : 'chat:misc.contextRemaining');
  const capsule = showQuota ? {
    label: quotaLabel,
    value: quotaValue,
    level: quotaLevel ?? 0,
    hue: contextHue(quota?.usedPercent ?? 0, 100),
    buttonTitle: quota
      ? t('chat:misc.quotaButton', { window: quota.name, label: quotaLabel, value: quotaValue })
      : `${t('chat:misc.accountUsage')} ${quotaLabel} ${quotaValue}`,
  } : {
    label: t('chat:misc.contextLabel'),
    value: summary,
    level: percent,
    hue,
    buttonTitle: t('chat:misc.contextUsageButton', { summary }),
  };

  return <>
    <UsageCapsule {...capsule} quotaMode={showQuota} onOpen={() => setOpen(true)} />

    <Modal open={open} onOpenChange={setOpen} title={t(codex ? 'chat:misc.usageTitle' : 'chat:misc.contextUsageTitle')} size="sm" className="composer-context-modal">
      <Modal.Body className="composer-context-modal-body">
        {codex && <>
          <div className="composer-context-display">
            <span>{t('chat:misc.contextDisplay')}</span>
            <LiquidGlassSegmentedControl size="md" aria-label={t('chat:misc.contextDisplay')} value={display}
              items={[
                { value: 'context', label: t('chat:misc.contextLabel') },
                { value: 'remaining', label: t('chat:misc.accountRemaining') },
                { value: 'used', label: t('chat:misc.accountUsed') },
              ]}
              onValueChange={next => { setDisplay(next); remember(DISPLAY_KEY, next); }} />
          </div>
          <section className="composer-quota" aria-label={t('chat:misc.accountUsage')}>
            <strong>{t('chat:misc.accountUsage')}</strong>
            {periods.length === 0 && <p className="composer-context-unavailable">{t('chat:misc.quotaUnavailable')}</p>}
            {periods.map(item => {
              const remaining = 100 - item.usedPercent;
              const remainingText = `${t('chat:misc.contextRemaining')} ${Math.round(remaining)}%`;
              return <div className="composer-quota-row" key={item.key}>
                <div className="composer-quota-heading">
                  <span>{item.name}</span>
                  <strong>{remainingText}</strong>
                </div>
                <div className="composer-quota-track" role="progressbar" aria-label={item.name}
                  aria-valuemin={0} aria-valuemax={100} aria-valuenow={remaining} aria-valuetext={remainingText}>
                  <span style={{ width: `${remaining}%` }} />
                </div>
                {item.resetsAt != null && <span className="composer-quota-reset">
                  {t('chat:misc.quotaResets', { time: new Date(item.resetsAt * 1000).toLocaleString(undefined, {
                    month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit',
                  }) })}
                </span>}
              </div>;
            })}
          </section>
        </>}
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
