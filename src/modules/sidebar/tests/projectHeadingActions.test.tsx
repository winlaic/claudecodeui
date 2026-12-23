import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import type { ComponentProps } from 'react';

import { i18n } from '@/modules/i18n';
import SidebarProjectItem from '@/modules/sidebar/SidebarProjectItem';

vi.mock('@/modules/sidebar/SidebarProjectSessions', () => ({ default: ({ isExpanded }: { isExpanded: boolean }) => isExpanded ? <a href="/session/retained">Retained session</a> : null }));

const project = { projectId: 'project', displayName: 'My project', fullPath: '/workspace/project' };
const noop = () => {};
const props = (): ComponentProps<typeof SidebarProjectItem> => ({
  project, selectedProject: null, selectedSession: null, isExpanded: false, isDeleting: false, isStarred: false,
  isEditing: false, renameDraft: '', sessions: [], initialSessionsLoaded: true, isLoadingMoreSessions: false,
  currentTime: new Date(), sessionRenameId: null, sessionRenameDraft: '', tasksEnabled: false, mcpServerStatus: null,
  onRenameDraftChange: vi.fn(), onToggleProject: vi.fn(), onProjectSelect: vi.fn(), onToggleStarProject: vi.fn(),
  onStartEditingProject: vi.fn(), onCancelEditingProject: vi.fn(), onSaveProjectName: vi.fn(), onDeleteProject: vi.fn(),
  onSessionSelect: noop, onArchiveSession: noop, onDeleteSession: noop, onLoadMoreSessions: noop,
  activeSessions: new Set(), backgroundSessionIds: new Set(), attentionSessionIds: new Set(), onNewSession: vi.fn(),
  onStartEditingSession: noop, onCancelEditingSession: noop, onSaveEditingSession: noop, selectedSessionIds: null,
  onSetSessionSelection: noop, onToggleSessionSelected: noop, onCancelSessionSelection: noop, onDeleteSelectedSessions: noop,
  t: i18n.getFixedT('en', 'sidebar'),
});

it('only toggles from the heading and keeps menu and creation independent', () => {
  const callbacks = props();
  const { container } = render(<SidebarProjectItem {...callbacks} />);
  expect(within(container).getAllByRole('button')).toHaveLength(3);
  expect(screen.queryByText('0')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'New Session' }));
  expect(callbacks.onNewSession).toHaveBeenCalledWith(project);
  expect(callbacks.onToggleProject).not.toHaveBeenCalled();
  vi.mocked(callbacks.onProjectSelect).mockClear();
  const heading = screen.getByRole('button', { name: 'My project' });
  expect(heading.getAttribute('aria-expanded')).toBe('false');
  fireEvent.click(heading);
  expect(callbacks.onToggleProject).toHaveBeenCalledWith('project');
  expect(callbacks.onProjectSelect).not.toHaveBeenCalled();
  expect(callbacks.onNewSession).toHaveBeenCalledTimes(1);
});

it('moves favorite, rename and remove into a menu that does not toggle the project', () => {
  const callbacks = props();
  render(<SidebarProjectItem {...callbacks} />);
  const open = () => fireEvent.click(screen.getByRole('button', { name: 'Project options' }));
  open();
  expect(screen.getAllByRole('menuitem')).toHaveLength(3);
  fireEvent.click(screen.getByRole('menuitem', { name: 'Add to favorites' }));
  expect(callbacks.onToggleStarProject).toHaveBeenCalledWith('project');
  open();
  fireEvent.click(screen.getByRole('menuitem', { name: 'Rename' }));
  expect(callbacks.onStartEditingProject).toHaveBeenCalledWith(project);
  open();
  fireEvent.click(screen.getByRole('menuitem', { name: 'Remove Project' }));
  expect(callbacks.onDeleteProject).toHaveBeenCalledWith(project);
  expect(callbacks.onToggleProject).not.toHaveBeenCalled();
});

it('preserves inline rename save and cancel after the menu hands over focus', () => {
  const callbacks = props();
  render(<SidebarProjectItem {...callbacks} isEditing renameDraft="New name" />);
  const input = screen.getByRole('textbox', { name: 'Project name' });
  expect(document.activeElement).toBe(input);
  fireEvent.submit(input.closest('form')!);
  expect(callbacks.onSaveProjectName).toHaveBeenCalledWith('project', 'New name');
  fireEvent.keyDown(input, { key: 'Escape' });
  expect(callbacks.onCancelEditingProject).toHaveBeenCalledOnce();
});

it('reuses visited rows after collapse while hiding them from interaction', () => {
  vi.useFakeTimers();
  try {
    const callbacks = props();
    const view = render(<SidebarProjectItem {...callbacks} isExpanded />);
    const session = view.container.querySelector('a');
    const arrow = view.container.querySelector('.sidebar-project-chevron');
    expect(arrow?.classList.contains('rotate-90')).toBe(true);
    view.rerender(<SidebarProjectItem {...callbacks} isExpanded={false} />);
    expect(view.container.querySelector('.sidebar-project-sessions')?.hasAttribute('inert')).toBe(true);
    expect(view.container.querySelector('a')).not.toBeNull();
    act(() => vi.advanceTimersByTime(100));
    view.rerender(<SidebarProjectItem {...callbacks} isExpanded />);
    act(() => vi.advanceTimersByTime(350));
    expect(view.container.querySelector('a')).not.toBeNull();
    expect(view.container.querySelector('.sidebar-project-sessions')?.hasAttribute('inert')).toBe(false);
    view.rerender(<SidebarProjectItem {...callbacks} isExpanded={false} />);
    act(() => vi.advanceTimersByTime(350));
    expect(view.container.querySelector('a')).toBe(session);
    expect(arrow?.classList.contains('rotate-90')).toBe(false);
  } finally { vi.useRealTimers(); }
});
