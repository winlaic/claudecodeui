import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ListTodo, Loader2 } from 'lucide-react';

import { Button } from '@/shared/ui';
import { ComposerErrorNotice } from '@/modules/chat/composer/ComposerErrorNotice';
import { SessionOperationDialog } from '@/modules/chat/modals/SessionOperationDialog';
import type { SessionRestoredInput } from '@/shared/types';

/** NativeQueueInputs uses this native dialog to edit one pending input while retaining its attachments. */
export function NativeQueuedInputEditModal({ input, writable, onClose, onSave }: {
  input: SessionRestoredInput; writable: boolean; onClose: () => void; onSave: (content: string) => Promise<void>;
}) {
  const { t } = useTranslation('chat');
  const inputId = useId();
  // Keep typed changes until the native queue confirms the update.
  const [content, setContent] = useState(input.content);
  // Prevent simultaneous queue updates from this dialog.
  const [busy, setBusy] = useState(false);
  // An update failure leaves the text available for correction and retry.
  const [error, setError] = useState<string | null>(null);
  return <SessionOperationDialog title={t('nativeQueue.editTitle')} description={t('nativeQueue.editDescription')} icon={ListTodo} busy={busy} onClose={onClose}
    footer={<>
      <Button variant="outline" disabled={busy} onClick={onClose}>{t('historyOperation.cancel')}</Button>
      <Button disabled={!writable || busy} onClick={() => {
        setBusy(true); setError(null); void onSave(content).catch((error) => setError(error instanceof Error ? error.message : String(error))).finally(() => setBusy(false));
      }}>{busy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}{t('nativeQueue.save')}</Button>
    </>}>
    <div className="space-y-2">
      <label htmlFor={inputId} className="text-xs font-medium text-muted-foreground">{t('nativeQueue.messageContent')}</label>
      <textarea id={inputId} className="min-h-40 w-full resize-y rounded-xl border border-input bg-background p-3 text-sm leading-6 shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
        value={content} onChange={(event) => setContent(event.target.value)} />
    </div>
    {error && <ComposerErrorNotice title={t('operationError.queue')}><p className="mt-1 break-words">{error}</p></ComposerErrorNotice>}
  </SessionOperationDialog>;
}
