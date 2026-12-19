import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

import { api, ApiRequestError, readApiJson } from '@/shared/api';
import type { ChatAttachment, NativeQueuedInput, QueuedDraft, ServerEvent, SessionQueueOperation, SessionRestoredInput } from '@/shared/types';

type QueueData = { queuedInputs: NativeQueuedInput[]; operations: SessionQueueOperation[]; legacyDraft?: SessionRestoredInput | null };
type QueueIntent = { operationId: string; clientId: string; kind: 'add'; input: SessionRestoredInput };
const key = (sessionId: string) => `cloudcli-native-queue-intent:${sessionId}`;
function readIntent(sessionId: string): QueueIntent | null {
  try { return JSON.parse(localStorage.getItem(key(sessionId)) ?? 'null'); } catch { return null; }
}

/** ChatInterface owns one native queue snapshot and preserves an unacknowledged add across browser disconnects. */
export function useNativeQueue(sessionId: string | null, enabled: boolean, subscribe: (listener: (event: ServerEvent) => void) => () => void) {
  // Queue snapshots belong to a session and cannot be reused when navigating to a different conversation.
  const [snapshot, setSnapshot] = useState<{ sessionId: string; data: QueueData } | null>(null);
  // Mutation failures preserve their context independently of the chat turn.
  const [error, setError] = useState<string | null>(null);
  // Retains local requests that the server has not yet acknowledged, with stable IDs for safe explicit retries.
  const [intentRecord, setIntentRecord] = useState<{ sessionId: string | null; intent: QueueIntent | null }>(() => ({ sessionId, intent: sessionId ? readIntent(sessionId) : null }));
  const activeSession = useRef(sessionId);
  useLayoutEffect(() => { activeSession.current = sessionId; }, [sessionId]);
  const intent = intentRecord.sessionId === sessionId ? intentRecord.intent : null;
  const setIntent = useCallback((intent: QueueIntent | null) => setIntentRecord({ sessionId: activeSession.current, intent }), []);
  const sequence = useRef(0);
  const refresh = useCallback(async () => {
    if (!sessionId || !enabled) return;
    const revision = ++sequence.current;
    try {
      const { data } = await readApiJson<{ data: QueueData }>(await api.sessionQueue.read(sessionId));
      if (activeSession.current !== sessionId || sequence.current !== revision) return;
      setSnapshot({ sessionId, data }); setError(null);
      const pending = readIntent(sessionId);
      const receipt = data.operations.find((operation) => operation.operationId === pending?.operationId);
      if (receipt?.status === 'applied' && !receipt.needsReconciliation) { localStorage.removeItem(key(sessionId)); setIntent(null); }
    } catch (error) { if (activeSession.current === sessionId) setError(error instanceof Error ? error.message : String(error)); }
  }, [sessionId, enabled, setIntent]);
  useEffect(() => {
    let stopped = false;
    queueMicrotask(() => { if (!stopped) { setIntent(sessionId ? readIntent(sessionId) : null); void refresh(); } });
    const stop = subscribe((event) => { if (event.sessionId === sessionId && ['session_queue', 'complete', 'history_operation'].includes(event.kind ?? '')) void refresh(); });
    return () => { stopped = true; stop(); };
  }, [sessionId, refresh, subscribe, setIntent]);
  const change = useCallback(async (request: Omit<SessionQueueOperation, 'sessionId' | 'status'>) => {
    if (!sessionId) throw new Error('No active session.');
    const { data } = await readApiJson<{ data: SessionQueueOperation }>(await api.sessionQueue.change(sessionId, request));
    await refresh();
    if (data.status !== 'applied' || data.needsReconciliation) throw new Error(data.error ?? 'Queue request needs reconciliation. Your input is retained.');
    if (readIntent(sessionId)?.operationId === request.operationId) { localStorage.removeItem(key(sessionId)); if (activeSession.current === sessionId) setIntent(null); }
  }, [sessionId, refresh, setIntent]);
  const enqueue = useCallback(async (targetSessionId: string, draft: QueuedDraft) => {
    const input: SessionRestoredInput = { content: draft.content, images: [], files: [] };
    for (const value of draft.uploadedAttachments ?? []) {
      if (!value || typeof value !== 'object' || !('path' in value) || typeof value.path !== 'string') throw new Error('Invalid uploaded attachment reference.');
      const attachment = value as ChatAttachment;
      if (attachment.mimeType?.startsWith('image/')) input.images!.push(attachment); else input.files!.push(attachment);
    }
    let pending = readIntent(targetSessionId);
    if (pending) {
      try {
        const { data } = await readApiJson<{ data: SessionQueueOperation }>(await api.sessionQueue.reconcile(targetSessionId, pending.operationId));
        if (data.needsReconciliation || ['unknown', 'submitting'].includes(data.status)) throw new ApiRequestError(data.error ?? 'Queue submission needs reconciliation.', { status: 409, code: 'QUEUE_UNKNOWN' });
        if (data.status === 'applied' && pending.clientId === draft.clientId) {
          localStorage.removeItem(key(targetSessionId));
          if (activeSession.current === targetSessionId) { setIntent(null); await refresh(); }
          return;
        }
        // A failed command needs a fresh operation, while its input identity remains stable.
        localStorage.removeItem(key(targetSessionId)); pending = null;
      } catch (error) { if (!(error instanceof ApiRequestError && error.code === 'OPERATION_NOT_FOUND')) throw error; }
    }
    if (pending && JSON.stringify(pending.input) !== JSON.stringify(input)) throw new ApiRequestError('The previous queue request still needs reconciliation.', { status: 409, code: 'QUEUE_UNKNOWN' });
    const request: QueueIntent = pending ?? { operationId: crypto.randomUUID(), clientId: draft.clientId ?? crypto.randomUUID(), kind: 'add', input };
    localStorage.setItem(key(targetSessionId), JSON.stringify(request));
    if (activeSession.current === targetSessionId) setIntent(request);
    const { data } = await readApiJson<{ data: SessionQueueOperation }>(await api.sessionQueue.change(targetSessionId, request));
    if (data.status !== 'applied' || data.needsReconciliation) throw new ApiRequestError(data.error ?? 'Queue submission needs reconciliation. Your input is retained.', {
      status: 409, code: data.needsReconciliation || data.status !== 'failed' ? 'QUEUE_UNKNOWN' : data.errorCode, details: data.errorDetails,
    });
    localStorage.removeItem(key(targetSessionId));
    if (activeSession.current === targetSessionId) { setIntent(null); await refresh(); }
  }, [refresh, setIntent]);
  const act = useCallback(async (action: () => Promise<unknown>) => {
    setError(null);
    try { await action(); await refresh(); } catch (error) { setError(error instanceof Error ? error.message : String(error)); }
  }, [refresh]);
  const cancelIntent = useCallback(async () => {
    if (!sessionId || !intent) return false;
    const { data } = await readApiJson<{ data: SessionQueueOperation }>(await api.sessionQueue.cancelUnsubmitted(sessionId, intent.operationId, intent.clientId));
    return data.status === 'failed' && !data.needsReconciliation;
  }, [sessionId, intent]);
  const clearIntent = useCallback(() => {
    if (!sessionId || !intent || readIntent(sessionId)?.operationId !== intent.operationId) return;
    localStorage.removeItem(key(sessionId)); setIntent(null);
  }, [sessionId, intent, setIntent]);
  return { data: snapshot?.sessionId === sessionId ? snapshot.data : null, error, intent, enqueue, change, act, refresh, cancelIntent, clearIntent };
}
