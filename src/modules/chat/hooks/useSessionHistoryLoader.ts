import { useCallback, useLayoutEffect, useRef, useState } from 'react';

import type { CanRequestHistory, SessionSlot } from '@/shared/types';
import type { SessionStore } from '@/modules/chat/hooks/useSessionStore';
import { SESSION_MESSAGES_PAGE_SIZE } from '@/modules/chat/utils/sessionMessagePagination';

/** Chat session state delegates initial-load ownership and visible failures to this hook; the session store continues to own cached messages. */
export function useSessionHistoryLoader(sessionId: string | null, active: boolean, fetchHistory: SessionStore['fetchFromServer']) {
  // Only the currently viewed request may end its loading indicator or expose its failure.
  const [state, setState] = useState<{ sessionId: string; loading: boolean; error?: string } | null>(null);
  const target = useRef({ sessionId, active });
  const revision = useRef(0);
  const requests = useRef(new Map<string, ReturnType<SessionStore['fetchFromServer']>>());
  const currentRequest = useRef<{ sessionId: string; revision: number; promise: Promise<void> } | null>(null);
  useLayoutEffect(() => { target.current = { sessionId, active }; revision.current++; }, [active, sessionId]);

  const start = useCallback((id: string, onLoaded: (slot: SessionSlot) => void, canRequest: CanRequestHistory, retry: boolean, cached?: SessionSlot): Promise<void> => {
    if (target.current.sessionId !== id || !target.current.active) return Promise.resolve();
    // Re-running the owning effect is not a new user request, even after a failure. Explicit retry gets a new view revision.
    if (!retry && currentRequest.current?.sessionId === id && currentRequest.current.revision === revision.current) return currentRequest.current.promise;
    const epoch = ++revision.current;
    setState({ sessionId: id, loading: true });
    // A return visit retains already loaded pages; only an explicit retry replaces them with the first page.
    let request = !retry && cached?.fetchedAt && cached.status !== 'error' ? Promise.resolve(cached) : requests.current.get(id);
    if (!request) {
      request = fetchHistory(id, { limit: SESSION_MESSAGES_PAGE_SIZE, offset: 0, canRequest });
      requests.current.set(id, request);
      const forget = () => { if (requests.current.get(id) === request) requests.current.delete(id); };
      void request.then(forget, forget);
    }
    const ownsView = () => revision.current === epoch && target.current.sessionId === id && target.current.active;
    const completion = (async () => { try {
      const slot = await request;
      if (!ownsView()) return;
      if (!slot || slot.status === 'error' || !slot.fetchedAt) throw new Error(slot?.error ?? 'Conversation history could not be loaded.');
      onLoaded(slot);
      setState({ sessionId: id, loading: false });
    } catch (error) {
      if (ownsView()) setState({ sessionId: id, loading: false, error: error instanceof Error ? error.message : String(error) });
    } })();
    currentRequest.current = { sessionId: id, revision: epoch, promise: completion };
    return completion;
  }, [fetchHistory]);

  const load = useCallback((id: string, onLoaded: (slot: SessionSlot) => void, canRequest: CanRequestHistory, cached?: SessionSlot) => start(id, onLoaded, canRequest, false, cached), [start]);
  const reload = useCallback((id: string, onLoaded: (slot: SessionSlot) => void, canRequest: CanRequestHistory) => start(id, onLoaded, canRequest, true), [start]);

  return {
    load,
    reload,
    loading: Boolean(active && sessionId && (state?.sessionId !== sessionId || state.loading)),
    error: active && state?.sessionId === sessionId ? state.error ?? null : null,
  };
}
