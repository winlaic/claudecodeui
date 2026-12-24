import { useState } from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import '@/modules/i18n';
import WorkspaceHeader from '@/modules/project-workspace/WorkspaceHeader';
import type { AppTab, Project } from '@/shared/types';
import { resetUserPreferences, writeUserPreference } from '@/shared/userSettings';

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
  resetUserPreferences();
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  Element.prototype.scrollIntoView = () => {};
});

afterEach(() => vi.unstubAllGlobals());

it('replaces the mobile tab row with one icon menu and updates it after selection', async () => {
  render(<Header />);
  expect(screen.queryByRole('tablist')).toBeNull();
  const trigger = screen.getByRole('button', { name: 'Workspace views: Chat' });
  expect(trigger.classList.contains('lg-button')).toBe(true);
  expect(trigger.closest('.workspace-view-menu')).not.toBeNull();
  expect(trigger.querySelector('.lucide-message-square')).not.toBeNull();
  fireEvent.click(trigger);
  const chat = screen.getByRole('menuitem', { name: 'Chat' });
  expect(chat.classList.contains('lg-menu-item')).toBe(true);
  expect(chat.querySelector('.lucide-message-square')).not.toBeNull();
  expect(chat.querySelector('[data-selected="true"]')).not.toBeNull();
  expect(chat.querySelector('.lucide-check')).toBeNull();
  expect(screen.getByRole('menuitem', { name: 'Browser' })).toBeTruthy();
  expect(screen.getByRole('menuitem', { name: 'Tasks' })).toBeTruthy();
  expect(screen.getByRole('menuitem', { name: 'Test plugin' })).toBeTruthy();
  expect(screen.queryByRole('menuitem', { name: 'Hidden plugin' })).toBeNull();
  expect(screen.queryByRole('menuitem', { name: 'Shell' })).toBeNull();
  fireEvent.click(screen.getByRole('menuitem', { name: 'Files' }));
  await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
  const files = screen.getByRole('button', { name: 'Workspace views: Files' });
  expect(files.querySelector('.lucide-folder')).not.toBeNull();
  fireEvent.click(files);
  fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });
  await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
  fireEvent.click(files);
  const selectedFile = screen.getByRole('menuitem', { name: 'Files' });
  expect(selectedFile.querySelector('.lucide-folder')).not.toBeNull();
  expect(selectedFile.querySelector('[data-selected="true"]')).not.toBeNull();
  fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });
  await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
  fireEvent.click(files);
  fireEvent.pointerDown(document.body); fireEvent.pointerUp(document.body); fireEvent.click(document.body);
  await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
});

it('omits unavailable views and retains desktop tabs after a viewport switch', () => {
  const view = render(<Header extras={false} />);
  fireEvent.click(screen.getByRole('button', { name: 'Workspace views: Chat' }));
  expect(screen.queryByRole('menuitem', { name: 'Browser' })).toBeNull();
  expect(screen.queryByRole('menuitem', { name: 'Tasks' })).toBeNull();
  view.rerender(<Header mobile={false} />);
  expect(screen.queryByRole('menu')).toBeNull();
  expect(screen.getByRole('radiogroup', { name: 'Workspace views' })).toBeTruthy();
  expect(screen.getByRole('radio', { name: 'Chat' }).getAttribute('aria-checked')).toBe('true');
  expect(screen.getByRole('radio', { name: 'Chat' }).querySelector('svg')).not.toBeNull();
});

it('visibility changes hide built-ins and plugins independently and return a hidden active view to Chat', () => {
  render(<Header mobile={false} />);
  expect(screen.queryByRole('radio', { name: 'Shell' })).toBeNull();
  fireEvent.click(screen.getByRole('radio', { name: 'Test plugin' }));
  expect(screen.getByRole('radio', { name: 'Test plugin' }).getAttribute('aria-checked')).toBe('true');
  act(() => writeUserPreference('uiPreferences', { hiddenWorkspaceViews: ['plugin:test', 'files', 'chat'] }));
  expect(screen.queryByRole('radio', { name: 'Test plugin' })).toBeNull();
  expect(screen.queryByRole('radio', { name: 'Files' })).toBeNull();
  expect(screen.getByRole('radio', { name: 'Shell' })).toBeTruthy();
  expect(screen.getByRole('radio', { name: 'Chat' }).getAttribute('aria-checked')).toBe('true');
});
