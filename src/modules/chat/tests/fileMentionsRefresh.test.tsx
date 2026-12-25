import assert from 'node:assert/strict';

import { act, renderHook, waitFor } from '@testing-library/react';
import type { KeyboardEvent, RefObject } from 'react';
import { test, vi } from 'vitest';

import type { ComposerEditorHandle, Project } from '@/shared/types';

const browseFilesystem = vi.hoisted(() => vi.fn());
vi.mock('@/shared/api', () => ({ api: { browseFilesystem: (...args: unknown[]) => browseFilesystem(...args) } }));

const { useFileMentions } = await import('@/modules/chat/hooks/useFileMentions');

const ROOT = '/home/user/project';
const project: Project = { projectId: 'p1', displayName: 'project', fullPath: ROOT };
const entry = (name: string, type: 'file' | 'directory', parent: string) => ({ name, type, path: `${parent}/${name}` });
const treeResponse = (path: string, suggestions: Array<{ name: string; path: string; type: 'file' | 'directory' }>) => ({
  ok: true,
  json: async () => ({ path, suggestions }),
});
const keyEvent = (key: string) => ({ key, preventDefault: vi.fn() }) as unknown as KeyboardEvent<HTMLTextAreaElement>;

const renderMentions = (initialInput = '') => {
  const editorRef: RefObject<ComposerEditorHandle | null> = { current: null };
  const setInput = vi.fn();
  const hook = renderHook(({ input }: { input: string }) => useFileMentions({ selectedProject: project, input, setInput, editorRef }), {
    initialProps: { input: initialInput },
  });
  const type = (input: string) => {
    hook.rerender({ input });
    act(() => hook.result.current.setCursorPosition(input.length));
  };
  const shownNames = () => hook.result.current.filteredFiles.map(file => file.name);
  const confirm = () => act(() => hook.result.current.handleFileMentionsKeyDown(keyEvent('Enter')));
  const lastInput = () => setInput.mock.calls.at(-1)?.[0] as string;
  return { ...hook, type, shownNames, confirm, lastInput, setInput };
};

test('opening @ lists only the current directory and fuzzy filters its immediate entries', async () => {
  browseFilesystem.mockReset().mockResolvedValue(treeResponse(ROOT, [
    entry('src', 'directory', ROOT), entry('README.md', 'file', ROOT), entry('docs', 'directory', ROOT),
  ]));
  const { type, shownNames } = renderMentions();
  type('@');
  await waitFor(() => assert.deepEqual(shownNames(), ['src', 'README.md', 'docs']));
  assert.equal(browseFilesystem.mock.calls[0][0], ROOT);
  assert.equal((browseFilesystem.mock.calls[0][1] as { includeFiles: boolean }).includeFiles, true);
  type('@rme');
  await waitFor(() => assert.deepEqual(shownNames(), ['README.md']));
  assert.equal(browseFilesystem.mock.calls.length, 1, 'fuzzy typing does not refetch or recursively search');
});

test('confirming a directory moves one level; confirming a file removes @ from the final text', async () => {
  browseFilesystem.mockReset()
    .mockResolvedValueOnce(treeResponse(ROOT, [entry('src', 'directory', ROOT)]))
    .mockResolvedValueOnce(treeResponse(`${ROOT}/src`, [entry('index.ts', 'file', `${ROOT}/src`), entry('utils', 'directory', `${ROOT}/src`)]))
    .mockResolvedValue(treeResponse(`${ROOT}/src`, []));
  const { type, shownNames, confirm, lastInput } = renderMentions();
  type('@src');
  await waitFor(() => assert.deepEqual(shownNames(), ['src']));
  confirm();
  assert.equal(lastInput(), '@src/');
  type(lastInput());
  await waitFor(() => assert.deepEqual(shownNames(), ['index.ts', 'utils']));
  type('@src/inde');
  await waitFor(() => assert.deepEqual(shownNames(), ['index.ts']));
  confirm();
  assert.equal(lastInput(), 'src/index.ts ');
  assert.equal(lastInput().includes('@'), false);
  assert.deepEqual(browseFilesystem.mock.calls.map(call => call[0]), [ROOT, `${ROOT}/src`]);
});

test('home-directory mentions preserve ~/ after file selection', async () => {
  browseFilesystem.mockReset().mockResolvedValue(treeResponse('/home/user', [entry('notes.md', 'file', '/home/user')]));
  const { type, shownNames, confirm, lastInput } = renderMentions();
  type('@~');
  await waitFor(() => assert.deepEqual(shownNames(), ['notes.md']));
  assert.equal(browseFilesystem.mock.calls[0][0], '~');
  confirm();
  assert.equal(lastInput(), '~/notes.md ');
});

test('absolute mentions can traverse from / and keep the absolute path without @', async () => {
  browseFilesystem.mockReset()
    .mockResolvedValueOnce(treeResponse('/', [entry('home', 'directory', '')]))
    .mockResolvedValueOnce(treeResponse('/home', [entry('user', 'directory', '/home')]))
    .mockResolvedValueOnce(treeResponse('/home/user', [entry('notes.md', 'file', '/home/user')]))
    .mockResolvedValue(treeResponse('/home/user', []));
  const { type, shownNames, confirm, lastInput } = renderMentions();
  type('@/home');
  await waitFor(() => assert.deepEqual(shownNames(), ['home']));
  confirm();
  assert.equal(lastInput(), '@/home/');
  type('@/home/user');
  await waitFor(() => assert.deepEqual(shownNames(), ['user']));
  confirm();
  assert.equal(lastInput(), '@/home/user/');
  type('@/home/user/notes');
  await waitFor(() => assert.deepEqual(shownNames(), ['notes.md']));
  confirm();
  assert.equal(lastInput(), '/home/user/notes.md ');
  assert.equal(browseFilesystem.mock.calls[0][0], '/');
  assert.equal(browseFilesystem.mock.calls[1][0], '/home');
  assert.equal(browseFilesystem.mock.calls[2][0], '/home/user');
});

test('Escape closes the picker without allowing the pending folder response to reopen it', async () => {
  let resolve!: (response: ReturnType<typeof treeResponse>) => void;
  browseFilesystem.mockReset().mockReturnValue(new Promise<ReturnType<typeof treeResponse>>(done => { resolve = done; }));
  const { result, type } = renderMentions();
  type('@');
  await waitFor(() => assert.equal(browseFilesystem.mock.calls.length, 1));
  const signal = (browseFilesystem.mock.calls[0][1] as { signal: AbortSignal }).signal;
  act(() => result.current.handleFileMentionsKeyDown(keyEvent('Escape')));
  assert.equal(signal.aborted, true);
  assert.equal(result.current.showFileDropdown, false);
  await act(async () => resolve(treeResponse(ROOT, [entry('late.txt', 'file', ROOT)])));
  assert.equal(result.current.showFileDropdown, false);
  assert.deepEqual(result.current.filteredFiles, []);
});
