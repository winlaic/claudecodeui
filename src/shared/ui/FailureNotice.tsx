import { useState, type ReactNode } from 'react';
import { Button } from 'glisse';
import { Check, ChevronRight, CircleAlert, CloudOff, Copy, RefreshCw, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { copyTextToClipboard } from '@/shared/utils';

type FailureNoticeProps = {
  title: string;
  description?: string;
  details?: unknown;
  onRetry?: () => void;
  retryLabel?: string;
  onDismiss?: () => void;
  dismissLabel?: string;
  actions?: ReactNode;
  compact?: boolean;
};

// Only allow diagnostic fields, never serialize an entire response, request or session.
function diagnosticText(details: unknown) {
  const fields = details && typeof details === 'object' ? details as Record<string, unknown> : {};
  const raw = typeof details === 'string' ? details : typeof fields.message === 'string' ? fields.message : '';
  const message = raw.replace(/(?:<!doctype html|<html\b)[\s\S]*/i, '')
    .replace(/(Bearer\s+|[?&](?:token|access_token|key|api_key|signature)=)[^\s&]+/gi, '$1…').trim();
  return [
    typeof fields.status === 'number' && !message.includes(String(fields.status)) && `HTTP ${fields.status}`,
    typeof fields.code === 'string' && fields.code,
    message,
    typeof fields.requestId === 'string' && fields.requestId,
  ].filter(Boolean).join('\n').slice(0, 4096);
}

function failureKind(message: string) {
  if (/\b(?:408|504|TimeoutError)\b|timed? ?out/i.test(message)) return 'timeout';
  if (/\b429\b|too many requests/i.test(message)) return 'rateLimit';
  if (/\b(?:50[0-9]|52[0-9])\b|bad gateway|service unavailable/i.test(message)) return 'service';
  if (/failed to fetch|network ?error|load failed|connection failed|offline/i.test(message)) return 'network';
  if (/INVALID_RESPONSE|not valid JSON|Unexpected (?:token|end of JSON)/i.test(message)) return 'invalidResponse';
  return null;
}

/** Chat, files and workspace failures keep optional diagnostics out of the primary message. */
export function FailureDetails({ details }: { details: unknown }) {
  const { t } = useTranslation('common');
  const text = diagnosticText(details);
  // Bind feedback to the exact text copied, even if a second failure replaces the first.
  const [copy, setCopy] = useState<{ text: string; ok: boolean }>();
  if (!text) return null;
  const copied = copy?.text === text && copy.ok;
  const label = t(copied ? 'failure.copied' : 'failure.copy');
  return <details key={text} className="group/diagnostics min-w-0 max-w-full text-start text-xs text-muted-foreground">
    <summary className="inline-flex min-h-8 cursor-pointer list-none items-center gap-1 rounded-md hover:text-foreground [&::-webkit-details-marker]:hidden">
      <ChevronRight size={14} aria-hidden className="rtl:rotate-180 group-open/diagnostics:rotate-90 rtl:group-open/diagnostics:rotate-90" />
      {t('failure.details')}
    </summary>
    <div className="flex min-w-0 items-start gap-2 rounded-xl bg-foreground/5 p-2">
      <pre dir="auto" className="m-0 max-h-36 min-w-0 flex-1 select-text overflow-auto whitespace-pre-wrap p-1 font-mono leading-relaxed [overflow-wrap:anywhere]">{text}</pre>
      <Button type="button" size="md" icon={copied ? <Check /> : <Copy />} aria-label={label} title={label}
        onClick={async () => setCopy({ text, ok: await copyTextToClipboard(text) })} />
    </div>
    {copy?.text === text && <span role="status" className={copied ? 'sr-only' : 'block pt-1'}>{copied ? label : t('failure.copyFailed')}</span>}
  </details>;
}

/** Shared by auth, chat, files, sidebar and settings for recoverable failures in place. */
export function FailureNotice({ title, description, details, onRetry, retryLabel, onDismiss, dismissLabel, actions, compact }: FailureNoticeProps) {
  const { t, i18n } = useTranslation('common');
  const text = diagnosticText(details);
  const kind = failureKind(text);
  const hint = description || (kind && t('failure.' + kind));
  const Icon = kind === 'network' || kind === 'service' || kind === 'timeout' ? CloudOff : CircleAlert;
  return <div role="alert" dir={i18n?.dir?.()} className={compact
    ? 'flex w-full min-w-0 items-start gap-2.5 rounded-2xl border border-foreground/10 bg-foreground/[.035] p-3 text-start text-foreground'
    : 'mx-auto flex w-full min-w-0 max-w-md flex-col items-center gap-3 px-4 py-6 text-center text-foreground'}>
    <Icon aria-hidden size={compact ? 18 : 32} strokeWidth={compact ? 1.8 : 1.45}
      className={compact ? 'mt-0.5 shrink-0 text-amber-700 dark:text-amber-400' : 'text-muted-foreground'} />
    <div className={compact ? 'min-w-0 flex-1' : 'flex w-full min-w-0 flex-col items-center'}>
      <div className="min-w-0 max-w-full [overflow-wrap:anywhere]">
        <p className={compact ? 'text-sm font-medium leading-5' : 'text-base font-semibold'}>{title}</p>
        {hint && hint !== title && <p className="mt-1 text-sm leading-relaxed text-muted-foreground">{hint}</p>}
      </div>
      {(onRetry || actions) && <div className={`flex flex-wrap items-center gap-2 ${compact ? 'mt-2' : 'mt-4 justify-center'}`}>
        {onRetry && <Button type="button" size={compact ? 'md' : 'lg'} icon={<RefreshCw />} onClick={onRetry}>
          {retryLabel || t('buttons.retry')}
        </Button>}
        {actions}
      </div>}
      {text && text !== title && text !== hint && <div className="mt-1 min-w-0 max-w-full"><FailureDetails details={text} /></div>}
    </div>
    {onDismiss && <Button type="button" size="sm" icon={<X />} aria-label={dismissLabel ?? t('buttons.close')} onClick={onDismiss} />}
  </div>;
}
