import { StrictMode, useRef, useState } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';

import { FileEntryNameInput } from '@/modules/file-tree/FileEntryNameInput';

afterEach(cleanup);

function Editor({ commit, cancel }: { commit: () => Promise<boolean>; cancel: () => void }) {
  // Models the real file operations disabling their input during the request.
  const [loading, setLoading] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  return <FileEntryNameInput ref={input} value="example" onChange={() => {}} disabled={loading}
    onCancel={cancel} onConfirm={async () => {
      setLoading(true);
      input.current?.blur();
      try { return await commit(); } finally { setLoading(false); }
    }} />;
}

test('Enter and its induced blur submit once, even after the request finishes', async () => {
  let finish!: (success: boolean) => void;
  const commit = vi.fn(() => new Promise<boolean>(resolve => { finish = resolve; }));
  render(<StrictMode><Editor commit={commit} cancel={vi.fn()} /></StrictMode>);
  const input = screen.getByRole('textbox');
  input.focus();
  fireEvent.keyDown(input, { key: 'Enter' });
  fireEvent.blur(input);
  fireEvent.keyDown(input, { key: 'Enter' });
  expect(commit).toHaveBeenCalledTimes(1);
  await act(async () => { finish(true); });
  fireEvent.blur(input);
  fireEvent.keyDown(input, { key: 'Enter' });
  expect(commit).toHaveBeenCalledTimes(1);
});

test('blur alone commits the edited name', async () => {
  const commit = vi.fn(async () => true);
  render(<Editor commit={commit} cancel={vi.fn()} />);
  fireEvent.blur(screen.getByRole('textbox'));
  await waitFor(() => expect(commit).toHaveBeenCalledTimes(1));
});

test('a failed request retains an editable draft and permits a deliberate retry', async () => {
  const commit = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  render(<Editor commit={commit} cancel={vi.fn()} />);
  const input = screen.getByRole('textbox');
  await act(async () => { fireEvent.keyDown(input, { key: 'Enter' }); });
  expect((input as HTMLInputElement).disabled).toBe(false);
  expect((input as HTMLInputElement).value).toBe('example');
  await act(async () => { fireEvent.keyDown(input, { key: 'Enter' }); });
  expect(commit).toHaveBeenCalledTimes(2);
});

test('Escape cancels without submitting on the following blur', () => {
  const commit = vi.fn(async () => true);
  const cancel = vi.fn();
  render(<Editor commit={commit} cancel={cancel} />);
  const input = screen.getByRole('textbox');
  fireEvent.keyDown(input, { key: 'Escape' });
  fireEvent.blur(input);
  expect(cancel).toHaveBeenCalledTimes(1);
  expect(commit).not.toHaveBeenCalled();
});

test('IME confirmation does not submit a name', () => {
  const commit = vi.fn(async () => true);
  render(<Editor commit={commit} cancel={vi.fn()} />);
  fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Enter', isComposing: true });
  expect(commit).not.toHaveBeenCalled();
});
