import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';

import type { Project } from '@/shared/types';
import { resetUserPreferences } from '@/shared/userSettings';

const requests = vi.hoisted(() => ({ projects: vi.fn() }));
vi.mock('@/shared/api', () => ({ api: {
  projects: requests.projects,
  projectTaskmaster: async () => ({ ok: false }),
  sessionDetails: async () => ({ ok: false }),
  projectSessions: async () => ({ ok: false }),
} }));

afterEach(() => { localStorage.clear(); resetUserPreferences(); });
test('confirmed creation is selected and visible immediately, then survives authoritative refresh without closing the mobile sidebar', async () => {
  const old: Project = { projectId: 'old', displayName: 'Old', fullPath: '/old', sessions: [{ id: 'loaded' }], sessionMeta: { total: 1, hasMore: false } };
  const created: Project = { projectId: 'new', displayName: 'New', fullPath: '/new', sessions: [], sessionMeta: { total: 0, hasMore: false } };
  requests.projects.mockResolvedValueOnce({ ok: true, json: async () => [old] });
  let finish!: (response: { ok: boolean; json(): Promise<Project[]> }) => void;
  requests.projects.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const { useProjectsState } = await import('@/modules/project-workspace/hooks/useProjectsState');
  const navigate = vi.fn();
  const view = renderHook(() => useProjectsState({ navigate, subscribe: () => () => {}, isMobile: true, isSessionProcessing: () => false }));
  await waitFor(() => expect(view.result.current.projects).toHaveLength(1));
  act(() => view.result.current.setSidebarOpen(true));
  act(() => view.result.current.sidebarSharedProps.onProjectCreated(created));
  expect(view.result.current.projects.map(project => project.projectId)).toEqual(['new', 'old']);
  expect(view.result.current.selectedProject?.projectId).toBe('new');
  expect(view.result.current.selectedSession).toBeNull();
  expect(view.result.current.sidebarOpen).toBe(true);
  expect(navigate).toHaveBeenLastCalledWith('/');
  await act(async () => finish({ ok: true, json: async () => [created, old] }));
  expect(view.result.current.projects.find(project => project.projectId === 'old')?.sessions?.[0].id).toBe('loaded');
  expect(view.result.current.selectedProject?.projectId).toBe('new');
});
