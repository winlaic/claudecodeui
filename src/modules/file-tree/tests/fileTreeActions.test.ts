import { act, renderHook } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';

import { api } from '@/shared/api';
import { useFileTreeOperations } from '@/modules/file-tree/hooks/useFileTreeOperations';
import { useFileTreeUpload } from '@/modules/file-tree/hooks/useFileTreeUpload';

const project = { projectId: 'p1', displayName: 'repo', fullPath: '/repo', path: '/repo' };
const file = { type: 'file', path: '/repo/a.txt', name: 'a.txt' } as const;

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

test('a failed rename keeps the typed name, with no raw parser toast or automatic replay', async () => {
  const rename = vi.spyOn(api, 'renameFile').mockResolvedValueOnce(new Response('<html>Bad gateway</html>', { status: 502 }))
    .mockResolvedValueOnce(Response.json({ success: true }));
  const onRefresh = vi.fn();
  const showToast = vi.fn();
  const { result } = renderHook(() => useFileTreeOperations({ selectedProject: project, onRefresh, showToast }));
  act(() => {
    result.current.handleStartRename(file);
    result.current.setRenameValue('renamed.txt');
  });
  await act(async () => { await result.current.handleConfirmRename(); });
  expect(showToast).not.toHaveBeenCalled();
  expect(result.current.renameValue).toBe('renamed.txt');
  expect(result.current.failure?.operation).toBe('rename');
  expect(rename).toHaveBeenCalledTimes(1);
  await act(async () => { await result.current.handleConfirmRename(); });
  expect(onRefresh).toHaveBeenCalledTimes(1);
  expect(result.current.failure).toBeNull();
});

test('an HTML upload response cannot be counted as a successful upload', async () => {
  vi.stubGlobal('XMLHttpRequest', class {
    status = 200;
    responseText = '<html>Service unavailable</html>';
    upload = {};
    onload?: () => void;
    open() {}
    getResponseHeader() { return null; }
    send() { this.onload?.(); }
  });
  const onRefresh = vi.fn();
  const { result } = renderHook(() => useFileTreeUpload({ selectedProject: project, onRefresh, showToast: vi.fn() }));
  await act(async () => { await result.current.handleFileSelect([new File(['text'], 'a.txt')]); });
  expect(onRefresh).not.toHaveBeenCalled();
  expect(result.current.uploadProgress?.status).toBe('error');
  expect(result.current.uploadProgress?.error).toBe('INVALID_RESPONSE');
});
