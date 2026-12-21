import { useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import '@/modules/i18n';
import WorkspaceHeader from '@/modules/project-workspace/WorkspaceHeader';
import type { AppTab, Project } from '@/shared/types';

vi.mock('@/shared/context/WebSocketContext', () => ({ useWebSocket: () => ({ connectionStatus: 'connected' }) }));
vi.mock('@/modules/plugins', () => ({
  usePlugins: () => ({ plugins: [
    { name: 'test', displayName: 'Test plugin', enabled: true },
    { name: 'hidden', displayName: 'Hidden plugin', enabled: false },
  ] }),
  PluginIcon: () => null,
}));

const PROJECT: Project = { projectId: 'test', path: '/repo', fullPath: '/repo', displayName: 'A long project name', sessions: [] };

function Header({ mobile = true, extras = true }: { mobile?: boolean; extras?: boolean }) {
  // Exercise the real header after changing a view rather than replacing it with a mock.
  const [tab, setTab] = useState<AppTab>('chat');
  return <WorkspaceHeader activeTab={tab} setActiveTab={setTab} selectedProject={PROJECT} selectedSession={null}
    shouldShowTasksTab={extras} shouldShowBrowserTab={extras} isMobile={mobile}
    onMenuClick={() => {}} onRenameSession={async () => true} />;
}

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  Element.prototype.scrollIntoView = () => {};
});

afterEach(() => vi.unstubAllGlobals());

it('replaces the mobile tab row with one icon menu and updates it after selection', () => {
  render(<Header />);
  expect(screen.queryByRole('tablist')).toBeNull();
  const trigger = screen.getByRole('button', { name: 'Workspace views: Chat' });
  expect(trigger.className).toContain('h-8 w-8');
  expect(trigger.querySelector('.lucide-message-square')).not.toBeNull();
  fireEvent.click(trigger);
  expect(screen.getByRole('menuitem', { name: 'Browser' })).toBeTruthy();
  expect(screen.getByRole('menuitem', { name: 'Tasks' })).toBeTruthy();
  expect(screen.getByRole('menuitem', { name: 'Test plugin' })).toBeTruthy();
  expect(screen.queryByRole('menuitem', { name: 'Hidden plugin' })).toBeNull();
  fireEvent.click(screen.getByRole('menuitem', { name: 'Shell' }));
  expect(screen.queryByRole('menu')).toBeNull();
  const shell = screen.getByRole('button', { name: 'Workspace views: Shell' });
  expect(shell.querySelector('.lucide-terminal')).not.toBeNull();
  fireEvent.click(shell);
  fireEvent.mouseDown(shell);
  fireEvent.click(shell);
  expect(screen.queryByRole('menu')).toBeNull();
  fireEvent.click(shell);
  fireEvent.keyDown(document, { key: 'Escape' });
  expect(screen.queryByRole('menu')).toBeNull();
  fireEvent.click(shell);
  fireEvent.mouseDown(document.body);
  expect(screen.queryByRole('menu')).toBeNull();
});

it('omits unavailable views and retains desktop tabs after a viewport switch', () => {
  const view = render(<Header extras={false} />);
  fireEvent.click(screen.getByRole('button', { name: 'Workspace views: Chat' }));
  expect(screen.queryByRole('menuitem', { name: 'Browser' })).toBeNull();
  expect(screen.queryByRole('menuitem', { name: 'Tasks' })).toBeNull();
  view.rerender(<Header mobile={false} />);
  expect(screen.queryByRole('menu')).toBeNull();
  expect(screen.getByRole('tablist')).toBeTruthy();
  expect(screen.getByRole('tab', { name: 'Chat' }).getAttribute('aria-selected')).toBe('true');
});
