import { useId, useState } from 'react';
import { ArrowDownToLine, ChevronRight, CircleAlert, LockKeyhole, RotateCw, Trash2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import type { PendingChatInput } from '@/shared/types';
import { FailureDetails } from '@/shared/ui/FailureNotice';
import { LiquidGlassButton } from '@/shared/ui';
import QueuedMessageCard from '@/modules/chat/composer/QueuedMessageCard';
import { WriterConflictDialog } from '@/modules/chat/modals/WriterConflictDialog';

type PendingInputCardProps = {
  input: PendingChatInput;
  providerLabel: string;
  /** Native queue entries use their client receipt ID for motion and their queue ID for actions. */
  transitionId?: string;
  canSubmit?: boolean;
  isHead?: boolean;
  onRetryInput?: (input: PendingChatInput) => void;
  onRestoreInput?: (input: PendingChatInput) => void;
  onDiscardInput?: (input: PendingChatInput) => void;
  onRetryWriterConflict?: (input: PendingChatInput, token: string) => Promise<void>;
};

/** Chat queues expose recovery only for the blocking input, leaving later messages in order. */
export default function PendingInputCard({
  input, transitionId, canSubmit = true, isHead = canSubmit,
  onRetryInput, onRestoreInput, onDiscardInput, onRetryWriterConflict,
}: PendingInputCardProps) {
  const { t } = useTranslation('chat');
  const reasonId = useId();
  // Writer recovery always requires a separate confirmation for the actual process.
  const [showWriter, setShowWriter] = useState(false);
  const rejected = input.status === 'failed' || input.status === 'blocked';
  const failed = isHead && rejected;
  const uncertain = isHead && input.status === 'unknown';
  const editable = input.status === 'queued' || rejected;
  const retry = canSubmit && !input.restoration && onRetryInput ? () => onRetryInput(input) : undefined;
  const restore = editable && onRestoreInput ? () => onRestoreInput(input) : undefined;
  const discard = editable && onDiscardInput ? () => onDiscardInput(input) : undefined;
  const occupied = failed && Boolean(input.writerThreadId);
  const canInspect = occupied && canSubmit && !input.restoration && Boolean(onRetryWriterConflict);
  const status = rejected ? 'failed' : input.status === 'queued' && !canSubmit ? 'waiting' : input.status;
  const retryLabel = t(uncertain ? 'submissionQueue.checkReceipt' : 'submissionQueue.retry');
  return <>
    {/* A fresh failure starts closed, even when a retry preserves the message ID. */}
    <QueuedMessageCard key={failed ? input.messageId : undefined} content={input.content} status={input.status} failed={failed}
      description={t('submissionQueue.' + status)} transitionId={transitionId ?? input.messageId}
      attachmentCount={input.uploadedAttachments.length || input.attachments.length}
      onSend={input.delivery === 'queue' && input.status === 'queued' ? retry : undefined}
      onEdit={failed ? undefined : restore} onDelete={failed ? undefined : discard}>
      {(failed || uncertain) && (
        <div className="submission-queue-feedback">
          <div id={reasonId} role="status" className={canInspect ? 'sr-only' : 'submission-queue-reason'}>
            {!canInspect && <CircleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />}
            <span dir="auto">{occupied ? t('submissionQueue.writerOccupied')
              : t(uncertain ? 'submissionQueue.unknown' : 'submissionQueue.failed')}</span>
          </div>
          {canInspect && (
            <LiquidGlassButton type="button" size="md" icon={<LockKeyhole aria-hidden />}
              aria-haspopup="dialog" aria-expanded={showWriter} aria-describedby={reasonId}
              title={t('submissionQueue.writerOccupied')} onClick={() => setShowWriter(true)}>
              {t('submissionQueue.sessionInUse')}
              <ChevronRight aria-hidden className="opacity-50" />
            </LiquidGlassButton>
          )}
          <div className="submission-queue-actions">
            {retry && (uncertain
              ? <LiquidGlassButton type="button" size="md" onClick={retry} aria-label={retryLabel} title={retryLabel}>
                {t('historyOperation.reconcile')}
              </LiquidGlassButton>
              : <LiquidGlassButton type="button" size="md" icon={<RotateCw />} onClick={retry} aria-label={retryLabel} title={retryLabel} />)}
            {restore && <LiquidGlassButton type="button" size="md" icon={<ArrowDownToLine />} onClick={restore}
              aria-label={t('submissionQueue.withdraw')} title={t('submissionQueue.withdraw')} />}
            {discard && <LiquidGlassButton type="button" size="md" icon={<Trash2 />} onClick={discard}
              aria-label={t('submissionQueue.discard')} title={t('submissionQueue.discard')} />}
          </div>
          {!occupied && input.error && <FailureDetails details={input.error} />}
        </div>
      )}
    </QueuedMessageCard>
    {showWriter && onRetryWriterConflict && <WriterConflictDialog input={input} onRetry={onRetryWriterConflict} onClose={() => setShowWriter(false)} />}
  </>;
}
