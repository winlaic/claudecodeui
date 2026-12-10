import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { api, readApiJson } from '@/shared/api';
import { Button } from '@/shared/ui';
import { readPendingHistoryEdit, clearPendingHistoryEdit, subscribePendingHistoryEdits } from '@/shared/chatDrafts';
import type { ServerEvent, SessionHistoryOperation, SessionRestoredInput } from '@/shared/types';

type Props = {
  sessionId: string;
  subscribe: (listener: (event: ServerEvent) => void) => () => void;
  onRestore: (input: SessionRestoredInput) => Promise<void>;
};

/** ChatInterface shows durable revert/send outcomes and recovery inputs even after a page refresh. */
export function HistoryOperationResult({ sessionId, subscribe, onRestore }: Props) {
  const { t } = useTranslation('chat');
  // Retains the latest committed operation so an uncertain write survives UI reconnects.
  const [operation, setOperation] = useState<SessionHistoryOperation | null>(null);
  // A recovery read or draft restoration can be pending independently of the model turn.
  const [busy, setBusy] = useState(false);
  // Recovery failures belong to this panel, without altering the persisted operation result.
  const [error, setError] = useState<string | null>(null);
  // Retains a request that may not have reached server admission; its uploaded attachments remain recoverable.
  const [pendingEdit, setPendingEdit] = useState(() => readPendingHistoryEdit(sessionId));
  useEffect(() => subscribePendingHistoryEdits(() => setPendingEdit(readPendingHistoryEdit(sessionId))), [sessionId]);
  useEffect(() => {
    let stopped = false;
    let sawEvent = false;
    const stop = subscribe((event) => {
      if (event.kind !== 'history_operation' || event.sessionId !== sessionId) return;
      sawEvent = true;
      setOperation(event.operation as SessionHistoryOperation);
    });
    void api.sessionHistory.latest(sessionId).then(readApiJson<{ data: SessionHistoryOperation | null }>).then((result) => {
      if (!stopped && !sawEvent) setOperation(result.data);
    }).catch((error) => { if (!stopped) setError(error instanceof Error ? error.message : String(error)); });
    return () => { stopped = true; stop(); };
  }, [sessionId, subscribe]);
  useEffect(() => {
    if (operation?.operationId === pendingEdit?.operationId && operation?.sendStatus === 'accepted') clearPendingHistoryEdit(sessionId, operation.operationId);
  }, [sessionId, operation, pendingEdit]);
  const unmatched = pendingEdit && operation?.operationId !== pendingEdit.operationId;
  if (!operation && !pendingEdit) return null;
  if (unmatched && pendingEdit) return <div className="mx-3 mb-2 rounded border p-3 text-sm">
    <p>{t('historyOperation.unconfirmedEdit')}</p>
    {error && <p role="alert" className="text-destructive">{error}</p>}
    <Button size="sm" variant="outline" disabled={busy} onClick={() => {
      setBusy(true); setError(null);
      void api.sessionHistory.operation(sessionId, pendingEdit.operationId).then(readApiJson<{ data: SessionHistoryOperation }>).then((result) => setOperation(result.data))
        .catch((error) => setError(error instanceof Error ? error.message : String(error))).finally(() => setBusy(false));
    }}>{t('historyOperation.reconcile')}</Button>
    <Button size="sm" variant="outline" disabled={busy} onClick={() => {
      setBusy(true); void onRestore(pendingEdit.input).catch((error) => setError(String(error))).finally(() => setBusy(false));
    }}>{t('historyOperation.restoreDraft')}</Button>
    <Button size="sm" variant="outline" disabled={busy} onClick={() => {
      setBusy(true); setError(null);
      void api.sessionHistory.cancelUnsubmitted(sessionId, pendingEdit.operationId, pendingEdit.targetTurnId, pendingEdit.historyVersion)
        .then(readApiJson<{ data: SessionHistoryOperation }>).then((result) => setOperation(result.data)).catch((error) => setError(String(error))).finally(() => setBusy(false));
    }}>{t('historyOperation.cancelUnsubmitted')}</Button>
  </div>;
  if (!operation) return null;
  const uncertain = operation.needsReconciliation || operation.status === 'unknown' || operation.status === 'submitting' || operation.sendStatus === 'unknown' || operation.sendStatus === 'submitting';
  const inputs = [operation.replacementInput ?? (pendingEdit?.operationId === operation.operationId ? pendingEdit.input : undefined) ?? operation.restoredInput, ...(operation.cancelledQueuedInputs ?? [])].filter((input): input is SessionRestoredInput => Boolean(input));
  const act = async (action: () => Promise<void>) => {
    setBusy(true); setError(null);
    try { await action(); } catch (error) { setError(error instanceof Error ? error.message : String(error)); }
    finally { setBusy(false); }
  };
  return <div className="mx-3 mb-2 rounded border bg-muted/30 p-3 text-sm" role="status">
    <p>{t('historyOperation.revertResult')}: {t(`historyOperation.state.${operation.status}`)}</p>
    {operation.sendStatus && <p>{t('historyOperation.sendResult')}: {t(`historyOperation.state.${operation.sendStatus}`)}</p>}
    {(operation.error || error) && <p className="text-destructive">{error ?? operation.error}</p>}
    <div className="mt-2 flex flex-wrap gap-2">
      {pendingEdit?.operationId === operation.operationId && (operation.status === 'failed' || operation.sendStatus === 'failed') && <Button size="sm" variant="outline" disabled={busy} onClick={() => void act(async () => { await onRestore(pendingEdit.input); clearPendingHistoryEdit(sessionId, operation.operationId); })}>{t('historyOperation.acknowledge')}</Button>}
      {uncertain && <Button size="sm" variant="outline" disabled={busy} onClick={() => void act(async () => {
        const result = await readApiJson<{ data: SessionHistoryOperation }>(await api.sessionHistory.reconcile(sessionId, operation.operationId));
        setOperation(result.data);
      })}>{t('historyOperation.reconcile')}</Button>}
      {inputs.map((input, index) => <Button key={index} size="sm" variant="outline" disabled={busy} onClick={() => void act(() => onRestore(input))}>
        {t(index === 0 ? 'historyOperation.restoreDraft' : 'historyOperation.restoreQueued', { count: index })}
      </Button>)}
    </div>
  </div>;
}
