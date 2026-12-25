import { useState } from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import '@/modules/i18n';
import WorkspaceHeader from '@/modules/project-workspace/WorkspaceHeader';
import type { AppTab, Project } from '@/shared/types';
import { resetUserPreferences, writeUserPreference } from '@/shared/userSettings';

vi.mock('@/modules/plugins', () => ({
  usePlugins: () => ({ plugins: [{ name: 'test', displayName: 'Test plugin', enabled: true, icon: 'icon.svg' }, { name: 'hidden', displayName: 'Hidden plugin', enabled: false }] }),
  PluginIcon: () => <svg data-plugin-icon />,
}));
const PROJECT: Project = { projectId: 'test', path: '/repo', fullPath: '/repo', displayName: 'A long project name', sessions: [] };
function Header({ mobile = true, extras = true }: { mobile?: boolean; extras?: boolean }) {
  // Keep the real selected view across open/close and responsive rerenders.
  const [tab, setTab] = useState<AppTab>('chat');
  return <WorkspaceHeader activeTab={tab} setActiveTab={setTab} selectedProject={PROJECT} selectedSession={null}
    shouldShowTasksTab={extras} shouldShowBrowserTab={extras} isMobile={mobile} onMenuClick={() => {}} onRenameSession={async () => true} />;
}
beforeEach(() => {
  resetUserPreferences();
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    return this.matches('.workspace-view-disclosure') ? new DOMRect(1160, 0, 40, 40) : new DOMRect(0, 0, 40, 40);
  });
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(1200);
  Element.prototype.scrollIntoView = () => {};
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

for (const mobile of [true, false]) it(`expands a native segmented picker, selects a plugin and folds back to its icon (${mobile ? 'phone' : 'desktop'})`, async () => {
  vi.stubGlobal('innerWidth', mobile ? 390 : 1200);
  render(<Header mobile={mobile} />);
  expect(screen.queryByRole('radiogroup')).toBeNull();
  const trigger = screen.getByRole('button', { name: 'Workspace views: Chat' });
  expect(trigger.querySelector('.lucide-message-square')).not.toBeNull();
  fireEvent.click(trigger);
  expect(screen.getByRole('radiogroup').classList.contains('lg-segmented')).toBe(true);
  expect(screen.getByRole('radio', { name: 'Chat' }).getAttribute('aria-checked')).toBe('true');
  expect(screen.getByRole('radio', { name: 'Browser' })).toBeTruthy();
  expect(screen.getByRole('radio', { name: 'Tasks' })).toBeTruthy();
  expect(screen.queryByRole('radio', { name: 'Hidden plugin' })).toBeNull();
  expect(screen.queryByRole('radio', { name: 'Shell' })).toBeNull();
  fireEvent.click(screen.getByRole('radio', { name: 'Test plugin' }));
  await waitFor(() => expect(screen.queryByRole('radiogroup')).toBeNull());
  const plugin = screen.getByRole('button', { name: 'Workspace views: Test plugin' });
  expect(plugin.querySelector('[data-plugin-icon]')).not.toBeNull();
  expect(document.activeElement).toBe(plugin);
  fireEvent.click(plugin);
  fireEvent.click(screen.getByRole('radio', { name: 'Test plugin' }));
  await waitFor(() => expect(screen.queryByRole('radiogroup')).toBeNull());
});

it('Escape, tabbing away and outside presses dismiss without activating the underlying page', async () => {
  vi.stubGlobal('innerWidth', 390);
  const clicked = vi.fn();
  render(<><Header extras={false} /><button onClick={clicked}>Outside</button></>);
  const trigger = screen.getByRole('button', { name: 'Workspace views: Chat' });
  fireEvent.click(trigger);
  expect(screen.queryByRole('radio', { name: 'Browser' })).toBeNull();
  fireEvent.keyDown(screen.getByRole('radiogroup'), { key: 'Escape' });
  expect(screen.queryByRole('radiogroup')).toBeNull();
  fireEvent.click(trigger);
  fireEvent.pointerDown(screen.getByText('Outside')); fireEvent.pointerUp(screen.getByText('Outside')); fireEvent.click(screen.getByText('Outside'));
  expect(clicked).not.toHaveBeenCalled();
  expect(screen.queryByRole('radiogroup')).toBeNull();
  fireEvent.click(trigger);
  await waitFor(() => expect(screen.getByRole('radio', { name: 'Chat' })).toBe(document.activeElement));
  act(() => screen.getByText('Outside').focus());
  expect(screen.queryByRole('radiogroup')).toBeNull();
});

it('visibility changes retain settings semantics and return a hidden plugin to Chat', async () => {
  vi.stubGlobal('innerWidth', 1200);
  render(<Header mobile={false} />);
  fireEvent.click(screen.getByRole('button', { name: 'Workspace views: Chat' }));
  fireEvent.click(screen.getByRole('radio', { name: 'Test plugin' }));
  await waitFor(() => expect(screen.queryByRole('radiogroup')).toBeNull());
  act(() => writeUserPreference('uiPreferences', { hiddenWorkspaceViews: ['plugin:test', 'files', 'chat'] }));
  const trigger = screen.getByRole('button', { name: 'Workspace views: Chat' });
  fireEvent.click(trigger);
  expect(screen.queryByRole('radio', { name: 'Test plugin' })).toBeNull();
  expect(screen.queryByRole('radio', { name: 'Files' })).toBeNull();
  expect(screen.getByRole('radio', { name: 'Shell' })).toBeTruthy();
  expect(screen.getByRole('radio', { name: 'Chat' }).getAttribute('aria-checked')).toBe('true');
});
