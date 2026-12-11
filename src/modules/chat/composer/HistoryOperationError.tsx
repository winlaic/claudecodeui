import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { api, readApiJson } from '@/shared/api';
import { Button } from '@/shared/ui';
import { hasSessionOperationError } from '@/shared/utils';
import { readPendingHistoryEdit, clearPendingHistoryEdit, subscribePendingHistoryEdits } from '@/shared/chatDrafts';
import { useComposerOperationError } from '@/modules/chat/hooks/useComposerOperationError';
import type { ComposerOperationError, ServerEvent, SessionHistoryOperation, SessionRestoredInput } from '@/shared/types';

/** ChatInterface keeps history receipts and draft acknowledgement headless, publishing only failures to ChatComposer. */
export function HistoryOperationError({ sessionId, subscribe, onRestore, isConnected = true }: {
  sessionId: string; subscribe: (listener: (event: ServerEvent) => void) => () => void; onRestore: (input: SessionRestoredInput) => Promise<void>; isConnected?: boolean;
}) {
  const { t } = useTranslation('chat');
  // Retain durable history state for recovery without displaying successful receipts.
  const [receipt, setReceipt] = useState<{ operation: SessionHistoryOperation | null; source: 'event' | 'snapshot' | 'loading' }>({ operation: null, source: 'loading' });
  const operation = receipt.operation;
  // Recovery requests must not be submitted concurrently.
  const [busy, setBusy] = useState(false);
  // Failed recovery reads preserve the original operation and input.
  const [error, setError] = useState<string | null>(null);
  // A local edit can survive a disconnect before server admission.
  const [pendingEdit, setPendingEdit] = useState(() => readPendingHistoryEdit(sessionId));
  // Preserve the entry-time draft identity: a recovered request is uncertain, while a newly reserved request is normal.
  const [initialPendingOperationId] = useState(() => pendingEdit?.operationId);
  useEffect(() => subscribePendingHistoryEdits(() => setPendingEdit(readPendingHistoryEdit(sessionId))), [sessionId]);
  useEffect(() => {
    let stopped = false; let observed = false;
    const stop = subscribe((event) => {
      if (event.kind !== 'history_operation' || event.sessionId !== sessionId) return;
      observed = true; setReceipt({ operation: event.operation as SessionHistoryOperation, source: 'event' }); setError(null);
    });
    void api.sessionHistory.latest(sessionId).then(readApiJson<{ data: SessionHistoryOperation | null }>).then(({ data }) => {
      if (!stopped && !observed) setReceipt({ operation: data, source: 'snapshot' });
    }).catch((error) => { if (!stopped && !observed) setError(error instanceof Error ? error.message : String(error)); });
    return () => { stopped = true; stop(); };
  }, [sessionId, subscribe]);
  useEffect(() => {
    if (operation?.operationId === pendingEdit?.operationId && operation?.sendStatus === 'accepted') clearPendingHistoryEdit(sessionId, operation.operationId);
  }, [sessionId, operation, pendingEdit]);
  const act = useCallback(async (action: () => Promise<void>) => {
    setBusy(true); setError(null);
    try { await action(); } catch (error) { setError(error instanceof Error ? error.message : String(error)); }
    finally { setBusy(false); }
  }, []);
  const issue = useMemo<ComposerOperationError | null>(() => {
    if (pendingEdit && operation?.operationId !== pendingEdit.operationId) {
      if (!error && isConnected && (receipt.source === 'loading' || initialPendingOperationId !== pendingEdit.operationId)) return null;
      return {
      id: JSON.stringify(['history', pendingEdit.operationId, error]), title: t('operationError.historyUnconfirmed'),
      message: error ?? t('historyOperation.unconfirmedEdit'), dismissible: false,
      actions: <>
        <Button size="sm" variant="outline" disabled={busy} onClick={() => void act(async () => {
          const { data } = await readApiJson<{ data: SessionHistoryOperation }>(await api.sessionHistory.operation(sessionId, pendingEdit.operationId)); setReceipt({ operation: data, source: 'snapshot' });
        })}>{t('historyOperation.reconcile')}</Button>
        <Button size="sm" variant="outline" disabled={busy} onClick={() => void act(() => onRestore(pendingEdit.input))}>{t('historyOperation.restoreDraft')}</Button>
        <Button size="sm" variant="outline" disabled={busy} onClick={() => void act(async () => {
          const { data } = await readApiJson<{ data: SessionHistoryOperation }>(await api.sessionHistory.cancelUnsubmitted(sessionId, pendingEdit.operationId, pendingEdit.targetTurnId, pendingEdit.historyVersion)); setReceipt({ operation: data, source: 'snapshot' });
        })}>{t('historyOperation.cancelUnsubmitted')}</Button>
      </>,
    };
    }
    if (!operation) return null;
    const uncertain = Boolean(operation.needsReconciliation || operation.status === 'unknown' || operation.sendStatus === 'unknown');
    const unsent = operation.status === 'applied' && operation.sendStatus === 'pending' && (receipt.source === 'snapshot' || !isConnected);
    const failed = operation.status === 'failed' || operation.sendStatus === 'failed';
    if (!hasSessionOperationError(operation, error, receipt.source === 'snapshot') && operation.sendStatus !== 'unknown' && operation.sendStatus !== 'failed' && !unsent) return null;
    const inputs = [operation.replacementInput ?? pendingEdit?.input ?? operation.restoredInput, ...(operation.cancelledQueuedInputs ?? [])]
      .filter((input): input is SessionRestoredInput => Boolean(input));
    return {
      id: JSON.stringify(['history', operation.operationId, operation.status, operation.sendStatus, operation.error, error]),
      title: t(uncertain ? 'operationError.historyUnconfirmed' : operation.status === 'applied' ? 'operationError.historySendFailed' : 'operationError.historyFailed'),
      message: error ?? operation.error ?? t(uncertain ? 'operationError.unconfirmed' : 'operationError.unknown'), dismissible: !uncertain && !unsent,
      actions: <>
        {uncertain && <Button size="sm" variant="outline" disabled={busy} onClick={() => void act(async () => {
          const { data } = await readApiJson<{ data: SessionHistoryOperation }>(await api.sessionHistory.reconcile(sessionId, operation.operationId)); setReceipt({ operation: data, source: 'snapshot' });
        })}>{t('historyOperation.reconcile')}</Button>}
        {inputs.map((input, index) => <Button key={index} size="sm" variant="outline" disabled={busy} onClick={() => void act(async () => {
          await onRestore(input);
          if (index === 0 && failed && pendingEdit?.operationId === operation.operationId) clearPendingHistoryEdit(sessionId, operation.operationId);
        })}>{t(index === 0 ? 'historyOperation.restoreDraft' : 'historyOperation.restoreQueued', { count: index })}</Button>)}
      </>,
    };
  }, [act, busy, error, initialPendingOperationId, isConnected, onRestore, operation, pendingEdit, receipt.source, sessionId, t]);
  useComposerOperationError(`history:${sessionId}`, issue);
  return null;
}
