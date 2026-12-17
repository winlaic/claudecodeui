import { fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, expect, test, vi } from 'vitest';

import { ProjectNotifications } from '@/modules/project-workspace/ProjectNotifications';
import type { SessionNotificationNotice } from '@/shared/types';

const mocks = vi.hoisted(() => ({ close: vi.fn(), tab: vi.fn(), sidebar: vi.fn(), refresh: vi.fn(), provider: vi.fn() }));
vi.mock('@/modules/project-workspace/context/ProjectsStateContext', () => ({
  useProjectSidebarState: () => ({ sidebarSharedProps: { projects: [], onCloseSettings: mocks.close } }),
  useProjectMainState: () => ({ activeTab: 'chat', selectedSession: null, routeSessionId: null }),
  useProjectEffectsState: () => ({ setActiveTab: mocks.tab, setSidebarOpen: mocks.sidebar, refreshProjectsSilently: mocks.refresh }),
}));
vi.mock('@/shared/context/WebSocketContext', () => ({ useWebSocket: () => ({ subscribe: () => () => {} }) }));
vi.mock('@/shared/selectedProvider', () => ({ writeSelectedProvider: mocks.provider }));
vi.mock('@/modules/session-notifications', () => ({ SessionNotificationsProvider: ({ children, onOpen }: { children: ReactNode; onOpen: (notice: SessionNotificationNotice) => void }) => <div>{children}<button onClick={() => onOpen({ id: 'notice', sessionId: 'other/session', provider: 'codex', projectName: 'Other', sessionName: 'Conversation', event: 'finished' })}>Open notice</button></div> }));
afterEach(() => { vi.clearAllMocks(); Reflect.deleteProperty(navigator, 'serviceWorker'); });

test('a page notice closes settings and opens its conversation in Chat', () => {
  const navigate = vi.fn();
  render(<ProjectNotifications navigate={navigate}>Workspace</ProjectNotifications>);
  fireEvent.click(screen.getByRole('button', { name: 'Open notice' }));
  expect(mocks.close).toHaveBeenCalledTimes(1);
  expect(mocks.tab).toHaveBeenCalledWith('chat');
  expect(mocks.sidebar).toHaveBeenCalledWith(false);
  expect(mocks.provider).toHaveBeenCalledWith('codex');
  expect(navigate).toHaveBeenCalledWith('/session/other%2Fsession');
});

test('system notification clicks share the same settings and navigation path', () => {
  const worker = new EventTarget();
  Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: worker });
  const navigate = vi.fn();
  render(<ProjectNotifications navigate={navigate}>Workspace</ProjectNotifications>);
  worker.dispatchEvent(new MessageEvent('message', { data: { type: 'notification:navigate', sessionId: 'target', provider: 'claude' } }));
  expect(mocks.close).toHaveBeenCalledTimes(1);
  expect(mocks.tab).toHaveBeenCalledWith('chat');
  expect(mocks.provider).toHaveBeenCalledWith('claude');
  expect(navigate).toHaveBeenCalledWith('/session/target');
});
