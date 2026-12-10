import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { api, readApiJson } from '@/shared/api';
import { Button } from '@/shared/ui';
import type { ServerEvent, SessionMetadataOperation } from '@/shared/types';

/** ChatInterface exposes metadata receipts even when native deletion or a failed read makes the settings panel unavailable. */
export function MetadataOperationResult({ sessionId, subscribe }: { sessionId: string; subscribe: (listener: (event: ServerEvent) => void) => () => void }) {
  const { t } = useTranslation('chat');
  // An unfinished native write remains visible across reloads and without a model run.
  const [operation, setOperation] = useState<SessionMetadataOperation | null>(null);
  // Read-only reconciliation can fail independently of the recorded mutation result.
  const [error, setError] = useState<string | null>(null);
  // Prevents duplicate recovery requests from this panel.
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let stopped = false;
    let observed = false;
    const stop = subscribe((event) => {
      if (event.kind !== 'metadata_operation' || event.sessionId !== sessionId) return;
      observed = true; setOperation(event.operation as SessionMetadataOperation);
    });
    void api.sessionMetadata.latest(sessionId).then(readApiJson<{ data: SessionMetadataOperation | null }>).then(({ data }) => { if (!stopped && !observed) setOperation(data); })
      .catch((error) => { if (!stopped) setError(error instanceof Error ? error.message : String(error)); });
    return () => { stopped = true; stop(); };
  }, [sessionId, subscribe]);
  if (!operation || (operation.status === 'applied' && !operation.needsReconciliation)) return null;
  const pending = operation.needsReconciliation || ['unknown', 'submitting'].includes(operation.status);
  return <div role="status" className="mx-3 mb-2 rounded border p-3 text-sm">
    <p>{t(`metadataOperation.kind.${operation.kind}`)}: {t(`historyOperation.state.${operation.status}`)}</p>
    {operation.needsReconciliation && <p>{t('metadataOperation.pendingReceipt')}</p>}
    {(error || operation.error) && <p className="text-destructive">{error ?? operation.error}</p>}
    {pending && <Button size="sm" variant="outline" disabled={busy} onClick={() => {
      setBusy(true); setError(null);
      void api.sessionMetadata.reconcile(sessionId, operation.operationId).then(readApiJson<{ data: SessionMetadataOperation }>).then(({ data }) => setOperation(data))
        .catch((error) => setError(error instanceof Error ? error.message : String(error))).finally(() => setBusy(false));
    }}>{t('historyOperation.reconcile')}</Button>}
  </div>;
}
