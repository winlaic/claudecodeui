import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { Button, Dialog, DialogContent, DialogTitle } from '@/shared/ui';
import type { SessionHistoryConfirmation } from '@/shared/types';
import { SessionMigrationModal } from '@/modules/chat/modals/SessionMigrationModal';

/** ChatInterface displays the exact history and pending-input impact before accepting native revert or edit. */
export function SessionHistoryPreviewModal({ confirmation, onResolve, onMigrationStarted }: { confirmation: SessionHistoryConfirmation | null; onResolve: (accepted: boolean) => void; onMigrationStarted?: () => Promise<void> }) {
  const { t } = useTranslation('chat');
  // A legacy history operation opens its migration preview here, without requiring a separate session tools panel.
  const [migrationSessionId, setMigrationSessionId] = useState<string | null>(null);
  if (!confirmation) return null;
  if (migrationSessionId === confirmation.sessionId) return <SessionMigrationModal key={confirmation.sessionId} sessionId={confirmation.sessionId}
    onClose={() => setMigrationSessionId(null)} onStarted={() => { onResolve(false); void onMigrationStarted?.(); }} />;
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
        {preview.reason === 'REQUIRES_NATIVE_MIGRATION' && <Button variant="outline" onClick={() => setMigrationSessionId(confirmation.sessionId)}>{t('migration.title')}</Button>}
        <Button disabled={!preview.canRevert} onClick={() => onResolve(true)}>{t('historyOperation.confirm')}</Button>
      </div>
    </DialogContent>
  </Dialog>;
}
