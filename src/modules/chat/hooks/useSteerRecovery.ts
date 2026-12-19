import { useEffect, useRef } from 'react';

import type { PendingChatInput } from '@/shared/types';

/** Composer reconciles a submitted input after reconnect or turn end without changing its newer draft. */
export function useSteerRecovery({ pending, sessionKey, isLoading, isConnected, expectedTurnId, retry }: {
  pending: PendingChatInput[];
  sessionKey: string | null;
  isLoading: boolean;
  isConnected: boolean;
  expectedTurnId?: string | null;
  retry: (steer: PendingChatInput) => void;
}) {
  // One recovery per native state prevents an uncertain receipt from forming a resend loop.
  const attempted = useRef(new Map<string, string>());
  // A fresh transport allows persisted inputs to be reconciled again with the same UUID.
  const connection = useRef({ connected: false, epoch: 0 });
  useEffect(() => {
    const reconnected = isConnected && !connection.current.connected;
    if (reconnected) connection.current.epoch++;
    connection.current.connected = isConnected;
    const live = new Set(pending.map(steer => steer.messageId));
    for (const id of attempted.current.keys()) if (!live.has(id)) attempted.current.delete(id);
    if (!isConnected || !sessionKey) return;
    const state = JSON.stringify([sessionKey, expectedTurnId, isLoading, connection.current.epoch]);
    for (const steer of pending) {
      // Ordinary sends must never be replayed as steers after an uncertain receipt.
      if (steer.delivery === 'send' || steer.delivery === 'queue' || ['queued', 'failed', 'blocked', 'unknown', 'restoring', 'discarding'].includes(steer.status)) continue;
      if (steer.sessionKey !== sessionKey || (steer.status === 'sending' && !reconnected)) continue;
      if (steer.status === 'accepted' && isLoading && !reconnected) continue;
      if (attempted.current.get(steer.messageId) === state) continue;
      attempted.current.set(steer.messageId, state);
      retry(steer);
    }
  }, [expectedTurnId, isConnected, isLoading, pending, retry, sessionKey]);
}
