import { useCallback, useEffect, useLayoutEffect, useRef } from 'react';
import type { ReactNode } from 'react';
import type { NavigateFunction } from 'react-router-dom';

import { SessionNotificationsProvider } from '@/modules/session-notifications';
import { useWebSocket } from '@/shared/context/WebSocketContext';
import { writeSelectedProvider } from '@/shared/selectedProvider';
import type { LLMProvider, SessionNotificationNotice } from '@/shared/types';
import { useProjectEffectsState, useProjectSidebarState, useProjectMainState } from '@/modules/project-workspace/context/ProjectsStateContext';

/** Used within project-workspace to bind page/system notifications to project names and one navigation path. */
export function ProjectNotifications({ children, navigate }: { children: ReactNode; navigate: NavigateFunction }) {
  const { sidebarSharedProps } = useProjectSidebarState();
  const { onCloseSettings } = sidebarSharedProps;
  const { setActiveTab, setSidebarOpen, refreshProjectsSilently } = useProjectEffectsState();
  const { subscribe } = useWebSocket();
  const { activeTab, selectedSession, routeSessionId } = useProjectMainState();
  const viewedSession = activeTab === 'chat' && !sidebarSharedProps.showSettings ? selectedSession?.id ?? routeSessionId : null;
  const openSession = useCallback((sessionId?: string, provider?: LLMProvider) => {
    if (provider) writeSelectedProvider(provider);
    onCloseSettings();
    setActiveTab('chat');
    setSidebarOpen(false);
    void refreshProjectsSilently();
    navigate(sessionId ? `/session/${encodeURIComponent(sessionId)}` : '/');
  }, [navigate, refreshProjectsSilently, setActiveTab, setSidebarOpen, onCloseSettings]);
  const open = useCallback((notice: SessionNotificationNotice) => openSession(notice.sessionId, notice.provider), [openSession]);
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
      );
    };
    worker.addEventListener('message', receive);
    return () => worker.removeEventListener('message', receive);
  }, []);
  return <SessionNotificationsProvider activeSessionId={viewedSession} subscribe={subscribe} onOpen={open}>{children}</SessionNotificationsProvider>;
}
