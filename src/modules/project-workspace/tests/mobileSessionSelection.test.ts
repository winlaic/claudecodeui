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

for (const isMobile of [true, false]) test(`session selection closes only the mobile drawer (mobile=${isMobile})`, async () => {
  const project: Project = { projectId: 'p', displayName: 'Project', fullPath: '/p', sessions: [{ id: 'a' }, { id: 'b' }], sessionMeta: { total: 2, hasMore: false } };
  requests.projects.mockResolvedValue({ ok: true, json: async () => [project] });
  const { useProjectsState } = await import('@/modules/project-workspace/hooks/useProjectsState');
  const navigate = vi.fn();
  const { result } = renderHook(() => useProjectsState({ navigate, subscribe: () => () => {}, isMobile, isSessionProcessing: () => false }));
  await waitFor(() => expect(result.current.projects).toHaveLength(1));
  act(() => result.current.handleProjectSelect(project));
  for (const projectId of ['p', 'other', undefined]) {
    act(() => result.current.setSidebarOpen(true));
    act(() => result.current.sidebarSharedProps.onSessionSelect({ id: 'b', __projectId: projectId }));
    expect(result.current.selectedSession?.id).toBe('b');
    expect(navigate).toHaveBeenLastCalledWith('/session/b');
    expect(result.current.sidebarOpen).toBe(!isMobile);
  }
});
