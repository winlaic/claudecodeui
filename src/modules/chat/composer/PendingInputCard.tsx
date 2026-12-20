import { useState } from 'react';
import { ArrowDownToLine, CircleAlert, Clock3, Loader2, RotateCw, Unplug, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import type { PendingChatInput } from '@/shared/types';
import { Button } from '@/shared/ui';
import { WriterConflictDialog } from '@/modules/chat/modals/WriterConflictDialog';
import { useQueuedMessageSource } from '@/modules/chat/hooks/useQueuedMessageMotion';
import '@/modules/chat/composer/asyncQuestionCards.css';
import '@/modules/chat/composer/composerPendingCard.css';

type PendingInputCardProps = {
  input: PendingChatInput;
  providerLabel: string;
  /** Native queue entries use their client receipt ID for motion and their queue ID for actions. */
  transitionId?: string;
  canSubmit?: boolean;
  onRetryInput?: (input: PendingChatInput) => void;
  onRestoreInput?: (input: PendingChatInput) => void;
  onDiscardInput?: (input: PendingChatInput) => void;
  onRetryWriterConflict?: (input: PendingChatInput, token: string) => Promise<void>;
};

/** ChatComposer and native queues share one pending card, with explicit retry, withdrawal and discard actions. */
export default function PendingInputCard({ input, transitionId, canSubmit = true, onRetryInput, onRestoreInput, onDiscardInput, onRetryWriterConflict }: PendingInputCardProps) {
  const { t } = useTranslation('chat');
  const motionRef = useQueuedMessageSource(transitionId ?? input.messageId);
  // Inspecting a conflicting writer is an explicit action and never terminates it without confirmation.
  const [showWriter, setShowWriter] = useState(false);
  const failed = ['failed', 'blocked', 'unknown'].includes(input.status);
  const editable = ['queued', 'failed', 'blocked'].includes(input.status);
  const discardable = editable;
  const retryable = !input.restoration && (editable || input.status === 'unknown');
  const attachments = input.uploadedAttachments.length || input.attachments.length;
  const actionClass = 'async-question-card-action hover:bg-foreground/5 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default disabled:opacity-30';
  const status = input.status === 'queued' ? canSubmit ? 'queued' : 'waiting' : input.status === 'blocked' ? 'failed' : input.status;
  return <>
    <div ref={motionRef} data-failed={failed} data-status={input.status} className="pending-interaction-card composer-pending-card chat-content-width">
      <div className="async-question-card-header submission-queue-header">
        <div className="submission-queue-status flex min-w-0 flex-1 items-center gap-2">
            {['sending', 'restoring', 'discarding'].includes(input.status) && <Loader2 className="h-3 w-3 animate-spin motion-reduce:animate-none" aria-hidden />}
            {!['sending', 'restoring', 'discarding'].includes(input.status) && (failed ? <CircleAlert className="h-4 w-4 shrink-0" aria-hidden /> : <Clock3 className="h-4 w-4 shrink-0" aria-hidden />)}
            <span className="text-xs font-medium text-foreground">{t('submissionQueue.' + status)}</span>
        </div>
        <div className="flex shrink-0 items-center gap-0.5">
          <button type="button" className={actionClass} disabled={!onRetryInput || !canSubmit || !retryable} onClick={() => onRetryInput?.(input)}
            aria-label={t('submissionQueue.retry')} title={t(input.status === 'unknown' ? 'submissionQueue.checkReceipt' : 'submissionQueue.retry')}><RotateCw className="h-3.5 w-3.5" aria-hidden /></button>
          <button type="button" className={actionClass} disabled={!onRestoreInput || !editable} onClick={() => onRestoreInput?.(input)}
            aria-label={t('submissionQueue.withdraw')} title={t(editable ? 'submissionQueue.withdraw' : 'submissionQueue.waitForReceipt')}><ArrowDownToLine className="h-3.5 w-3.5" aria-hidden /></button>
          <button type="button" className={actionClass + ' hover:text-destructive'} disabled={!onDiscardInput || !discardable} onClick={() => onDiscardInput?.(input)}
            aria-label={t('submissionQueue.discard')} title={t(input.status === 'unknown' ? 'submissionQueue.discardUnconfirmed' : discardable ? 'submissionQueue.discard' : 'submissionQueue.waitForReceipt')}><X className="h-3.5 w-3.5" aria-hidden /></button>
        </div>
      </div>
      <div className="submission-queue-body">
      <p className="max-h-28 overflow-y-auto whitespace-pre-wrap break-words text-[13px] leading-5 text-foreground/90">{input.content}</p>
      {attachments > 0 && <p className="mt-1 text-xs text-muted-foreground">{t('input.steer.attachments', { count: attachments })}</p>}
      {failed && <p role="status" title={input.error} className="mt-0.5 max-h-16 overflow-y-auto break-words text-xs leading-5 text-destructive/80 dark:text-red-300/80">{input.writerThreadId && input.status !== 'unknown' ? t('submissionQueue.writerOccupied') : input.error ?? t('submissionQueue.failure')}</p>}
      {failed && input.writerThreadId && onRetryWriterConflict && <Button type="button" variant="ghost"
        className="submission-queue-repair mt-2 h-auto min-h-10 w-full gap-2 rounded-lg bg-destructive/[0.07] px-3 py-2 text-xs font-medium text-destructive/90 hover:bg-destructive/[0.12] hover:text-destructive dark:text-red-200/90 dark:hover:text-red-200"
        disabled={!canSubmit || !editable} onClick={() => setShowWriter(true)}>
        <Unplug className="shrink-0" aria-hidden />
        <span className="min-w-0 whitespace-normal break-words leading-5">{t('submissionQueue.repair')}</span>
      </Button>}
      </div>
    </div>
    {showWriter && onRetryWriterConflict && <WriterConflictDialog input={input} onRetry={onRetryWriterConflict} onClose={() => setShowWriter(false)} />}
  </>;
}
