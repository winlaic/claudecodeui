import { useTranslation } from 'react-i18next';
import { ArrowDownToLine, RotateCw, XIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { useQueuedMessageSource } from '@/modules/chat/hooks/useQueuedMessageMotion';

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
    <div ref={motionRef} className="composer-pending-card settings-content-enter mx-auto mb-2 chat-content-width rounded-xl px-3 py-2">
      <div className="flex items-start gap-2.5">
        <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-primary/60" aria-hidden />

        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wide text-primary/70">
            <span>{t('input.queue.label', { defaultValue: 'Queued' })}</span>
            <span className="normal-case text-muted-foreground/60">
              · {description ?? t('input.queue.willSend', { defaultValue: 'Will send when this finishes' })}
            </span>
          </div>
          {/* Follow-ups queued while one waits are joined into this message, so
              it scrolls instead of clamping: everything that will be sent stays
              readable, with each follow-up on its own lines. Focusable, so it
              can also be scrolled from the keyboard. */}
          <p
            tabIndex={0}
            className="mt-0.5 max-h-28 overflow-y-auto whitespace-pre-wrap break-words rounded-sm text-sm text-foreground/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {content}
          </p>
          {attachmentCount > 0 && (
            <p className="mt-0.5 text-xs text-muted-foreground">
              {attachmentCount} {attachmentCount === 1 ? 'file' : 'files'} attached
            </p>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-0.5">
          <button type="button" disabled aria-label={t('submissionQueue.retry')} title={t('submissionQueue.accepted')}
            className="rounded-md p-1.5 text-muted-foreground opacity-30"><RotateCw className="h-3.5 w-3.5" aria-hidden /></button>
          {onEdit && <button
            type="button"
            onClick={onEdit}
            aria-label={t('submissionQueue.withdraw')}
            title={t('submissionQueue.withdraw')}
            className="rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
          >
            <ArrowDownToLine className="h-3.5 w-3.5" aria-hidden />
          </button>}
          {onDelete && <button
            type="button"
            onClick={onDelete}
            aria-label={t('submissionQueue.discard')}
            title={t('submissionQueue.discard')}
            className="rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive"
          >
            <XIcon className="h-3.5 w-3.5" />
          </button>}
        </div>
      </div>
      {actions && <div className="mt-1 flex flex-wrap items-center justify-end gap-1">{actions}</div>}
    </div>
  );
}
