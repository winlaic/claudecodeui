import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import { api } from '@/shared/api';
import { Button } from '@/shared/ui';
import { hasSessionOperationError } from '@/shared/utils';
import { useSessionOperationReceipt } from '@/modules/chat/hooks/useSessionOperationReceipt';
import { useComposerOperationError } from '@/modules/chat/hooks/useComposerOperationError';
import type { ComposerOperationError, ServerEvent, SessionMetadataOperation } from '@/shared/types';

/** ChatInterface observes native settings and lifecycle receipts, exposing only failures through the composer. */
export function MetadataOperationError({ sessionId, subscribe }: { sessionId: string; subscribe: (listener: (event: ServerEvent) => void) => () => void }) {
  const { t } = useTranslation('chat');
  const { operation, fromSnapshot, error, busy, reconcile } = useSessionOperationReceipt<SessionMetadataOperation>(sessionId, 'metadata_operation', subscribe, api.sessionMetadata.latest, api.sessionMetadata.reconcile);
  const issue = useMemo<ComposerOperationError | null>(() => {
    if (!operation) return null;
    const uncertain = Boolean(operation.needsReconciliation || operation.status === 'unknown');
    if (!hasSessionOperationError(operation, error, fromSnapshot)) return null;
    return { id: JSON.stringify(['metadata', operation.operationId, operation.status, operation.error, error]),
      title: t('operationError.metadata', { action: t(`metadataOperation.kind.${operation.kind}`) }),
      message: error ?? operation.error ?? t(uncertain ? 'operationError.unconfirmed' : 'operationError.unknown'), dismissible: !uncertain,
      actions: uncertain && <Button size="sm" variant="outline" disabled={busy} onClick={() => void reconcile()}>{t('historyOperation.reconcile')}</Button> };
  }, [busy, error, fromSnapshot, operation, reconcile, t]);
  useComposerOperationError(`metadata:${sessionId}`, issue);
  return null;
}
