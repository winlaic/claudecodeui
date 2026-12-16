import { useTranslation } from 'react-i18next';

import type { PendingChatInput } from '@/shared/types';

import '@/modules/chat/composer/composerPendingCard.css';

type PendingInputCardProps = {
  input: PendingChatInput;
  /** The provider's display name, e.g. "Claude". */
  providerLabel: string;
};

/**
 * ChatComposer shows submitted inputs here while acceptance or steering
 * delivery remains unresolved, keeping them out of conversation history.
 */
export default function PendingInputCard({ input, providerLabel }: PendingInputCardProps) {
  const { t } = useTranslation('chat');
  const attachmentCount = input.uploadedAttachments.length || input.attachments.length;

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
