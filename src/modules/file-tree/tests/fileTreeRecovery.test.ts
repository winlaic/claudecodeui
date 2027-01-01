import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';

import { api } from '@/shared/api';
import { useFileTreeData } from '@/modules/file-tree/hooks/useFileTreeData';

afterEach(() => { vi.restoreAllMocks(); });

test('refresh retains only the current project snapshot and clears the notice after recovery', async () => {
  const project = { projectId: 'p1', displayName: 'repo', fullPath: '/repo', path: '/repo' };
  const files = [{ name: 'notes.txt', type: 'file', path: '/repo/notes.txt' }];
  vi.spyOn(api, 'getFiles')
    .mockResolvedValueOnce(Response.json(files))
    .mockResolvedValueOnce(new Response('<html>Bad Gateway</html>', { status: 502 }))
    .mockResolvedValueOnce(Response.json({ error: 'Access denied' }, { status: 403 }))
    .mockResolvedValueOnce(Response.json([]));
  const { result, rerender } = renderHook(p => useFileTreeData(p), { initialProps: project });
  await waitFor(() => expect(result.current.files).toEqual(files));
  act(() => result.current.refreshFiles());
  await waitFor(() => expect(result.current.error).toBeTruthy());
  expect(result.current.files).toEqual(files);
  rerender({ ...project, projectId: 'p2' });
  expect(result.current.files).toEqual([]);
  await waitFor(() => expect(result.current.error).toBeTruthy());
  act(() => result.current.refreshFiles());
  await waitFor(() => expect(result.current.error).toBeNull());
  expect(result.current.files).toEqual([]);
});
