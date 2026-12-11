import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { api } from '@/shared/api';
import { Button } from '@/shared/ui';
import { hasSessionOperationError } from '@/shared/utils';
import { useSessionOperationReceipt } from '@/modules/chat/hooks/useSessionOperationReceipt';
import { useComposerOperationError } from '@/modules/chat/hooks/useComposerOperationError';
import { SessionForkAssociationModal } from '@/modules/chat/modals/SessionForkAssociationModal';
import type { ComposerOperationError, ServerEvent, SessionForkOperation } from '@/shared/types';

/** ChatInterface observes fork recovery headlessly; the composer error notice opens explicit association only when needed. */
export function ForkOperationError({ sessionId, subscribe }: { sessionId: string; subscribe: (listener: (event: ServerEvent) => void) => () => void }) {
  const { t } = useTranslation('chat');
  const { operation, fromSnapshot, error, busy, reconcile } = useSessionOperationReceipt<SessionForkOperation>(sessionId, 'fork_operation', subscribe, api.sessionForks.latest, api.sessionForks.reconcile);
  // A native ID form belongs to an explicit recovery action, not the ordinary conversation layout.
  const [associationOpen, setAssociationOpen] = useState(false);
  const issue = useMemo<ComposerOperationError | null>(() => {
    if (!operation) return null;
    const uncertain = Boolean(operation.needsReconciliation || operation.status === 'unknown');
    if (!hasSessionOperationError(operation, error, fromSnapshot)) return null;
    return { id: JSON.stringify(['fork', operation.operationId, operation.status, operation.error, error]), title: t('operationError.fork'),
      message: error ?? operation.error ?? t(uncertain ? 'operationError.unconfirmed' : 'operationError.unknown'), dismissible: !uncertain,
      actions: <>
        {uncertain && <Button size="sm" variant="outline" disabled={busy} onClick={() => void reconcile()}>{t('historyOperation.reconcile')}</Button>}
        {operation.status === 'unknown' && <Button size="sm" variant="outline" onClick={() => setAssociationOpen(true)}>{t('nativeCommands.associate')}</Button>}
      </> };
  }, [busy, error, fromSnapshot, operation, reconcile, t]);
  useComposerOperationError(`fork:${sessionId}`, issue);
  return associationOpen && operation?.status === 'unknown' ? <SessionForkAssociationModal sessionId={sessionId} operationId={operation.operationId}
    onAssociated={reconcile} onClose={() => setAssociationOpen(false)} /> : null;
}
