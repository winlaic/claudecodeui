import { act, renderHook, waitFor } from '@testing-library/react';
import { useRef, useState } from 'react';
import { afterEach, expect, it, vi } from 'vitest';

import { api } from '@/shared/api';
import type { ComposerEditorHandle } from '@/shared/types';
import { useSentMessageEditing } from '@/modules/chat/hooks/useSentMessageEditing';

const originalFile = new File(['original'], 'draft.txt');
const message = { type: 'user', timestamp: 0, content: 'sent input', transcriptAnchorId: 'turn-a', turnId: 'turn-a', nativeItemId: 'item-a', images: [{ path: '/native/project/image.png', name: 'image.png' }] };
afterEach(() => vi.restoreAllMocks());
function useEditing(reportError: ReturnType<typeof vi.fn>) {
  // Retain this unsent form or view choice independently of conversation history.
  const [input, setInput] = useState('previous draft');
  const inputRef = useRef(input); inputRef.current = input;
  // Retain this unsent form or view choice independently of conversation history.
  const [attachments, setAttachments] = useState([originalFile]);
  const editorRef = useRef<Pick<ComposerEditorHandle, 'focus'> | null>(null);
  const editing = useSentMessageEditing({ sessionId: 'session-a', inputRef, attachments, setInput, setAttachments, editorRef, reportError });
  return { ...editing, input, attachments };
}
it('restores native-owned attachments before edit mode and restores the prior draft on cancel', async () => {
  vi.spyOn(api.sessionHistory, 'attachment').mockResolvedValue(new Response('image bytes', { status: 200, headers: { 'content-type': 'image/png' } }));
  const hook = renderHook(() => useEditing(vi.fn()));
  act(() => hook.result.current.beginEditMessage(message));
  await waitFor(() => expect(hook.result.current.editingAnchorId).toBe('turn-a'));
  expect(hook.result.current.input).toBe('sent input');
  expect(hook.result.current.attachments[0].name).toBe('image.png');
  expect(api.sessionHistory.attachment).toHaveBeenCalledWith('session-a', { type: 'message', turnId: 'turn-a', itemId: 'item-a' }, 'images', 0);
  act(() => hook.result.current.cancelEditMessage());
  expect(hook.result.current.input).toBe('previous draft');
  expect(hook.result.current.attachments).toEqual([originalFile]);
});
it('an unavailable native attachment keeps the existing draft and never enables edit mode', async () => {
  vi.spyOn(api.sessionHistory, 'attachment').mockResolvedValue(new Response('', { status: 404 }));
  const reportError = vi.fn();
  const hook = renderHook(() => useEditing(reportError));
  act(() => hook.result.current.beginEditMessage(message));
  await waitFor(() => expect(reportError).toHaveBeenCalled());
  expect(hook.result.current.editingAnchorId).toBeNull();
  expect(hook.result.current.input).toBe('previous draft');
  expect(hook.result.current.attachments).toEqual([originalFile]);
});
