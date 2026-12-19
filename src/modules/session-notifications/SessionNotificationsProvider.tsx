import { useCallback, useEffect, useMemo, useRef, useLayoutEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import { api } from '@/shared/api';
import { Toast } from '@/shared/ui';
import { createDefaultNotificationPreferences, normalizeNotificationPreferences } from '@/shared/utils';
import type { NotificationPreferencesState, SessionNotificationNotice, SubscribeServerEvents } from '@/shared/types';
import { SessionNotificationCards } from '@/modules/session-notifications/SessionNotificationCards';
import { useSessionNotificationEvents } from '@/modules/session-notifications/hooks/useSessionNotificationEvents';
import { useNotificationActivation } from '@/modules/session-notifications/hooks/useNotificationActivation';
import { SessionNotificationActionsContext } from '@/modules/session-notifications/context/SessionNotificationActionsContext';
import { showSystemNotification, syncSystemNotificationLabels } from '@/modules/session-notifications/browserNotifications';

function isEventEnabled(preferences: NotificationPreferencesState, event: SessionNotificationNotice['event']) {
  return event === 'question' ? preferences.events.actionRequired : event === 'failed' ? preferences.events.error : preferences.events.stop;
}

/** Mounted by project-workspace to own global live notifications independently of the selected chat. */
export function SessionNotificationsProvider({ children, subscribe, onOpen, activeSessionId = null }: {
  activeSessionId?: string | null; children: ReactNode; subscribe: SubscribeServerEvents; onOpen: (notice: SessionNotificationNotice) => void;
}) {
  const { t } = useTranslation('settings');
  const viewed = useRef(activeSessionId);
  useEffect(() => {
    void syncSystemNotificationLabels({ question: t('notifications.sessionCards.question'), finished: t('notifications.sessionCards.finished'),
      stopped: t('notifications.sessionCards.stopped'), failed: t('notifications.sessionCards.failed') }).catch(() => {});
  }, [t]);
  // Only undismissed popup notices are retained; each card owns its lifetime and exit animation.
  const [notices, setNotices] = useState<SessionNotificationNotice[]>([]);
  useLayoutEffect(() => {
    viewed.current = activeSessionId;
    if (!activeSessionId) return;
    // Opening a different conversation dismisses its existing popup, independently of browser focus or visibility.
    setNotices(items => items.some(item => item.sessionId === activeSessionId) ? items.filter(item => item.sessionId !== activeSessionId) : items);
  }, [activeSessionId]);
  // Synchronous delivery reads the last saved preferences before React has committed their state.
  const preferenceRef = useRef(createDefaultNotificationPreferences());
  // Saved lifetime changes also update already-visible cards and their timers.
  const [inAppDurationSeconds, setInAppDurationSeconds] = useState<NotificationPreferencesState['inAppDurationSeconds']>(10);
  // Prevent an older initial fetch from replacing a preference save that completed while it was in flight.
  const revision = useRef(0);
  // Native notification cleanup survives asynchronous browser delivery and is released on disable/unmount.
  const nativeCleanups = useRef(new Set<() => void>());
  // An asynchronous native delivery may finish after the workspace has unmounted.
  const alive = useRef(true);
  // Fresh events wait for the initial preference read; default-off must not discard a saved opt-in.
  const preferenceLoad = useRef({ ready: false, waiters: new Set<() => void>() });
  const finishPreferenceLoad = useCallback(() => {
    preferenceLoad.current.ready = true;
    preferenceLoad.current.waiters.forEach(resolve => resolve());
    preferenceLoad.current.waiters.clear();
  }, []);
  const updatePreferences = useCallback((value: NotificationPreferencesState) => {
    revision.current++;
    preferenceRef.current = normalizeNotificationPreferences(value);
    setInAppDurationSeconds(preferenceRef.current.inAppDurationSeconds);
    finishPreferenceLoad();
    if (!preferenceRef.current.channels.inApp) setNotices([]);
    if (!preferenceRef.current.channels.browser) { nativeCleanups.current.forEach(close => close()); nativeCleanups.current.clear(); }
  }, [finishPreferenceLoad]);
  useEffect(() => {
    let active = true;
    const requestedRevision = revision.current;
    void api.settings.notificationPreferences().then(async response => {
      if (!response.ok) return;
      const data = await response.json();
      if (active && revision.current === requestedRevision && data.success) updatePreferences(data.preferences);
    }).catch(error => console.error('[SessionNotifications] Preferences unavailable', error))
      .finally(() => { if (active) finishPreferenceLoad(); });
    return () => { active = false; };
  }, [updatePreferences, finishPreferenceLoad]);
  useEffect(() => {
    alive.current = true;
    const cleanups = nativeCleanups.current;
    return () => { alive.current = false; finishPreferenceLoad(); cleanups.forEach(close => close()); cleanups.clear(); };
  }, [finishPreferenceLoad]);
  const dismiss = useCallback((id: string) => setNotices(items => items.filter(item => item.id !== id)), []);
  const { openNotice, toast } = useNotificationActivation(onOpen, dismiss);
  const receive = useCallback((notice: SessionNotificationNotice) => {
    const current = preferenceRef.current;
    if (!isEventEnabled(current, notice.event)) return;
    // The conversation selected inside CloudCLI remains selected when the browser tab is in the background.
    const isViewed = viewed.current === notice.sessionId;
    if (current.channels.inApp && !isViewed) setNotices(items => [notice, ...items]);
    if (current.channels.browser) {
      const label = t(`notifications.sessionCards.${notice.event}`);
      void showSystemNotification(notice, label, () => openNotice(notice)).then(close => {
        if (!alive.current || !preferenceRef.current.channels.browser) { close(); return; }
        const timer = window.setTimeout(() => cleanup(), 10_000);
        const cleanup = () => { window.clearTimeout(timer); close(); nativeCleanups.current.delete(cleanup); };
        nativeCleanups.current.add(cleanup);
      }).catch(error => console.error('[SessionNotifications] System notification unavailable', error));
    }
  }, [openNotice, t]);
  const shouldNotify = useCallback(async (event: SessionNotificationNotice['event']) => {
    if (!preferenceLoad.current.ready) await new Promise<void>(resolve => preferenceLoad.current.waiters.add(resolve));
    const current = preferenceRef.current;
    return alive.current && Boolean(current.channels.inApp || current.channels.browser)
      && isEventEnabled(current, event);
  }, []);
  useSessionNotificationEvents(subscribe, receive, shouldNotify);
  const clearPopups = useCallback((through: number) => setNotices(items => items.filter(item => item.sequence !== undefined && item.sequence > through)), []);
  const actions = useMemo(() => ({ subscribe, updatePreferences, openNotice, dismissPopup: dismiss, clearPopups }), [subscribe, updatePreferences, openNotice, dismiss, clearPopups]);
  return <SessionNotificationActionsContext.Provider value={actions}>
    {children}
    <SessionNotificationCards notices={notices} durationSeconds={inAppDurationSeconds} onDismiss={dismiss} onOpen={openNotice} />
    <Toast toast={toast} />
  </SessionNotificationActionsContext.Provider>;
}
