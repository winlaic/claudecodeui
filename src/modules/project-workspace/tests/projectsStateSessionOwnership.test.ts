import assert from 'node:assert/strict';

import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, test, vi } from 'vitest';

import { useProjectsState } from '@/modules/project-workspace/hooks/useProjectsState';
import type { Project, ServerEvent } from '@/shared/types';

const projectsResponse = vi.hoisted(() => vi.fn());
vi.mock('@/shared/api', () => ({
  api: {
    projects: projectsResponse,
    projectTaskmaster: async () => ({ ok: false }),
    sessionDetails: async () => ({ ok: false }),
  },
}));

const owners = [
  { projectId: 'cloudcli', path: '/code/claudecodeui', sessionId: 'cloudcli-session', nativeId: 'cloudcli-native' },
  { projectId: 'wavlm', path: '/code/wavlm', sessionId: 'wavlm-session', nativeId: 'wavlm-native' },
];
const buildProjects = (nativeIds = false): Project[] => owners.map(owner => ({
  projectId: owner.projectId, path: owner.path, fullPath: owner.path, displayName: owner.projectId,
  sessions: [{ id: nativeIds ? owner.nativeId : owner.sessionId, provider: 'codex', summary: owner.sessionId }],
  sessionMeta: { total: 1, hasMore: false },
}));

beforeEach(() => {
  localStorage.clear();
  projectsResponse.mockReset();
});

for (const nativeIds of [false, true]) {
  test(`alternating concurrent Codex updates preserve each project's owner (${nativeIds ? 'native aliases' : 'canonical IDs'})`, async () => {
    projectsResponse.mockResolvedValue({ json: async () => buildProjects(nativeIds) });
    let listener: ((event: ServerEvent) => void) | undefined;
    const subscribe = (next: (event: ServerEvent) => void) => { listener = next; return () => { listener = undefined; }; };
    const { result } = renderHook(() => useProjectsState({
      navigate: vi.fn(), subscribe, isMobile: false, isSessionProcessing: () => true,
    }));
    await waitFor(() => assert.equal(result.current.isLoadingProjects, false));

    for (let update = 0; update < 50; update += 1) {
      const owner = owners[update % 2];
      act(() => listener?.({
        kind: 'session_upserted', sessionId: owner.sessionId, providerSessionId: owner.nativeId, provider: 'codex',
        session: { id: owner.sessionId, summary: owner.sessionId, lastActivity: new Date(update * 1000).toISOString() },
        project: { projectId: owner.projectId, path: owner.path, fullPath: owner.path, displayName: owner.projectId },
      }));
      for (const [index, project] of result.current.projects.entries()) {
        assert.equal(project.projectId, owners[index].projectId);
        assert.deepEqual(project.sessions?.map(session => session.id), [
          nativeIds && update === 0 && index === 1 ? owners[index].nativeId : owners[index].sessionId,
        ], `update ${update}: ${project.projectId} must retain only its own conversation`);
      }
    }
  });
}
