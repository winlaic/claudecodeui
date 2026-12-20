import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { copyTextToClipboard } from '@/shared/utils';
import { ToolIcon } from '@/modules/chat/tools/ToolIcon';
import { ToolStatusBadge } from '@/modules/chat/tools/ToolStatusBadge';
import type { ToolStatus } from '@/shared/types';

type ActionType = 'copy' | 'open-file' | 'jump-to-results' | 'none';

type OneLineDisplayProps = {
  toolName: string;
  icon?: string;
  label?: string;
  value: string;
  secondary?: string;
  action?: ActionType;
  onAction?: () => void;
  style?: string;
  wrapText?: boolean;
  colorScheme?: {
    primary?: string;
    secondary?: string;
    background?: string;
    border?: string;
    icon?: string;
  };
  resultId?: string;
  toolResult?: any;
  toolId?: string;
  status?: ToolStatus;
};

/**
 * Unified one-line display for simple tool inputs and results
 * Used by: Bash, Read, Grep/Glob (minimized), TodoRead, etc.
 *
 * Rendered by chat's ToolRenderer for tools configured as single-line.
 */
export const OneLineDisplay: React.FC<OneLineDisplayProps> = ({
  toolName,
  label,
  value,
  secondary,
  action = 'none',
  onAction,
  style,
  wrapText = false,
  toolResult,
  toolId,
  status,
}) => {
  const { t } = useTranslation();
  // A short confirmation belongs to this row's copy action.
  const [copied, setCopied] = useState(false);
  const isTerminal = style === 'terminal';

  const handleAction = async () => {
    if (action === 'copy' && value) {
      const didCopy = await copyTextToClipboard(value);
      if (!didCopy) return;
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } else if (onAction) {
      onAction();
    }
  };

  const renderCopyButton = () => (
    <button
      onClick={handleAction}
      className="ml-1 flex-shrink-0 rounded-full bg-muted/60 px-1.5 py-1 text-muted-foreground/40 opacity-0 transition-all hover:text-muted-foreground focus-visible:opacity-100 group-hover:opacity-100"
      title={t('chat:misc.copyToClipboard')}
      aria-label={t('chat:misc.copyToClipboard')}
    >
      {copied ? (
        <svg className="h-3 w-3 text-green-500" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
        </svg>
      ) : (
        <svg className="h-3 w-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 12h8a2 2 0 002-2v-8a2 2 0 00-2-2h-8a2 2 0 00-2 2v8a2 2 0 002 2z" />
        </svg>
      )}
    </button>
  );

  if (action === 'open-file') {
    const displayName = value.split('/').pop() || value;
    return (
      <div className="transcript-tool-row group">
        <ToolIcon toolName={toolName} />
        <span className="shrink-0 font-medium">{label || toolName}</span>
        <button type="button" onClick={handleAction} title={value}
          className="min-w-0 truncate rounded font-mono text-left hover:text-foreground hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          {displayName}
        </button>
        {status && <ToolStatusBadge status={status} className="ml-auto" />}
      </div>
    );
  }

  return (
    <div className="transcript-tool-row group">
      <ToolIcon toolName={toolName} />
      <span className="shrink-0 font-medium">{label || toolName}</span>
      <span className={wrapText && !isTerminal ? 'min-w-0 flex-1 whitespace-pre-wrap break-words font-mono' : 'min-w-0 flex-1 truncate font-mono'}>{value}</span>
      {secondary && <span className="hidden shrink-0 text-[11px] text-muted-foreground/70 sm:inline">{secondary}</span>}
      {status && <ToolStatusBadge status={status} />}
      {action === 'copy' && renderCopyButton()}
      {action === 'jump-to-results' && toolResult && (
        <a href={'#tool-result-' + toolId} aria-label={t('chat:tools.result')} className="rounded text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          <svg className="h-3.5 w-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden>
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="m9 5 7 7-7 7" />
          </svg>
        </a>
      )}
    </div>
  );
};
