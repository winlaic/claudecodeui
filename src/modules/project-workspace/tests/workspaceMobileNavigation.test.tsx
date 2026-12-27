import { useState } from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import '@/modules/i18n';
import WorkspaceHeader from '@/modules/project-workspace/WorkspaceHeader';
import type { AppTab, Project } from '@/shared/types';
import { resetUserPreferences, writeUserPreference } from '@/shared/userSettings';

vi.mock('@/modules/session-notifications', () => ({ NotificationTray: ({ children }: { children: (action: undefined) => React.ReactNode }) => children(undefined) }));

vi.mock('@/modules/plugins', () => ({
  usePlugins: () => ({ plugins: [{ name: 'test', displayName: 'Test plugin', enabled: true, icon: 'icon.svg' }, { name: 'hidden', displayName: 'Hidden plugin', enabled: false }] }),
  PluginIcon: () => <svg data-plugin-icon />,
}));
const PROJECT: Project = { projectId: 'test', path: '/repo', fullPath: '/repo', displayName: 'A long project name', sessions: [] };
let available = 250;
let resizeCallbacks: ResizeObserverCallback[] = [];
function Header({ extras = true }: { extras?: boolean }) {
  // Keep the real selected view across open/close and responsive rerenders.
  const [tab, setTab] = useState<AppTab>('chat');
  return <WorkspaceHeader activeTab={tab} setActiveTab={setTab} selectedProject={PROJECT} selectedSession={null}
    shouldShowTasksTab={extras} shouldShowBrowserTab={extras} onMenuClick={() => {}} onRenameSession={async () => true} />;
}
function setInput(coarsePointer: boolean, hover: boolean) {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query === '(pointer: coarse)' ? coarsePointer : query === '(hover: hover)' ? hover : false,
    addEventListener: () => {}, removeEventListener: () => {},
  }));
}
beforeEach(() => {
  available = 250;
  resizeCallbacks = [];
  resetUserPreferences();
  vi.stubGlobal('ResizeObserver', class { constructor(callback: ResizeObserverCallback) { resizeCallbacks.push(callback); } observe() {} disconnect() {} });
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    return this.matches('.workspace-view-disclosure') ? new DOMRect(1160, 0, 40, 40) : new DOMRect(0, 0, 40, 40);
  });
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(function (this: HTMLElement) {
    return available + (this.hasAttribute('data-workspace-top-controls') ? 64 : 16);
  });
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(40);
  const createRange = document.createRange.bind(document);
  vi.spyOn(document, 'createRange').mockImplementation(() => Object.assign(createRange(), { getBoundingClientRect: () => new DOMRect(0, 0, 30, 14) }));
  Element.prototype.scrollIntoView = () => {};
});

it('uses measured text and icon thresholds for compact devices without hiding the active view', async () => {
  setInput(true, false);
  available = 526; // Six 85px text segments plus 16px clearance.
  const { container } = render(<Header />);
  const root = container.querySelector('.workspace-view-disclosure')!;
  expect(root.getAttribute('data-layout')).toBe('collapsed');
  fireEvent.click(screen.getByRole('button', { name: 'Workspace views: Chat' }));
  expect(screen.getByRole('radiogroup').hasAttribute('data-compact')).toBe(false);
  for (const [width, layout] of [[510, 'icons'], [264, 'icons'], [263, 'collapsed'], [264, 'icons'], [526, 'full']] as const) {
    act(() => { available = width; resizeCallbacks.forEach(callback => callback([], {} as ResizeObserver)); });
    expect(root.getAttribute('data-layout')).toBe('collapsed');
    expect(screen.getByRole('button', { name: /Workspace views:/ })).toBeTruthy();
    const button = screen.getByRole('button', { name: /Workspace views:/ });
    fireEvent.click(button);
    if (layout === 'collapsed') expect(screen.getByRole('menu')).toBeTruthy();
    else expect(screen.getByRole('radiogroup').hasAttribute('data-compact')).toBe(layout === 'icons');
    fireEvent.keyDown(screen.queryByRole('menu') ?? screen.getByRole('radiogroup'), { key: 'Escape' });
    if (layout === 'collapsed') await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
    else await waitFor(() => expect(screen.queryByRole('radiogroup')).toBeNull());
  }
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

for (const compactDevice of [true, false]) it(`shows the input-capability workspace picker and retains plugin selection (${compactDevice ? 'touch-first' : 'hover-capable'})`, async () => {
  vi.stubGlobal('innerWidth', 1200);
  available = compactDevice ? 264 : 526;
  setInput(compactDevice, !compactDevice);
  render(<Header />);
  if (!compactDevice) {
    expect(screen.getByRole('radiogroup').getAttribute('data-compact')).toBeNull();
    fireEvent.click(screen.getByRole('radio', { name: 'Test plugin' }));
    expect(screen.getByRole('radio', { name: 'Test plugin' }).getAttribute('aria-checked')).toBe('true');
    return;
  }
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

it('keeps desktop navigation visible but switches to icons when its measured space is narrow', () => {
  setInput(false, true);
  available = 250;
  const { container } = render(<Header />);
  expect(container.querySelector('header')?.classList.contains('workspace-header-mobile')).toBe(false);
  const control = screen.getByRole('radiogroup');
  expect(control.hasAttribute('data-compact')).toBe(true);
  expect(screen.queryByRole('button', { name: /Workspace views:/ })).toBeNull();
});

it('Escape, tabbing away and outside presses dismiss without activating the underlying page', async () => {
  available = 200;
  setInput(true, false);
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
  setInput(false, true);
  render(<Header />);
  fireEvent.click(screen.getByRole('radio', { name: 'Test plugin' }));
  expect(screen.getByRole('radio', { name: 'Test plugin' }).getAttribute('aria-checked')).toBe('true');
  act(() => writeUserPreference('uiPreferences', { hiddenWorkspaceViews: ['plugin:test', 'files', 'chat'] }));
  expect(screen.queryByRole('radio', { name: 'Test plugin' })).toBeNull();
  expect(screen.queryByRole('radio', { name: 'Files' })).toBeNull();
  expect(screen.getByRole('radio', { name: 'Shell' })).toBeTruthy();
  expect(screen.getByRole('radio', { name: 'Chat' }).getAttribute('aria-checked')).toBe('true');
});
