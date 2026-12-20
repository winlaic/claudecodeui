import { useTranslation } from 'react-i18next';
import { ArrowDownToLine, Clock3, RotateCw, XIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { useQueuedMessageSource } from '@/modules/chat/hooks/useQueuedMessageMotion';

import '@/modules/chat/composer/asyncQuestionCards.css';
import '@/modules/chat/composer/composerPendingCard.css';

type QueuedMessageCardProps = {
  content: string;
  transitionId?: string;
  attachmentCount?: number;
  onEdit?: () => void;
  onDelete?: () => void;
  description?: string;
  actions?: ReactNode;
};

/**
 * Rendered by chat's ChatComposer and NativeQueueInputs to show the message queued for a busy
 * session (every follow-up queued so far, joined), with edit and delete
 * actions before it is auto-sent.
 */
export default function QueuedMessageCard({
  content,
  transitionId,
  attachmentCount = 0,
  onEdit,
  onDelete,
  description,
  actions,
}: QueuedMessageCardProps) {
  const { t } = useTranslation('chat');
  const motionRef = useQueuedMessageSource(transitionId);

  return (
    <div ref={motionRef} className="pending-interaction-card composer-pending-card settings-content-enter chat-content-width">
      <div className="async-question-card-header submission-queue-header">
        <Clock3 className="h-4 w-4 shrink-0 text-primary" aria-hidden />
        <div className="min-w-0 flex-1">
          <p className="text-xs font-medium text-foreground">{t('input.queue.label', { defaultValue: 'Queued' })}</p>
          <p className="text-xs text-muted-foreground">{description ?? t('input.queue.willSend', { defaultValue: 'Will send when this finishes' })}</p>
        </div>

        <div className="flex shrink-0 items-center gap-0.5">
          <button type="button" disabled aria-label={t('submissionQueue.retry')} title={t('submissionQueue.accepted')}
            className="async-question-card-action opacity-30"><RotateCw className="h-3.5 w-3.5" aria-hidden /></button>
          {onEdit && <button
            type="button"
            onClick={onEdit}
            aria-label={t('submissionQueue.withdraw')}
            title={t('submissionQueue.withdraw')}
            className="async-question-card-action hover:bg-foreground/5 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <ArrowDownToLine className="h-3.5 w-3.5" aria-hidden />
          </button>}
          {onDelete && <button
            type="button"
            onClick={onDelete}
            aria-label={t('submissionQueue.discard')}
            title={t('submissionQueue.discard')}
            className="async-question-card-action hover:bg-destructive/10 hover:text-destructive focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <XIcon className="h-3.5 w-3.5" />
          </button>}
        </div>
      </div>
      <div className="submission-queue-body">
        {/* Keep every joined follow-up readable and keyboard-scrollable. */}
        <p tabIndex={0} className="max-h-28 overflow-y-auto whitespace-pre-wrap break-words rounded-sm text-[13px] leading-5 text-foreground/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{content}</p>
        {attachmentCount > 0 && <p className="mt-1 text-xs text-muted-foreground">{attachmentCount} {attachmentCount === 1 ? 'file' : 'files'} attached</p>}
      {actions && <div className="mt-1 flex flex-wrap items-center justify-end gap-1">{actions}</div>}
      </div>
    </div>
  );
}
