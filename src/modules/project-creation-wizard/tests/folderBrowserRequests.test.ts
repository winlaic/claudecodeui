import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';

import '@/modules/i18n';
import { useFolderBrowser } from '@/modules/project-creation-wizard/hooks/useFolderBrowser';

afterEach(() => vi.unstubAllGlobals());
test('a late folder response cannot overwrite a newer directory or a reopened browser', async () => {
  const responses = new Map<string, (response: Response) => void>();
  vi.stubGlobal('fetch', vi.fn((url: string) => new Promise<Response>(resolve => responses.set(new URL(url, 'http://test').searchParams.get('path')!, resolve))));
  const view = renderHook(({ open }) => useFolderBrowser(open), { initialProps: { open: true } });
  const resolve = (path: string) => responses.get(path)!(new Response(JSON.stringify({ path, suggestions: [{ name: path.split('/').at(-1), path }] }), { headers: { 'Content-Type': 'application/json' } }));
  await act(async () => resolve('~'));
  let first!: Promise<void>; let second!: Promise<void>;
  act(() => { first = view.result.current.loadFolders('/first'); second = view.result.current.loadFolders('/second'); });
  await act(async () => { resolve('/second'); await second; });
  await act(async () => { resolve('/first'); await first; });
  expect(view.result.current.currentPath).toBe('/second');
  act(() => { first = view.result.current.loadFolders('/closed'); });
  view.rerender({ open: false });
  await act(async () => { resolve('/closed'); await first; });
  expect(view.result.current.currentPath).toBe('/second');
  view.rerender({ open: true });
  await act(async () => resolve('~'));
  await waitFor(() => expect(view.result.current.currentPath).toBe('~'));
});
