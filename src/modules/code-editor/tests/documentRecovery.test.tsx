import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';

import { api } from '@/shared/api';
import CodeEditor from '@/modules/code-editor/CodeEditor';
import { useCodeEditorDocument } from '@/modules/code-editor/hooks/useCodeEditorDocument';

vi.mock('@/shared/context/ThemeContext', () => ({ useTheme: () => ({ isDarkMode: false }) }));
vi.mock('@uiw/react-codemirror', () => ({
  default: ({ value }: { value: string }) => <textarea value={value} readOnly />,
}));

const file = { projectId: 'test', path: '/test/file.txt', name: 'file.txt' };
const gatewayError = () => new Response('<html>Bad Gateway</html>', { status: 502 });

afterEach(() => { vi.restoreAllMocks(); });

test('a failed read never becomes an editable or downloadable buffer and can be retried', async () => {
  vi.spyOn(api, 'readFile').mockResolvedValueOnce(gatewayError()).mockResolvedValueOnce(Response.json({ content: 'recovered' }));
  const save = vi.spyOn(api, 'saveFile').mockResolvedValue(Response.json({ success: true }));
  render(<CodeEditor file={file} onClose={vi.fn()} />);
  await waitFor(() => expect(screen.queryByRole('alert') || screen.queryByRole('textbox')).toBeTruthy());
  fireEvent.keyDown(document, { key: 's', ctrlKey: true });
  fireEvent.keyDown(document, { key: 's', metaKey: true });
  expect(save).not.toHaveBeenCalled();
  expect(screen.queryByRole('textbox')).toBeNull();
  expect(screen.queryByTitle('actions.download')).toBeNull();
  fireEvent.click(screen.getByText('recovery.retry'));
  expect((await screen.findByRole<HTMLTextAreaElement>('textbox')).value).toBe('recovered');
});

test('an invalid success payload cannot authorize saving or reusing the previous file', async () => {
  vi.spyOn(api, 'readFile').mockResolvedValueOnce(Response.json({ content: 'a' })).mockResolvedValueOnce(Response.json({ success: true }));
  const save = vi.spyOn(api, 'saveFile').mockResolvedValue(Response.json({ success: true }));
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  const { result, rerender } = renderHook(({ projectId }) => useCodeEditorDocument({ file: { ...file, projectId } }),
    { initialProps: { projectId: 'test' } });
  await waitFor(() => expect(result.current.content).toBe('a'));
  const oldSave = result.current.handleSave;
  rerender({ projectId: 'other' });
  await waitFor(() => expect(result.current.loading).toBe(false));
  expect(result.current.content).toBe('');
  await act(async () => {
    await oldSave();
    await result.current.handleSave();
    result.current.handleDownload();
  });
  expect(save).not.toHaveBeenCalled();
  expect(click).not.toHaveBeenCalled();
});

test('a failed save keeps the edit dirty and never replaces the draft with an error', async () => {
  vi.spyOn(api, 'readFile').mockResolvedValueOnce(Response.json({ content: '' }));
  vi.spyOn(api, 'saveFile').mockResolvedValueOnce(Response.json({ success: false, error: 'Read only' }));
  const { result } = renderHook(() => useCodeEditorDocument({ file }));
  await waitFor(() => expect(result.current.loading).toBe(false));
  act(() => result.current.setContent('new text'));
  await act(async () => { await result.current.handleSave(); });
  expect(result.current.hasUnsavedChanges).toBe(true);
  expect(result.current.content).toBe('new text');
  expect(result.current.saveError).toBeTruthy();
});
