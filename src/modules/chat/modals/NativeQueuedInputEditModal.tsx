import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { Button, Dialog, DialogContent, DialogTitle } from '@/shared/ui';
import { ComposerErrorNotice } from '@/modules/chat/composer/ComposerErrorNotice';
import type { SessionRestoredInput } from '@/shared/types';

/** NativeQueueInputs uses this native dialog to edit one pending input while retaining its attachments. */
export function NativeQueuedInputEditModal({ input, writable, onClose, onSave }: {
  input: SessionRestoredInput; writable: boolean; onClose: () => void; onSave: (content: string) => Promise<void>;
}) {
  const { t } = useTranslation('chat');
  // Keep typed changes until the native queue confirms the update.
  const [content, setContent] = useState(input.content);
  // Prevent simultaneous queue updates from this dialog.
  const [busy, setBusy] = useState(false);
  // An update failure leaves the text available for correction and retry.
  const [error, setError] = useState<string | null>(null);
  return <Dialog open onOpenChange={(open) => { if (!open && !busy) onClose(); }}><DialogContent>
    <DialogTitle>{t('nativeQueue.edit')}</DialogTitle>
    <textarea className="mt-3 min-h-32 w-full rounded-md border bg-background p-2 text-sm" value={content} onChange={(event) => setContent(event.target.value)} />
    {error && <div className="mt-2"><ComposerErrorNotice title={t('operationError.queue')}><p className="mt-1 break-words">{error}</p></ComposerErrorNotice></div>}
    <div className="mt-3 flex justify-end gap-2"><Button variant="outline" disabled={busy} onClick={onClose}>{t('historyOperation.cancel')}</Button>
      <Button disabled={!writable || busy} onClick={() => {
        setBusy(true); setError(null); void onSave(content).catch((error) => setError(error instanceof Error ? error.message : String(error))).finally(() => setBusy(false));
      }}>{t('nativeQueue.save')}</Button></div>
  </DialogContent></Dialog>;
}
