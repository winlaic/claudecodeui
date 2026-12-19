import { useTranslation } from 'react-i18next';
import { useState } from 'react';
import { LockKeyhole } from 'lucide-react';

import type { PendingChatInput } from '@/shared/types';
import { Button } from '@/shared/ui';
import { WriterConflictDialog } from '@/modules/chat/modals/WriterConflictDialog';

import '@/modules/chat/composer/composerPendingCard.css';

type PendingInputCardProps = {
  input: PendingChatInput;
  /** The provider's display name, e.g. "Claude". */
  providerLabel: string;
  onRetryWriterConflict?: (input: PendingChatInput, token: string) => Promise<void>;
  onRestoreWriterConflict?: (input: PendingChatInput) => void;
};

/**
 * ChatComposer shows submitted inputs here while acceptance or steering
 * delivery remains unresolved, keeping them out of conversation history.
 */
export default function PendingInputCard({ input, providerLabel, onRetryWriterConflict, onRestoreWriterConflict }: PendingInputCardProps) {
  const { t } = useTranslation('chat');
  // The writer is inspected only after the user opens the explicit recovery action.
  const [showWriter, setShowWriter] = useState(false);
  const attachmentCount = input.uploadedAttachments.length || input.attachments.length;

  if (input.status === 'blocked') return <>
    <div className="chat-content-width mx-auto mb-2 rounded-xl border border-border/70 bg-muted/25 px-3 py-3">
      <div className="flex items-start gap-2.5">
        <LockKeyhole className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
        <div className="min-w-0 flex-1 space-y-1.5">
          <p className="text-xs font-medium text-foreground/85">{t('writerRecovery.blockedTitle')}</p>
          <p className="text-xs leading-5 text-muted-foreground">{t('writerRecovery.blockedDescription')}</p>
          <p className="max-h-20 overflow-y-auto whitespace-pre-wrap break-words text-sm text-foreground/80">{input.content}</p>
          {attachmentCount > 0 && <p className="text-xs text-muted-foreground">{t('input.steer.attachments', { count: attachmentCount })}</p>}
          <div className="flex flex-wrap gap-1.5 pt-1">
            {onRetryWriterConflict && <Button type="button" variant="secondary" size="sm" className="h-8 rounded-lg text-xs" onClick={() => setShowWriter(true)}>{t('writerRecovery.inspect')}</Button>}
            {onRestoreWriterConflict && <Button type="button" variant="ghost" size="sm" className="h-8 rounded-lg text-xs text-muted-foreground" onClick={() => onRestoreWriterConflict(input)}>{t('writerRecovery.restore')}</Button>}
          </div>
        </div>
      </div>
    </div>
    {showWriter && onRetryWriterConflict && <WriterConflictDialog input={input} onRetry={onRetryWriterConflict} onClose={() => setShowWriter(false)} />}
  </>;

  return (
    <div className="composer-pending-card settings-content-enter chat-content-width mx-auto mb-2 rounded-xl border px-3 py-2">
      <div className="flex items-start gap-2.5">
        <span className="mt-1.5 h-1.5 w-1.5 shrink-0 animate-pulse rounded-full bg-primary" aria-hidden />

        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wide text-primary/80">
            <span>{input.delivery === 'send'
              ? t('input.pending.label', { defaultValue: 'Pending send' })
              : t('input.steer.label', { defaultValue: 'Steering' })}</span>
            <span className="normal-case text-muted-foreground/70" role="status">
              · {input.status === 'sending'
                ? t('input.steer.sending', { defaultValue: 'Sending…' })
                : input.status === 'unknown'
                ? t('input.steer.unknown', { defaultValue: 'Checking delivery; your message is preserved. Do not send it again yet.' })
                : t('input.steer.willRead', { provider: providerLabel, defaultValue: '{{provider}} reads it at its next tool call' })}
            </span>
          </div>
          <p className="mt-0.5 max-h-28 overflow-y-auto whitespace-pre-wrap break-words text-sm text-foreground/90">
            {input.content}
          </p>
          {attachmentCount > 0 && (
            <p className="mt-0.5 text-xs text-muted-foreground">
              {t('input.steer.attachments', { count: attachmentCount, defaultValue: '{{count}} files attached' })}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
