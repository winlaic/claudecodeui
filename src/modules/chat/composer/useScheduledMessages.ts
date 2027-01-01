import { useCallback, useEffect, useRef, useState } from 'react';

import { api, readApiJson } from '@/shared/api';
import type { ScheduledMessage, ServerEvent } from '@/shared/types';

/**
 * The messages queued to be sent to one session later.
 *
 * Fetched when the session is opened and read again whenever the server
 * announces a change to that session's list (`scheduled_messages_changed`).
 * The list changes without this client doing anything: the server's timer
 * sends a message, or records why it could not, and another tab or device
 * can schedule or cancel one. A reconnect reads it again too, because an
 * announcement sent while the socket was down is lost.
 *
 * `subscribe` is the websocket context's. A caller that leaves it out still
 * gets the list, read on open and after its own schedule or cancel, but not
 * the live updates.
 */
export function useScheduledMessages(
  sessionId: string | null,
  subscribe?: (listener: (event: ServerEvent) => void) => () => void,
) {
  // Mutations with no receipt can have succeeded. Preserve the draft and offer a read-only refresh.
  const [failure, setFailure] = useState<{ action: 'load' | 'create' | 'cancel'; details: unknown } | null>(null);
  const dismissFailure = useCallback(() => setFailure(null), []);
  // Suppress repeated taps while waiting for a scheduling response.
  const [busy, setBusy] = useState(false);
  const pendingSession = useRef<string | null>(null);
  // Keep the last confirmed list if a subsequent refresh fails.
  const [scheduledMessages, setScheduledMessages] = useState<ScheduledMessage[]>([]);
  // Which session the list on screen belongs to. A fetch that resolves after
  // the user has moved on must not put the old session's banner on the new one.
  const activeSessionRef = useRef(sessionId);
  // Numbers each list request so only the newest answer is shown. A message
  // that fails right after it is claimed announces two changes back to back,
  // and the older answer arriving last would put the earlier state back.
  const latestRequestRef = useRef(0);

  const refresh = useCallback(async () => {
    // No session means nothing to fetch; the render-time reset below already
    // cleared whatever the previous session had on screen.
    if (!sessionId || activeSessionRef.current !== sessionId) {
      return;
    }

    const request = ++latestRequestRef.current;
    try {
      const response = await api.scheduledMessages.list(sessionId);
      const payload = await readApiJson<{ data: ScheduledMessage[] }>(response);
      if (!Array.isArray(payload.data)) throw new Error('INVALID_RESPONSE');
      if (activeSessionRef.current !== sessionId || request !== latestRequestRef.current) {
        return;
      }
      setScheduledMessages(payload.data);
      setFailure(null);
    } catch (error) {
      if (activeSessionRef.current === sessionId && request === latestRequestRef.current) {
        setFailure({ action: 'load', details: error });
      }
    }
  }, [sessionId]);

  // Cleared during the switch render, not by the fetch that follows: the
  // previous session's banner must never paint over the new session, not even
  // for the frame before an effect could run.
  const [renderedSessionId, setRenderedSessionId] = useState(sessionId);
  if (renderedSessionId !== sessionId) {
    setRenderedSessionId(sessionId);
    setScheduledMessages([]);
    setFailure(null);
    setBusy(false);
  }

  useEffect(() => {
    activeSessionRef.current = sessionId;
    pendingSession.current = null;
    void refresh();
  }, [refresh, sessionId]);

  useEffect(() => {
    // No socket to listen on: the list stays as last read, as it did before
    // the server announced changes.
    if (!subscribe) {
      return;
    }

    return subscribe((event) => {
      if (
        event.kind === 'websocket_reconnected'
        || (event.kind === 'scheduled_messages_changed' && event.sessionId === sessionId)
      ) {
        void refresh();
      }
    });
  }, [refresh, sessionId, subscribe]);

  const mutate = useCallback(async (action: 'create' | 'cancel', request: () => Promise<Response>) => {
    if (!sessionId || activeSessionRef.current !== sessionId || pendingSession.current === sessionId) return false;
    pendingSession.current = sessionId;
    setBusy(true);
    try {
      const response = await request();
      if (response.status !== 204) await readApiJson(response);
      await refresh();
      return true;
    } catch (error) {
      // Reconcile uncertain writes with a read. Never retry the write automatically.
      await refresh();
      if (activeSessionRef.current === sessionId) setFailure({ action, details: error });
      return false;
    } finally {
      if (pendingSession.current === sessionId) {
        pendingSession.current = null;
        setBusy(false);
      }
    }
  }, [refresh, sessionId]);

  const schedule = useCallback((input: {
    content: string;
    scheduledFor: Date;
    options?: Record<string, unknown>;
  }) => sessionId ? mutate('create', () => api.scheduledMessages.create({
    sessionId,
    content: input.content,
    scheduledFor: input.scheduledFor.toISOString(),
    options: input.options,
  })) : Promise.resolve(false), [mutate, sessionId]);

  const cancel = useCallback((id: string) => mutate('cancel', () => api.scheduledMessages.cancel(id)), [mutate]);

  return { scheduledMessages, schedule, cancel, refresh, busy, failure, dismissFailure };
}
