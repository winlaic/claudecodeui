import { useEffect, useRef, useState } from 'react';
import type { MouseEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronRight, Copy, Check, Terminal } from 'lucide-react';

import { cn, copyTextToClipboard } from '@/shared/utils';
import { ToolStatusBadge } from '@/modules/chat/tools/ToolStatusBadge';
import { useIsExportingTranscript } from '@/modules/chat/context/TranscriptRenderContext';
import type { ToolStatus } from '@/shared/types';

type BashCommandDisplayProps = {
  command: string;
  description?: string;
  /** Combined stdout/stderr from the tool result (empty while running). */
  output?: string;
  isError?: boolean;
  status?: ToolStatus;
  defaultOpen?: boolean;
};

/** ToolRenderer uses the shared disclosure for a shell command and its output. */
export function BashCommandDisplay({ command, description, output, isError = false, status, defaultOpen = false }: BashCommandDisplayProps) {
  const { t } = useTranslation('chat');
  const trimmedOutput = (output || '').replace(/\s+$/, '');
  const hasOutput = trimmedOutput.length > 0;
  const outputLineCount = hasOutput ? trimmedOutput.split('\n').length : 0;
  const isRunning = status === 'running';
  const isExporting = useIsExportingTranscript();
  // Preserve the reader's disclosure choice as command output arrives.
  const [openState, setOpen] = useState(false);
  const open = openState || isExporting;
  // Briefly acknowledge copying without changing the disclosure state.
  const [copied, setCopied] = useState(false);

  // Apply explicit auto-open once output arrives; subsequent toggles belong to the reader.
  const autoAppliedRef = useRef(false);
  useEffect(() => {
    if (!autoAppliedRef.current && hasOutput && defaultOpen) {
      autoAppliedRef.current = true;
      setOpen(true);
    }
  }, [hasOutput, defaultOpen]);

  const handleCopy = async (event: MouseEvent) => {
    event.stopPropagation();
    if (!await copyTextToClipboard(command)) return;
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className="transcript-disclosure group/cmd" data-state={open ? 'open' : 'closed'}>
      <button type="button" aria-expanded={open} onClick={() => setOpen(current => !current)}
        title={description || command} className="transcript-disclosure-header">
        <Terminal aria-hidden className="transcript-disclosure-icon" />
        <span className={cn('transcript-disclosure-title', !description && 'font-mono', isExporting && 'whitespace-normal break-words')}>
          {description || command}
        </span>
        {(status || isError) && <ToolStatusBadge status={status ?? 'error'} />}
        {!open && hasOutput && !isRunning && (
          <span className="shrink-0 text-[10px] tabular-nums text-muted-foreground/60">
            {outputLineCount} {outputLineCount === 1 ? 'line' : 'lines'}
          </span>
        )}
        {!isExporting && <span aria-hidden className="w-5 shrink-0" />}
        <ChevronRight aria-hidden className="transcript-disclosure-chevron" />
      </button>
      {!isExporting && (
        <button type="button" onClick={handleCopy}
          className="absolute right-8 top-3 rounded-full bg-muted/60 px-1.5 py-0.5 text-muted-foreground/60 opacity-0 transition-opacity hover:bg-muted hover:text-foreground focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring group-hover/cmd:opacity-100 sm:top-1"
          title={t('misc.copyCommand')} aria-label={t('misc.copyCommand')}>
          {copied ? <Check className="h-3.5 w-3.5 text-emerald-500" /> : <Copy className="h-3.5 w-3.5" />}
        </button>
      )}
      {open && (
        <div className="transcript-disclosure-content space-y-3">
          <section className="space-y-1.5">
            <h4 className="text-[11px] font-medium text-muted-foreground">{t('tools.invocation.code')}</h4>
            <pre className="overflow-auto whitespace-pre-wrap break-words rounded-md bg-muted/40 p-3 font-mono text-[11px] leading-5 text-foreground/80">{command}</pre>
          </section>
          <section className="space-y-1.5">
            <h4 className="text-[11px] font-medium text-muted-foreground">{t('tools.invocation.output')}</h4>
            {hasOutput ? (
              <pre className={cn('overflow-auto whitespace-pre-wrap break-words rounded-md bg-muted/40 p-3 font-mono text-[11px] leading-5',
                !isExporting && 'max-h-80', isError ? 'text-destructive' : 'text-foreground/80')}>{trimmedOutput}</pre>
            ) : (
              <p className="text-xs text-muted-foreground/70">{t(isRunning ? 'tools.invocation.pending' : 'tools.invocation.empty')}</p>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
