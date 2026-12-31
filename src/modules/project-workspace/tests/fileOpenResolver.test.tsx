import assert from 'node:assert/strict';

import { renderHook, waitFor } from '@testing-library/react';
import { test, vi } from 'vitest';

import type { Project } from '@/shared/types';

/**
 * Regression guard: an absolute path must open the file it names.
 *
 * `findBestMatch` falls back to matching by filename, which is what makes bare
 * references like `foo.ts` work. Applied to an absolute path it silently
 * rewrote the reference: asking for `/home/user/.config/CLAUDE.md` opened the
 * project's own `CLAUDE.md` — a different file, with no error, indistinguishable
 * from the right one.
 */

const getFiles = vi.fn();
const inspectFile = vi.fn();
const startDownload = vi.fn();

vi.mock('@/shared/api', () => ({
  api: {
    getFiles: (...args: unknown[]) => getFiles(...args),
    inspectFile: (...args: unknown[]) => inspectFile(...args),
    startDownload: (...args: unknown[]) => startDownload(...args),
  },
  readApiJson: async (response: { json: () => Promise<unknown> }) => response.json(),
}));

const { useFileOpenResolver } = await import('@/modules/project-workspace/hooks/useFileOpenResolver');

const ROOT = '/home/odoo/workspace/personal';
const project: Project = { projectId: 'p1', displayName: 'personal', fullPath: ROOT };

const tree = [
  { type: 'file', name: 'CLAUDE.md', path: `${ROOT}/CLAUDE.md` },
  {
    type: 'directory',
    name: 'src',
    path: `${ROOT}/src`,
    children: [{ type: 'file', name: 'foo.ts', path: `${ROOT}/src/foo.ts` }],
  },
];

const setup = () => {
  getFiles.mockReset();
  inspectFile.mockReset().mockResolvedValue({ json: async () => ({ kind: 'text' }) });
  startDownload.mockReset();
  getFiles.mockResolvedValue({ ok: true, json: async () => tree });
  const onFileOpen = vi.fn();
  const { result } = renderHook(() => useFileOpenResolver(project, onFileOpen));
  return { resolve: result.current, onFileOpen };
};

test('an absolute path outside the project is passed through untouched', async () => {
  const { resolve, onFileOpen } = setup();
  resolve('/home/odoo/.claude/CLAUDE.md');
  await waitFor(() => assert.equal(onFileOpen.mock.calls.length, 1));
  assert.equal(onFileOpen.mock.calls[0][0], '/home/odoo/.claude/CLAUDE.md');
  // It does not even need the tree, so no request goes out.
  assert.equal(getFiles.mock.calls.length, 0);
});

test.each(['release.apk', 'archive.zip', 'unknown.custom'])('%s goes directly to the browser download manager', async (name) => {
  const { resolve, onFileOpen } = setup();
  inspectFile.mockResolvedValue({ json: async () => ({ kind: 'download', downloadId: 'grant' }) });
  resolve(`${ROOT}/${name}`);
  await waitFor(() => assert.deepEqual(startDownload.mock.calls, [['grant', name]]));
  assert.deepEqual(inspectFile.mock.calls[0], ['p1', `${ROOT}/${name}`, true]);
  assert.equal(onFileOpen.mock.calls.length, 0);
});

test('PDF remains a native preview even though its content is binary', async () => {
  const { resolve, onFileOpen } = setup();
  inspectFile.mockResolvedValue({ json: async () => ({ kind: 'download' }) });
  resolve(`${ROOT}/report.pdf`);
  await waitFor(() => assert.equal(onFileOpen.mock.calls.length, 1));
  assert.equal(startDownload.mock.calls.length, 0);
  assert.equal(inspectFile.mock.calls[0][2], false);
});

test('an absolute path inside the project resolves to itself, as before', async () => {
  const { resolve, onFileOpen } = setup();
  resolve(`${ROOT}/src/foo.ts`);
  await waitFor(() => assert.equal(onFileOpen.mock.calls.length, 1));
  assert.equal(onFileOpen.mock.calls[0][0], `${ROOT}/src/foo.ts`);
});

test('partial references still match against the tree', async () => {
  const { resolve, onFileOpen } = setup();
  resolve('foo.ts');
  await waitFor(() => assert.equal(onFileOpen.mock.calls.length, 1));
  assert.equal(onFileOpen.mock.calls[0][0], `${ROOT}/src/foo.ts`);

  const second = setup();
  second.resolve('src/foo.ts');
  await waitFor(() => assert.equal(second.onFileOpen.mock.calls.length, 1));
  assert.equal(second.onFileOpen.mock.calls[0][0], `${ROOT}/src/foo.ts`);
});

test('diffInfo and line survive the absolute-path shortcut', async () => {
  const { resolve, onFileOpen } = setup();
  const diffInfo = { old_string: 'a', new_string: 'b' };
  resolve('/home/odoo/.claude/CLAUDE.md', diffInfo, 150);
  await waitFor(() => assert.equal(onFileOpen.mock.calls.length, 1));
  assert.deepEqual(onFileOpen.mock.calls[0].slice(1), [diffInfo, 150]);
});

test('surrounding whitespace never reaches the API as part of the path', async () => {
  const { resolve, onFileOpen } = setup();
  resolve('  /home/odoo/.claude/CLAUDE.md ');
  await waitFor(() => assert.equal(onFileOpen.mock.calls.length, 1));
  assert.equal(onFileOpen.mock.calls[0][0], '/home/odoo/.claude/CLAUDE.md');

  const second = setup();
  second.resolve('nope.ts ');
  await waitFor(() => assert.equal(second.onFileOpen.mock.calls.length, 1));
  assert.equal(second.onFileOpen.mock.calls[0][0], 'nope.ts');
});
