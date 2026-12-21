import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

import { api, readApiJson } from '@/shared/api';
import type { ServerEvent, SessionMetadataSnapshot } from '@/shared/types';

/** ChatInterface shares one metadata snapshot across history actions and the native composer controls. */
export function useSessionMetadata(sessionId: string | null, subscribe: (listener: (event: ServerEvent) => void) => () => void) {
  // Metadata is scoped with its session so switching views cannot expose stale capabilities.
  const [snapshot, setSnapshot] = useState<{ sessionId: string; data: SessionMetadataSnapshot } | null>(null);
  // Read failures belong to their session and must not leak into the next conversation's controls.
  const [error, setError] = useState<{ sessionId: string; message: string } | null>(null);
  const currentSession = useRef(sessionId);
  useLayoutEffect(() => { currentSession.current = sessionId; }, [sessionId]);
  const requestEpoch = useRef(0);
  const refresh = useCallback(async () => {
    if (!sessionId || currentSession.current !== sessionId) return;
    const epoch = ++requestEpoch.current;
    try {
      const { data } = await readApiJson<{ data: SessionMetadataSnapshot }>(await api.sessionMetadata.read(sessionId));
      if (currentSession.current === sessionId && requestEpoch.current === epoch) { setSnapshot({ sessionId, data }); setError(null); }
    } catch (error) {
      if (currentSession.current === sessionId && requestEpoch.current === epoch) {
        setError({ sessionId, message: error instanceof Error ? error.message : String(error) });
      }
    }
  }, [sessionId]);
  useEffect(() => {
    let stopped = false;
    let turnId: string | undefined;
    queueMicrotask(() => { if (!stopped) void refresh(); });
    const stop = subscribe((event) => {
      if (event.sessionId !== sessionId) return;
      const newTurn = event.kind === 'status' && typeof event.turnId === 'string' && event.turnId !== turnId;
      if (newTurn && typeof event.turnId === 'string') turnId = event.turnId;
      if (['session_upserted', 'history_operation', 'session_metadata', 'complete'].includes(event.kind ?? '') || newTurn) void refresh();
    });
    return () => { stopped = true; stop(); };
  }, [refresh, sessionId, subscribe]);
  return { data: snapshot?.sessionId === sessionId ? snapshot.data : null, error: error?.sessionId === sessionId ? error.message : null, refresh };
}
