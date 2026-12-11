import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import { api } from '@/shared/api';
import { Button } from '@/shared/ui';
import { hasSessionOperationError } from '@/shared/utils';
import { useSessionOperationReceipt } from '@/modules/chat/hooks/useSessionOperationReceipt';
import { useComposerOperationError } from '@/modules/chat/hooks/useComposerOperationError';
import type { ComposerOperationError, ServerEvent, SessionMigrationOperation } from '@/shared/types';

/** ChatInterface retains migration recovery in the shared composer error notice, with no persistent result panel. */
export function MigrationOperationError({ sessionId, subscribe }: { sessionId: string; subscribe: (listener: (event: ServerEvent) => void) => () => void }) {
  const { t } = useTranslation('chat');
  const { operation, fromSnapshot, error, busy, reconcile } = useSessionOperationReceipt<SessionMigrationOperation>(sessionId, 'migration_operation', subscribe, api.sessionMigration.latest, api.sessionMigration.reconcile);
  const issue = useMemo<ComposerOperationError | null>(() => {
    if (!operation) return null;
    const uncertain = Boolean(operation.needsReconciliation || operation.status === 'unknown');
    if (!hasSessionOperationError(operation, error, fromSnapshot)) return null;
    return { id: JSON.stringify(['migration', operation.operationId, operation.status, operation.error, error]), title: t('operationError.migration'),
      message: error ?? operation.error ?? t(uncertain ? 'operationError.unconfirmed' : 'operationError.unknown'), dismissible: !uncertain,
      actions: uncertain && <Button variant="outline" size="sm" disabled={busy} onClick={() => void reconcile()}>{t('historyOperation.reconcile')}</Button> };
  }, [busy, error, fromSnapshot, operation, reconcile, t]);
  useComposerOperationError(`migration:${sessionId}`, issue);
  return null;
}
