import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { api, readApiJson } from '@/shared/api';
import { Button, Dialog, DialogContent, DialogTitle } from '@/shared/ui';
import { ComposerErrorNotice } from '@/modules/chat/composer/ComposerErrorNotice';

/** ForkOperationError opens this native dialog only when a lost fork response needs explicit association. */
export function SessionForkAssociationModal({ sessionId, operationId, onClose, onAssociated }: {
  sessionId: string; operationId: string; onClose: () => void; onAssociated: () => Promise<void>;
}) {
  const { t } = useTranslation('chat');
  // Only the user can identify an inspected native fork after a lost response.
  const [nativeId, setNativeId] = useState('');
  // Keep the association request single and retain its failure in this dialog.
  const [busy, setBusy] = useState(false);
  // A failed association leaves the entered ID available for correction.
  const [error, setError] = useState<string | null>(null);
  return <Dialog open onOpenChange={(open) => { if (!open && !busy) onClose(); }}><DialogContent>
    <DialogTitle>{t('nativeCommands.associate')}</DialogTitle>
    <form className="mt-3 space-y-3" onSubmit={(event) => {
      event.preventDefault(); setBusy(true); setError(null);
      void api.sessionForks.associate(sessionId, operationId, nativeId).then(readApiJson).then(onAssociated).then(onClose)
        .catch((error) => setError(error instanceof Error ? error.message : String(error))).finally(() => setBusy(false));
    }}>
      <p className="text-sm text-muted-foreground">{t('nativeCommands.associateDescription')}</p>
      <input aria-label={t('nativeCommands.nativeId')} value={nativeId} onChange={(event) => setNativeId(event.target.value)} className="w-full rounded-md border bg-background p-2 text-sm" />
      {error && <ComposerErrorNotice title={t('operationError.fork')}><p className="mt-1 break-words">{error}</p></ComposerErrorNotice>}
      <div className="flex justify-end gap-2"><Button type="button" variant="outline" disabled={busy} onClick={onClose}>{t('historyOperation.cancel')}</Button>
        <Button type="submit" disabled={busy || !nativeId.trim()}>{t('nativeCommands.associate')}</Button></div>
    </form>
  </DialogContent></Dialog>;
}
