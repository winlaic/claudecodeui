import { useTranslation } from 'react-i18next';

import { api } from '@/shared/api';
import { Button } from '@/shared/ui';
import { useSessionOperationReceipt } from '@/modules/chat/hooks/useSessionOperationReceipt';
import type { ServerEvent, SessionMigrationOperation } from '@/shared/types';

/** ChatInterface retains migration outcome and recovery controls across reloads and lost HTTP responses. */
export function MigrationOperationResult({ sessionId, subscribe }: { sessionId: string; subscribe: (listener: (event: ServerEvent) => void) => () => void }) {
  const { t } = useTranslation('chat');
  const { operation, error, busy, reconcile } = useSessionOperationReceipt<SessionMigrationOperation>(sessionId, 'migration_operation', subscribe, api.sessionMigration.latest, api.sessionMigration.reconcile);
  if (!operation) return null;
  return <div role="status" className="mx-3 mb-2 rounded border p-3 text-sm">
    <p>{t('migration.title')}: {t(`historyOperation.state.${operation.status}`)}</p>
    {operation.report && <p>{t(`migration.report.${operation.report.status}`)}</p>}
    {(error || operation.error) && <p className="text-destructive">{error ?? operation.error}</p>}
    {(['submitting', 'unknown'].includes(operation.status) || operation.needsReconciliation) && <Button variant="outline" size="sm" disabled={busy} onClick={() => void reconcile()}>{t('historyOperation.reconcile')}</Button>}
  </div>;
}
