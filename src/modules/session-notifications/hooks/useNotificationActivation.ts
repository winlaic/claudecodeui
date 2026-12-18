import { useCallback, useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';

import { api } from '@/shared/api';
import { useToast } from '@/shared/hooks/useToast';
import type { SessionNotificationNotice } from '@/shared/types';

/** SessionNotificationsProvider owns consumption for popup, center and native notification clicks. */
export function useNotificationActivation(onOpen: (notice: SessionNotificationNotice) => void, dismissPopup: (id: string) => void) {
  const { t } = useTranslation('settings');
  const { toast, showToast } = useToast();
  // StrictMode and concurrent click delivery share an outstanding deletion for the same occurrence.
  const pending = useRef(new Map<number, Promise<void>>());
  const remove = useCallback((sequence: unknown): Promise<void> => {
    if (typeof sequence !== 'number' || !Number.isSafeInteger(sequence) || sequence <= 0) return Promise.resolve();
    const outstanding = pending.current.get(sequence);
    if (outstanding) return outstanding;
    const operation = Promise.resolve().then(async () => {
      try {
        const response = await api.notifications.remove(sequence);
        if (!response.ok) throw new Error('Notification removal failed');
      } catch {
        showToast(t('notifications.center.clearFailed'), 'error');
      }
    }).finally(() => { pending.current.delete(sequence); });
    pending.current.set(sequence, operation);
    return operation;
  }, [showToast, t]);
  const openNotice = useCallback((notice: SessionNotificationNotice) => {
    dismissPopup(notice.id);
    void remove(notice.sequence);
    onOpen(notice);
  }, [dismissPopup, onOpen, remove]);
  useEffect(() => {
    // A worker cannot use the page's bearer token. A new window consumes the scoped deep link after authentication.
    const sequence = new URL(window.location.href).searchParams.get('notification');
    if (sequence !== null) void remove(Number(sequence));
    if (!('serviceWorker' in navigator)) return;
    const worker = navigator.serviceWorker;
    const receive = (event: MessageEvent) => {
      if (event.data?.type !== 'notification:navigate') return;
      if (typeof event.data.noticeId === 'string') dismissPopup(event.data.noticeId);
      void remove(event.data.notificationSequence);
    };
    worker.addEventListener('message', receive);
    return () => worker.removeEventListener('message', receive);
  }, [dismissPopup, remove]);
  return { openNotice, toast };
}
