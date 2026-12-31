import { useState } from 'react';
import { ArrowDownToLine, CircleAlert, RotateCw, Trash2, Unplug } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import type { PendingChatInput } from '@/shared/types';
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

/** Only the blocking input needs visible recovery controls. Later messages retain their queue order. */
export default function PendingInputCard({
  input, transitionId, canSubmit = true, isHead = canSubmit,
  onRetryInput, onRestoreInput, onDiscardInput, onRetryWriterConflict,
}: PendingInputCardProps) {
  const { t } = useTranslation('chat');
  // Writer recovery always requires a separate confirmation for the actual process.
  const [showWriter, setShowWriter] = useState(false);
  const rejected = input.status === 'failed' || input.status === 'blocked';
  const failed = isHead && rejected;
  const uncertain = isHead && input.status === 'unknown';
  const editable = input.status === 'queued' || rejected;
  const retry = canSubmit && !input.restoration && onRetryInput ? () => onRetryInput(input) : undefined;
  const restore = editable && onRestoreInput ? () => onRestoreInput(input) : undefined;
  const discard = editable && onDiscardInput ? () => onDiscardInput(input) : undefined;
  const repair = failed && input.writerThreadId && canSubmit && !input.restoration && onRetryWriterConflict;
  const status = rejected ? 'failed' : input.status === 'queued' && !canSubmit ? 'waiting' : input.status;
  const retryLabel = t(uncertain ? 'submissionQueue.checkReceipt' : 'submissionQueue.retry');
  return <>
    <QueuedMessageCard content={input.content} status={input.status} failed={failed}
      description={t('submissionQueue.' + status)} transitionId={transitionId ?? input.messageId}
      attachmentCount={input.uploadedAttachments.length || input.attachments.length}
      onSend={input.delivery === 'queue' && input.status === 'queued' ? retry : undefined}
      onEdit={failed ? undefined : restore} onDelete={failed ? undefined : discard}>
      {(failed || uncertain) && (
        <div className="submission-queue-feedback">
          <div role="status" className="submission-queue-reason">
            <CircleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
            <span dir="auto">{failed && input.writerThreadId ? t('submissionQueue.writerOccupied')
              : input.error || t(uncertain ? 'submissionQueue.unknown' : 'submissionQueue.failed')}</span>
          </div>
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
          {repair && <LiquidGlassButton type="button" variant="glass" destructive size="md"
            className="submission-queue-repair h-auto min-h-10 max-w-full gap-2 px-3 py-2 text-xs font-medium"
            onClick={() => setShowWriter(true)}>
            <Unplug className="shrink-0" aria-hidden />
            <span className="min-w-0 whitespace-normal break-words leading-5">{t('submissionQueue.repair')}</span>
          </LiquidGlassButton>}
        </div>
      )}
    </QueuedMessageCard>
    {showWriter && onRetryWriterConflict && <WriterConflictDialog input={input} onRetry={onRetryWriterConflict} onClose={() => setShowWriter(false)} />}
  </>;
}
