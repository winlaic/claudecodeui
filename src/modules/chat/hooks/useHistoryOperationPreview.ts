import { useCallback, useEffect, useRef, useState } from 'react';

import { api, readApiJson } from '@/shared/api';
import type { SessionHistoryConfirmation, SessionHistoryOperation, SessionHistoryPreview } from '@/shared/types';

/** ChatInterface and its composer share one confirmation flow for versioned native history operations. */
export function useHistoryOperationPreview(sessionId?: string | null) {
  // The active preview must remain visible while the user's decision is pending.
  const [confirmation, setConfirmation] = useState<SessionHistoryConfirmation | null>(null);
  const requestEpoch = useRef(0);
  const resolver = useRef<((preview: SessionHistoryPreview | null) => void) | null>(null);
  const resolve = useCallback((accepted: boolean) => {
    resolver.current?.(accepted && confirmation?.preview.canRevert ? confirmation.preview : null);
    resolver.current = null;
    setConfirmation(null);
  }, [confirmation]);
  useEffect(() => {
    requestEpoch.current++;
    resolver.current?.(null); resolver.current = null;
    return () => { requestEpoch.current++; resolver.current?.(null); };
  }, [sessionId]);
  const confirm = useCallback(async (sessionId: string, targetTurnId: string, kind: SessionHistoryOperation['kind']): Promise<SessionHistoryPreview | null> => {
    const epoch = ++requestEpoch.current;
    const body = await readApiJson<{ data: SessionHistoryPreview }>(await api.sessionHistory.preview(sessionId, targetTurnId));
    if (epoch !== requestEpoch.current) return null;
    resolver.current?.(null);
    setConfirmation({ sessionId, kind, preview: body.data });
    return new Promise((resolve) => { resolver.current = resolve; });
  }, []);
  return { confirmation: confirmation?.sessionId === sessionId ? confirmation : null, confirm, resolve };
}
