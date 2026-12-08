import { useCallback, useLayoutEffect, useRef } from 'react';

/** Composer commands and asynchronous question cards share the same navigation boundary. */
export function useChatSessionBinding(
  routeSessionId: string | null,
  boundSessionId: string | null,
) {
  // Retained callbacks read the latest committed binding, never a discarded render.
  const commandTargetRef = useRef({ routeSessionId, boundSessionId });
  useLayoutEffect(() => {
    commandTargetRef.current = { routeSessionId, boundSessionId };
  }, [routeSessionId, boundSessionId]);

  const isCurrentSession = useCallback((targetSessionId?: string | null): boolean => {
    const { routeSessionId, boundSessionId } = commandTargetRef.current;
    return (!routeSessionId || routeSessionId === boundSessionId)
      && (targetSessionId === undefined || targetSessionId === boundSessionId);
  }, []);

  // UI availability derives directly from props rather than reading a ref during render.
  const isSessionBound = !routeSessionId || routeSessionId === boundSessionId;
  return { commandTargetRef, isSessionBound, isCurrentSession };
}
