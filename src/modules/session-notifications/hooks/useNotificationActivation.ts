import { useCallback, useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';

import { api } from '@/shared/api';
import { useToast } from '@/shared/hooks/useToast';
import type { LLMProvider, SessionNotificationHistoryPage, SessionNotificationNotice } from '@/shared/types';

type ResultSnapshot = {
  notices: Map<number, SessionNotificationNotice>;
  cursor?: number;
  loading?: Promise<void>;
};

function collectResults(snapshot: ResultSnapshot, notices: SessionNotificationNotice[]) {
  for (const notice of notices) {
    if (notice.sequence && (notice.event === 'finished' || notice.event === 'failed')) {
      snapshot.notices.set(notice.sequence, notice);
    }
  }
}

/** SessionNotificationsProvider consumes the clicked occurrence for the unified tray and system notifications. */
export function useNotificationActivation(onOpen: (notice: SessionNotificationNotice) => void) {
  const { t } = useTranslation('settings');
  const { toast, showToast } = useToast();
  // StrictMode and concurrent click delivery share an outstanding deletion for the same occurrence.
  const pending = useRef(new Map<number, Promise<void>>());
  // Keep unread occurrences independent of whether the tray is expanded. A read
  // consumes only sequences already known at the moment of the interaction.
  const results = useRef<ResultSnapshot>({ notices: new Map() });
  const trackResults = useCallback((notices: SessionNotificationNotice[], replace = false, nextCursor?: number) => {
    if (replace) results.current = { notices: new Map(), cursor: nextCursor };
    collectResults(results.current, notices);
  }, []);
  // Page, worker and direct browser clicks share the same confirmation path, even without a socket echo.
  const listeners = useRef(new Set<(sequence: number) => void>());
  const subscribeRemoval = useCallback((listener: (sequence: number) => void) => {
    listeners.current.add(listener);
    return () => { listeners.current.delete(listener); };
  }, []);
  // Preference hydration may rerender the provider after this deep link has already been consumed.
  const consumedLink = useRef<string | null>(null);
  const remove = useCallback((sequence: unknown): Promise<void> => {
    if (typeof sequence !== 'number' || !Number.isSafeInteger(sequence) || sequence <= 0) return Promise.resolve();
    const outstanding = pending.current.get(sequence);
    if (outstanding) return outstanding;
    const operation = Promise.resolve().then(async () => {
      try {
        const response = await api.notifications.remove(sequence);
        if (!response.ok) throw new Error('Notification removal failed');
        results.current.notices.delete(sequence);
        listeners.current.forEach(listener => listener(sequence));
      } catch {
        showToast(t('notifications.center.clearFailed'), 'error');
      }
    }).finally(() => { pending.current.delete(sequence); });
    pending.current.set(sequence, operation);
    return operation;
  }, [showToast, t]);
  const readResults = useCallback((sessionId: string, provider: LLMProvider) => {
    // A deletion can trigger a head refresh while earlier pages are in flight.
    // Finish the original snapshot without adding its records to the new one.
    const snapshot = results.current;
    const consume = (before = Infinity) => {
      for (const [sequence, notice] of snapshot.notices) {
        if (sequence < before && notice.sessionId === sessionId && (!notice.provider || notice.provider === provider)) void remove(sequence);
      }
    };
    consume();
    const boundary = snapshot.cursor;
    if (!boundary) return;
    snapshot.loading ??= (async () => {
      while (snapshot.cursor) {
        const response = await api.notifications.history(snapshot.cursor);
        if (!response.ok) break;
        const { data } = await response.json() as { data: SessionNotificationHistoryPage };
        collectResults(snapshot, data.notifications);
        snapshot.cursor = data.nextCursor && data.nextCursor < snapshot.cursor ? data.nextCursor : undefined;
      }
    })().catch(() => { /* Keep the cursor for the next interaction. */ })
      .finally(() => { snapshot.loading = undefined; });
    // Later arrivals cannot belong to this interaction, even on a slow connection.
    void snapshot.loading.then(() => consume(boundary));
  }, [remove]);
  const openNotice = useCallback((notice: SessionNotificationNotice) => {
    void remove(notice.sequence);
    onOpen(notice);
  }, [onOpen, remove]);
  useEffect(() => {
    // A worker cannot use the page's bearer token. A new window consumes the scoped deep link after authentication.
    const sequence = new URL(window.location.href).searchParams.get('notification');
    if (sequence !== null && consumedLink.current !== sequence) { consumedLink.current = sequence; void remove(Number(sequence)); }
    if (!('serviceWorker' in navigator)) return;
    const worker = navigator.serviceWorker;
    const receive = (event: MessageEvent) => {
      if (event.data?.type !== 'notification:navigate') return;
      void remove(event.data.notificationSequence);
    };
    worker.addEventListener('message', receive);
    return () => worker.removeEventListener('message', receive);
  }, [remove]);
  return { openNotice, subscribeRemoval, toast, trackResults, readResults };
}
