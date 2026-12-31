import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { ContextType, ReactNode } from 'react';
import type { NavigateFunction } from 'react-router-dom';

import { SessionNotificationsProvider } from '@/modules/session-notifications';
import { NotificationJumpContext } from '@/shared/context/NotificationJumpContext';
import { useWebSocket } from '@/shared/context/WebSocketContext';
import { writeSelectedProvider } from '@/shared/selectedProvider';
import type { LLMProvider, SessionNotificationNotice } from '@/shared/types';
import { useProjectEffectsState, useProjectMainState, useProjectSidebarState } from '@/modules/project-workspace/context/ProjectsStateContext';

/** Used within project-workspace to bind page/system notifications to project names and one navigation path. */
export function ProjectNotifications({ children, navigate }: { children: ReactNode; navigate: NavigateFunction }) {
  const { sidebarSharedProps } = useProjectSidebarState();
  const { onCloseSettings } = sidebarSharedProps;
  const { setActiveTab, setSidebarOpen, refreshProjectsSilently } = useProjectEffectsState();
  const { subscribe } = useWebSocket();
  const { routeSessionId } = useProjectMainState();
  // Keep the request through route resolution, including clicks on the already open session.
  const [jump, setJump] = useState<ContextType<typeof NotificationJumpContext>>(null);
  useEffect(() => () => {
    // On leaving, discard only this route's unconsumed request, never the next one's.
    setJump(pending => pending?.sessionId === routeSessionId ? null : pending);
  }, [routeSessionId]);
  const openSession = useCallback((sessionId?: string, provider?: LLMProvider, event?: SessionNotificationNotice['event']) => {
    setJump(sessionId && (event === 'finished' || event === 'failed')
      ? { sessionId, consume: () => setJump(null) } : null);
    if (provider) writeSelectedProvider(provider);
    onCloseSettings();
    setActiveTab('chat');
    setSidebarOpen(false);
    void refreshProjectsSilently();
    navigate(sessionId ? `/session/${encodeURIComponent(sessionId)}` : '/');
  }, [navigate, refreshProjectsSilently, setActiveTab, setSidebarOpen, onCloseSettings]);
  const open = useCallback((notice: SessionNotificationNotice) => openSession(notice.sessionId, notice.provider, notice.event), [openSession]);
  // Worker messages use current workspace actions without re-registering on every sidebar delta.
  const latestNavigation = useRef(openSession);
  useLayoutEffect(() => { latestNavigation.current = openSession; }, [openSession]);
  useEffect(() => {
    if (!('serviceWorker' in navigator)) return;
    const worker = navigator.serviceWorker;
    const receive = (event: MessageEvent) => {
      const message = event.data;
      if (!message || message.type !== 'notification:navigate') return;
      latestNavigation.current(
        typeof message.sessionId === 'string' ? message.sessionId : undefined,
        typeof message.provider === 'string' && message.provider.trim() ? message.provider as LLMProvider : undefined,
        message.noticeEvent,
      );
    };
    worker.addEventListener('message', receive);
    return () => worker.removeEventListener('message', receive);
  }, []);
  return <SessionNotificationsProvider subscribe={subscribe} onOpen={open}>
    <NotificationJumpContext.Provider value={jump?.sessionId === routeSessionId ? jump : null}>
      {children}
    </NotificationJumpContext.Provider>
  </SessionNotificationsProvider>;
}
