import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { History, PencilLine } from 'lucide-react';

import { Button } from '@/shared/ui';
import type { SessionHistoryConfirmation } from '@/shared/types';
import { SessionMigrationModal } from '@/modules/chat/modals/SessionMigrationModal';
import { SessionOperationDialog } from '@/modules/chat/modals/SessionOperationDialog';
import { ComposerErrorNotice } from '@/modules/chat/composer/ComposerErrorNotice';

/** ChatInterface displays the exact history and pending-input impact before accepting native revert or edit. */
export function SessionHistoryPreviewModal({ confirmation, onResolve, onMigrationStarted }: { confirmation: SessionHistoryConfirmation | null; onResolve: (accepted: boolean) => void; onMigrationStarted?: () => Promise<void> }) {
  const { t } = useTranslation('chat');
  // A legacy history operation opens its migration preview here, without requiring a separate session tools panel.
  const [migrationSessionId, setMigrationSessionId] = useState<string | null>(null);
  if (!confirmation) return null;
  if (migrationSessionId === confirmation.sessionId) return <SessionMigrationModal key={confirmation.sessionId} sessionId={confirmation.sessionId}
    onClose={() => setMigrationSessionId(null)} onStarted={() => { onResolve(false); void onMigrationStarted?.(); }} />;
  const { preview, kind } = confirmation;
  return <SessionOperationDialog icon={kind === 'revert' ? History : PencilLine}
    title={t(kind === 'revert' ? 'historyOperation.revertTitle' : 'historyOperation.editTitle')}
    description={t(kind === 'revert' ? 'historyOperation.revertDescription' : 'historyOperation.editDescription')}
    onClose={() => onResolve(false)} footer={<>
        <Button variant="outline" onClick={() => onResolve(false)}>{t('historyOperation.cancel')}</Button>
        {preview.reason === 'REQUIRES_NATIVE_MIGRATION' && <Button variant="outline" onClick={() => setMigrationSessionId(confirmation.sessionId)}>{t('migration.title')}</Button>}
        <Button disabled={!preview.canRevert} onClick={() => onResolve(true)}>{t('historyOperation.confirm')}</Button>
    </>}>
      <div className="space-y-2 rounded-xl border border-border/70 bg-muted/30 p-4">
        <p className="font-medium text-foreground">{t('historyOperation.impact', { count: preview.removedTurns })}</p>
        <p className="text-muted-foreground">{t('historyOperation.filesUnchanged')}</p>
        {preview.queuedInputs.length > 0 && <p className="text-muted-foreground">{t('historyOperation.cancelQueue', { count: preview.queuedInputs.length })}</p>}
      </div>
      {preview.restoredInput?.content && <div className="space-y-2">
        <p className="text-xs font-medium text-muted-foreground">{t('historyOperation.inputPreview')}</p>
        <div className="max-h-44 overflow-y-auto whitespace-pre-wrap break-words rounded-xl border border-border/70 bg-background p-3">{preview.restoredInput.content}</div>
      </div>}
      {!preview.canRevert && <ComposerErrorNotice title={t('operationError.historyFailed')}>
        <p className="mt-1">{t(`historyOperation.reason.${preview.reason}`, { defaultValue: preview.reason ?? '' })}</p>
      </ComposerErrorNotice>}
  </SessionOperationDialog>;
}
