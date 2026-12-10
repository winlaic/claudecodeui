import { useTranslation } from 'react-i18next';

import { Button, Dialog, DialogContent, DialogTitle } from '@/shared/ui';
import type { SessionHistoryConfirmation } from '@/shared/types';

/** ChatInterface displays the exact history and pending-input impact before accepting native revert or edit. */
export function SessionHistoryPreviewModal({ confirmation, onResolve }: { confirmation: SessionHistoryConfirmation | null; onResolve: (accepted: boolean) => void }) {
  const { t } = useTranslation('chat');
  if (!confirmation) return null;
  const { preview, kind } = confirmation;
  return <Dialog open onOpenChange={(open) => { if (!open) onResolve(false); }}>
    <DialogContent className="max-w-lg">
      <DialogTitle>{t(kind === 'revert' ? 'historyOperation.revertTitle' : 'historyOperation.editTitle')}</DialogTitle>
      <p>{t('historyOperation.impact', { count: preview.removedTurns })}</p>
      <p className="text-sm text-muted-foreground">{t('historyOperation.filesUnchanged')}</p>
      {preview.queuedInputs.length > 0 && <p className="text-sm">{t('historyOperation.cancelQueue', { count: preview.queuedInputs.length })}</p>}
      {preview.restoredInput?.content && <pre className="max-h-44 overflow-auto whitespace-pre-wrap rounded bg-muted p-3 text-sm">{preview.restoredInput.content}</pre>}
      {!preview.canRevert && <p role="alert" className="text-destructive">{t(`historyOperation.reason.${preview.reason}`, { defaultValue: preview.reason ?? '' })}</p>}
      <div className="flex justify-end gap-2">
        <Button variant="outline" onClick={() => onResolve(false)}>{t('historyOperation.cancel')}</Button>
        <Button disabled={!preview.canRevert} onClick={() => onResolve(true)}>{t('historyOperation.confirm')}</Button>
      </div>
    </DialogContent>
  </Dialog>;
}
