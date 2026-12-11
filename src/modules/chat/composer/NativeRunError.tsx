import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';

import { api } from '@/shared/api';
import { Button } from '@/shared/ui';
import { hasSessionOperationError } from '@/shared/utils';
import { useSessionOperationReceipt } from '@/modules/chat/hooks/useSessionOperationReceipt';
import { useComposerOperationError } from '@/modules/chat/hooks/useComposerOperationError';
import type { ComposerOperationError, ServerEvent, SessionNativeRunOperation } from '@/shared/types';

/** ChatInterface observes native model commands without result panels; only failed or unresolved commands reach the composer error notice. */
export function NativeRunError({ sessionId, subscribe }: { sessionId: string; subscribe: (listener: (event: ServerEvent) => void) => () => void }) {
  const { t } = useTranslation('chat');
  const { operation, fromSnapshot, error, busy, reconcile } = useSessionOperationReceipt<SessionNativeRunOperation>(sessionId, 'native_run_operation', subscribe, api.sessionRuns.latest, api.sessionRuns.reconcile);
  const issue = useMemo<ComposerOperationError | null>(() => {
    if (!operation) return null;
    const uncertain = Boolean(operation.needsReconciliation || operation.status === 'unknown');
    if (!hasSessionOperationError(operation, error, fromSnapshot)) return null;
    return { id: JSON.stringify(['run', operation.operationId, operation.status, operation.error, error]),
      title: t('operationError.nativeRun', { action: t(`nativeCommands.${operation.request.kind}`) }),
      message: error ?? operation.error ?? t(uncertain ? 'operationError.unconfirmed' : 'operationError.unknown'), dismissible: !uncertain,
      actions: <>
        {operation.sessionId !== sessionId && <Link to={`/session/${encodeURIComponent(operation.sessionId)}`}>{t('nativeCommands.openSession')}</Link>}
        {uncertain && <Button size="sm" variant="outline" disabled={busy} onClick={() => void reconcile()}>{t('historyOperation.reconcile')}</Button>}
      </> };
  }, [busy, error, fromSnapshot, operation, reconcile, sessionId, t]);
  useComposerOperationError(`run:${sessionId}`, issue);
  return null;
}
