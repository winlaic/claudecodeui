import assert from 'node:assert/strict';

import { act, renderHook, waitFor } from '@testing-library/react';
import type { TFunction } from 'i18next';
import { beforeEach, test, vi } from 'vitest';

import type { Project, RecentConversationListItem } from '@/shared/types';

/**
 * The paginated Conversations feed folds live session titles and activity in
 * from `projects`, retaining its loaded pages while updating row order.
 */

const recentConversationsResponse = vi.fn();

vi.mock('@/shared/api', () => ({
  api: {
    recentConversations: (options: unknown) => recentConversationsResponse(options),
    archivedProjects: () => Promise.resolve({ ok: true, json: async () => ({ data: { projects: [] } }) }),
    getArchivedSessions: () => Promise.resolve({ ok: true, json: async () => ({ data: { sessions: [] } }) }),
  },
}));

const { useSidebarController } = await import('@/modules/sidebar/hooks/useSidebarController');

const t = ((key: string) => key) as unknown as TFunction;

const conversation = (sessionId: string, sessionTitle: string): RecentConversationListItem => ({
  sessionId,
  provider: 'claude',
  projectId: 'project-1',
  projectDisplayName: 'repo',
  sessionTitle,
  lastActivity: '2026-09-22T09:30:00.000Z',
});

const pageResponse = (conversations: RecentConversationListItem[], total = conversations.length, hasMore = false) => ({
  ok: true, json: async () => ({ data: { conversations, total, hasMore } }),
});

const buildProject = (summaries: Record<string, string>): Project => ({
  projectId: 'project-1',
  path: '/repo',
  fullPath: '/repo',
  displayName: 'repo',
  isStarred: false,
  sessions: Object.entries(summaries).map(([id, summary]) => ({ id, summary, __provider: 'claude' as const })),
  sessionMeta: { hasMore: false, total: Object.keys(summaries).length },
});

const renderController = (initialProjects: Project[]) => renderHook(
  ({ projects }: { projects: Project[] }) => useSidebarController({
    projects,
    selectedProject: null,
    selectedSession: null,
    activeSessions: new Set<string>(),
    backgroundSessionIds: new Set<string>(),
    isLoading: false,
    isMobile: false,
    t,
    onRefresh: vi.fn(),
    onProjectSelect: vi.fn(),
    onProjectCreated: vi.fn(),
    onSessionSelect: vi.fn(),
    setCurrentProject: vi.fn(),
    setSidebarVisible: vi.fn(),
    sidebarVisible: true,
  }),
  { initialProps: { projects: initialProjects } },
);

const openConversationsTab = async (initialProjects: Project[]) => {
  const rendered = renderController(initialProjects);
  act(() => {
    rendered.result.current.setSearchMode('conversations');
  });
  await waitFor(() => {
    assert.equal(rendered.result.current.recentConversations.length, 2);
  });
  return rendered;
};

beforeEach(() => {
  localStorage.clear();
  recentConversationsResponse.mockReset();
  recentConversationsResponse.mockResolvedValue(pageResponse([conversation('session-1', 'Original title'), conversation('session-2', 'session-2')]));
});

test('a title renamed in `projects` lands on the matching conversation row', async () => {
  const { result, rerender } = await openConversationsTab([buildProject({ 'session-1': 'Original title', 'session-2': '' })]);

  rerender({ projects: [buildProject({ 'session-1': 'Renamed from header', 'session-2': '' })] });

  assert.deepEqual(
    result.current.recentConversations.map((row) => row.sessionTitle),
    ['Renamed from header', 'session-2'],
  );
  // No refetch was needed for the row to catch up.
  assert.equal(recentConversationsResponse.mock.calls.length, 1);
});

test('rows keep their identity, and an unnamed session keeps its id, when nothing was renamed', async () => {
  const { result, rerender } = await openConversationsTab([buildProject({ 'session-1': 'Original title', 'session-2': '' })]);
  const rowsBefore = result.current.recentConversations;

  rerender({ projects: [buildProject({ 'session-1': 'Original title', 'session-2': '' })] });

  assert.equal(result.current.recentConversations, rowsBefore);
});

test('a live activity update moves an existing conversation to the top without reloading the tab', async () => {
  const initial = buildProject({ 'session-1': 'Original title', 'session-2': 'Older conversation' });
  initial.sessions = initial.sessions!.map((session) => ({ ...session, lastActivity: '2026-09-22T09:30:00.000Z' }));
  const { result, rerender } = await openConversationsTab([initial]);
  assert.deepEqual(result.current.recentConversations.map(row => row.sessionId), ['session-1', 'session-2']);

  rerender({ projects: [{ ...initial, sessions: initial.sessions.map(session => session.id === 'session-2'
    ? { ...session, lastActivity: '2026-09-22T10:00:00.000Z' } : session) }] });

  console.log(JSON.stringify({ afterActivityUpdate: result.current.recentConversations.map(row => ({ id: row.sessionId, lastActivity: row.lastActivity })) }));
  assert.deepEqual(result.current.recentConversations.map(row => row.sessionId), ['session-2', 'session-1']);
  assert.equal(result.current.recentConversations[0].lastActivity, '2026-09-22T10:00:00.000Z');
  assert.equal(recentConversationsResponse.mock.calls.length, 1);
});

test('older, missing and invalid project activity never roll back the feed or recreate unchanged rows', async () => {
  const { result, rerender } = await openConversationsTab([buildProject({ 'session-1': 'Original title', 'session-2': '' })]);
  const before = result.current.recentConversations;
  for (const lastActivity of ['2026-09-21T09:00:00.000Z', undefined, 'invalid timestamp']) {
    const project = buildProject({ 'session-1': 'Original title', 'session-2': '' });
    project.sessions = project.sessions!.map(session => ({ ...session, lastActivity }));
    rerender({ projects: [project] });
    assert.equal(result.current.recentConversations, before);
  }
});

test('updated activity uses the API session-id tie break when two conversations share a timestamp', async () => {
  recentConversationsResponse.mockResolvedValue(pageResponse([
    { ...conversation('session-2', 'Second'), lastActivity: '2026-09-22T10:00:00.000Z' }, conversation('session-1', 'Original title'),
  ]));
  const { result, rerender } = await openConversationsTab([buildProject({ 'session-1': 'Original title', 'session-2': 'Second' })]);
  const project = buildProject({ 'session-1': 'Original title', 'session-2': 'Second' });
  project.sessions = project.sessions!.map(session => ({ ...session, lastActivity: '2026-09-22T10:00:00.000Z' }));
  rerender({ projects: [project] });
  assert.deepEqual(result.current.recentConversations.map(row => row.sessionId), ['session-2', 'session-1']);
});

test('reordering activity preserves the loaded page size, pagination offset and older appended rows', async () => {
  recentConversationsResponse.mockResolvedValueOnce(pageResponse([
    conversation('session-1', 'Original title'), conversation('session-2', 'Second'),
  ], 4, true)).mockResolvedValueOnce(pageResponse([
    { ...conversation('session-3', 'Third'), lastActivity: '2026-09-21T10:00:00.000Z' },
    { ...conversation('session-4', 'Fourth'), lastActivity: '2026-09-20T10:00:00.000Z' },
  ], 4));
  const { result, rerender } = await openConversationsTab([buildProject({ 'session-1': 'Original title', 'session-2': 'Second' })]);
  const project = buildProject({ 'session-1': 'Original title', 'session-2': 'Second' });
  project.sessions = project.sessions!.map(session => session.id === 'session-2' ? { ...session, lastActivity: '2026-09-22T10:00:00.000Z' } : session);
  rerender({ projects: [project] });
  await act(async () => { result.current.loadMoreRecentConversations(); });
  assert.deepEqual(recentConversationsResponse.mock.calls[1], [{ limit: 40, offset: 2 }]);
  assert.deepEqual(result.current.recentConversations.map(row => row.sessionId), ['session-2', 'session-1', 'session-3', 'session-4']);
  assert.equal(result.current.recentConversationsTotal, 4);
  assert.equal(result.current.recentConversationsHasMore, false);
});

test('a late recent-page response still incorporates activity confirmed while it was loading', async () => {
  const initial = buildProject({ 'session-1': 'Original title', 'session-2': '' });
  const { result, rerender } = await openConversationsTab([initial]);
  let finish!: (response: ReturnType<typeof pageResponse>) => void;
  recentConversationsResponse.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
  act(() => result.current.reloadRecentConversations());
  rerender({ projects: [{ ...initial, sessions: initial.sessions!.map(session => session.id === 'session-2'
    ? { ...session, lastActivity: '2026-09-22T10:00:00.000Z' } : session) }] });
  await act(async () => { finish(pageResponse([conversation('session-1', 'Original title'), conversation('session-2', 'session-2')])); });
  assert.deepEqual(result.current.recentConversations.map(row => row.sessionId), ['session-2', 'session-1']);
  assert.equal(result.current.recentConversations[0].lastActivity, '2026-09-22T10:00:00.000Z');
});
