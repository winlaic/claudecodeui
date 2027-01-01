import assert from 'node:assert/strict';

import type { ComponentProps } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import type { TFunction } from 'i18next';
import { test, vi } from 'vitest';

import SidebarContent from '@/modules/sidebar/SidebarContent';

vi.mock('@/modules/sidebar/SidebarHeader', () => ({ default: () => null }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

type SidebarProps = ComponentProps<typeof SidebarContent>;

const t = ((key: string, options?: string | { project: string }) => {
  if (key === 'archived.collapseProject' && typeof options === 'object') return `Collapse ${options.project}`;
  if (key === 'archived.expandProject' && typeof options === 'object') return `Expand ${options.project}`;
  return typeof options === 'string' ? options : key;
}) as unknown as TFunction;

const noop = () => {};

function archiveProps() {
  return {
    isPWA: false,
    isMobile: false,
    isLoading: false,
    projects: [],
    runningSessionsCount: 0,
    archivedProjects: [
      {
        projectId: 'saved',
        displayName: 'Saved workspace',
        fullPath: '/tmp/saved',
        isArchived: true,
        sessions: [{ id: 'saved-session', summary: 'Workspace session' }],
      },
      {
        projectId: 'empty',
        displayName: 'Empty workspace',
        fullPath: '/tmp/empty',
        isArchived: true,
      },
    ],
    archivedSessions: [{
      sessionId: 'archived-session',
      provider: 'codex',
      projectId: null,
      projectPath: '/tmp/project with spaces',
      projectDisplayName: 'Open workspace',
      sessionTitle: 'Individually archived session',
      createdAt: null,
      updatedAt: null,
      lastActivity: null,
      isProjectArchived: false,
    }],
    archivedSessionsCount: 3,
    isArchivedSessionsLoading: false,
    recentConversations: [],
    recentConversationsTotal: 0,
    recentConversationsHasMore: false,
    isRecentConversationsLoading: false,
    isLoadingMoreRecentConversations: false,
    recentConversationsError: false,
    searchFilter: '',
    onSearchFilterChange: noop,
    onClearSearchFilter: noop,
    searchMode: 'archived',
    onSearchModeChange: noop,
    conversationResults: null,
    isSearching: false,
    searchProgress: null,
    onRestoreArchivedProject: vi.fn(),
    onLoadMoreRecentConversations: noop,
    onRetryRecentConversations: noop,
    onArchivedSessionClick: noop,
    onRestoreArchivedSession: vi.fn(),
    onDeleteArchivedSession: noop,
    onConversationResultClick: noop,
    onRefresh: noop,
    isRefreshing: false,
    onCreateProject: noop,
    onCollapseSidebar: noop,
    onShowSettings: noop,
    projectListProps: { activeRename: null, currentTime: new Date(), filteredProjects: [] } as unknown as SidebarProps['projectListProps'],
    t,
  } satisfies SidebarProps;
}

test('an unavailable list has a scoped retry instead of an empty message and keeps stale rows', () => {
  const props = archiveProps();
  const retryArchive = vi.fn();
  const retryProjects = vi.fn();
  const failure = new Error('HTTP 502');
  const { rerender } = render(<SidebarContent {...props} archiveError={failure} onRetryArchive={retryArchive}
    archivedProjects={[]} archivedSessions={[]} archivedSessionsCount={0} />);
  assert.ok(screen.getByText('archived.loadFailed'));
  assert.equal(screen.queryByText('No archived items'), null);
  fireEvent.click(screen.getByRole('button', { name: 'buttons.retry' }));
  assert.equal(retryArchive.mock.calls.length, 1);

  rerender(<SidebarContent {...props} archiveError={failure} isArchivedSessionsLoading />);
  assert.ok(screen.getByText('messages.showingPrevious'));
  assert.ok(screen.getByText('Workspace session'));
  rerender(<SidebarContent {...props} searchMode="projects" projectsError={failure} onRefresh={retryProjects} />);
  assert.ok(screen.getByText('projects.loadFailed'));
  assert.equal(screen.queryByText('projects.noProjects'), null);
  fireEvent.click(screen.getByRole('button', { name: 'buttons.retry' }));
  assert.equal(retryProjects.mock.calls.length, 1);
});

test('archive disclosures hide only their own sessions and keep workspace restore accessible', () => {
  const props = archiveProps();
  const { onRestoreArchivedProject, onRestoreArchivedSession } = props;
  const { rerender } = render(<SidebarContent {...props} />);

  const savedToggle = screen.getByRole('button', { name: 'Collapse Saved workspace', expanded: true });
  const openToggle = screen.getByRole('button', { name: 'Collapse Open workspace', expanded: true });
  const savedSessions = document.getElementById(savedToggle.getAttribute('aria-controls') ?? '');
  const openSessions = document.getElementById(openToggle.getAttribute('aria-controls') ?? '');
  assert.ok(savedSessions?.contains(screen.getByRole('button', { name: /^Claude Workspace session/ })));
  assert.ok(openSessions?.contains(screen.getByRole('button', { name: /^Codex Individually archived session/ })));
  assert.notEqual(savedSessions, openSessions);
  assert.equal(screen.queryByRole('button', { name: /^(Collapse|Expand) Empty workspace$/ }), null);

  fireEvent.click(savedToggle);
  assert.equal(screen.getByRole('button', { name: 'Expand Saved workspace', expanded: false }), savedToggle);
  assert.equal(screen.queryByRole('button', { name: /^Claude Workspace session/ }), null);
  assert.ok(screen.getByText('/tmp/saved'));
  fireEvent.click(screen.getByRole('button', { name: 'Restore workspace: Saved workspace' }));
  assert.deepEqual(onRestoreArchivedProject.mock.calls, [['saved']]);
  assert.ok(screen.getByRole('button', { name: /^Codex Individually archived session/ }));

  fireEvent.click(openToggle);
  assert.equal(screen.queryByRole('button', { name: /^Codex Individually archived session/ }), null);
  assert.equal(screen.queryByRole('button', { name: 'Restore session: Individually archived session' }), null);
  rerender(<SidebarContent {...props} archivedProjects={[]} searchFilter="open" />);
  rerender(<SidebarContent {...props} />);
  assert.ok(screen.getByRole('button', { name: 'Expand Saved workspace', expanded: false }));
  fireEvent.click(screen.getByRole('button', { name: 'Expand Open workspace', expanded: false }));
  fireEvent.click(screen.getByRole('button', { name: 'Restore session: Individually archived session' }));
  assert.deepEqual(onRestoreArchivedSession.mock.calls, [['archived-session']]);
  fireEvent.click(screen.getByRole('button', { name: 'Expand Saved workspace', expanded: false }));
  assert.ok(screen.getByRole('button', { name: /^Claude Workspace session/ }));
});
