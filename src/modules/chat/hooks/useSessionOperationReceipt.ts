import { useCallback, useEffect, useState } from 'react';

import { readApiJson } from '@/shared/api';
import type { ServerEvent } from '@/shared/types';

/** Native command panels share scoped receipt reads and recovery without owning a second conversation store. */
export function useSessionOperationReceipt<T extends { operationId: string }>(sessionId: string, eventKind: string,
  subscribe: (listener: (event: ServerEvent) => void) => () => void,
  load: (sessionId: string) => Promise<Response>, recover: (sessionId: string, operationId: string) => Promise<Response>) {
  // Scope the persisted operation to its view, so async replies cannot leak across session switches.
  const [receipt, setReceipt] = useState<{ sessionId: string; data: T } | null>(null);
  // Recovery errors are separate from the durable result and may be retried.
  const [error, setError] = useState<string | null>(null);
  // Avoid concurrent reconciliation requests from the same panel.
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let stopped = false; let observed = false;
    const stop = subscribe((event) => {
      if (event.kind !== eventKind || (event.sessionId !== sessionId && event.sourceSessionId !== sessionId)) return;
      observed = true; setReceipt({ sessionId, data: event.operation as T });
    });
    void load(sessionId).then(readApiJson<{ data: T | null }>).then(({ data }) => { if (!stopped && !observed) setReceipt(data ? { sessionId, data } : null); })
      .catch((error) => { if (!stopped) setError(error instanceof Error ? error.message : String(error)); });
    return () => { stopped = true; stop(); };
  }, [sessionId, eventKind, subscribe, load]);
  const reconcile = useCallback(async () => {
    if (receipt?.sessionId !== sessionId) return;
    setBusy(true); setError(null);
    try { const { data } = await readApiJson<{ data: T }>(await recover(sessionId, receipt.data.operationId)); setReceipt({ sessionId, data }); }
    catch (error) { setError(error instanceof Error ? error.message : String(error)); }
    finally { setBusy(false); }
  }, [recover, sessionId, receipt]);
  return { operation: receipt?.sessionId === sessionId ? receipt.data : null, error, busy, reconcile };
}
