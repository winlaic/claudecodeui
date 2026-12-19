import { act, renderHook } from '@testing-library/react';
import { beforeEach, expect, test, vi } from 'vitest';

import { useChatInputDelivery } from '@/modules/chat/hooks/useChatInputDelivery';
import { useChatSubmissionQueue } from '@/modules/chat/hooks/useChatSubmissionQueue';
import { resetChatDrafts } from '@/shared/chatDrafts';
import { api } from '@/shared/api';
import type { PendingChatInput } from '@/shared/types';

beforeEach(() => { localStorage.clear(); resetChatDrafts(); });
const item = (id: string, overrides: Partial<PendingChatInput> = {}): PendingChatInput => ({ messageId: id, sessionKey: 'session', delivery: 'send',
  content: id, wireContent: `wire-${id}`, attachments: [], uploadedAttachments: [], options: { model: 'test-model' }, status: 'queued', ...overrides });
function harness(submitQueued = vi.fn(async (_input: PendingChatInput) => {})) {
  const sent = vi.fn(); const setInput = vi.fn(); const setAttachedFiles = vi.fn();
  const inputValueRef = { current: 'draft' }; const scope = { current: 'session' };
  const view = renderHook(({ connected }) => {
    const delivery = useChatInputDelivery({ draftScopeRef: scope, inputValueRef, setInput, setAttachedFiles, addMessage: vi.fn() });
    const retry = useChatSubmissionQueue({ pending: delivery.pendingInputs, pendingRef: delivery.pendingInputsRef, update: delivery.updatePendingInputs,
      outcome: delivery.handleInputOutcome, sendMessage: sent, isConnected: connected, submitQueued });
    return { ...delivery, retry };
  }, { initialProps: { connected: true } });
  return { view, sent, setInput, setAttachedFiles, inputValueRef, submitQueued };
}

test('a failed head blocks every later delivery intent, and explicit retry preserves its exact payload', async () => {
  const { view, sent, submitQueued } = harness();
  const attachments = [{ path: '/uploads/photo.png', mimeType: 'image/png' }];
  act(() => view.result.current.updatePendingInputs(() => [item('a', { uploadedAttachments: attachments }), item('b', { delivery: 'steer' }), item('c', { delivery: 'queue' })]));
  expect(sent).toHaveBeenCalledTimes(1);
  act(() => view.result.current.handleInputOutcome('session', 'a', 'refused', 'writer conflict', { code: 'CODEX_THREAD_WRITER_CONFLICT', details: { threadId: 'native-thread' } }));
  expect(view.result.current.pendingInputs.map(input => input.status)).toEqual(['failed', 'queued', 'queued']);
  expect(submitQueued).not.toHaveBeenCalled();
  act(() => view.result.current.retry(view.result.current.pendingInputs[1]));
  expect(sent).toHaveBeenCalledTimes(1);
  act(() => { view.result.current.retry(view.result.current.pendingInputs[0]); view.result.current.retry(view.result.current.pendingInputs[0]); });
  expect(sent).toHaveBeenCalledTimes(2);
  expect(sent.mock.calls[1][0]).toMatchObject({ type: 'chat.send', content: 'wire-a', options: { messageId: 'a', attachments, model: 'test-model' } });
  act(() => view.result.current.handleInputOutcome('session', 'a', 'accepted'));
  expect(sent).toHaveBeenCalledTimes(3);
  expect(sent.mock.calls[2][0]).toMatchObject({ type: 'chat.steer', messageId: 'b' });
});

test('discarding the failed head submits the next input once and its own failure holds the remaining queue', async () => {
  const { view, sent, setInput } = harness();
  act(() => view.result.current.updatePendingInputs(() => [item('a', { status: 'failed' }), item('b'), item('c')]));
  expect(sent).not.toHaveBeenCalled();
  await act(async () => view.result.current.discardPendingInput(view.result.current.pendingInputs[0]));
  expect(sent).toHaveBeenCalledTimes(1);
  expect(sent.mock.calls[0][0]).toMatchObject({ options: { messageId: 'b' } });
  act(() => view.result.current.handleInputOutcome('session', 'b', 'refused', 'still occupied'));
  expect(view.result.current.pendingInputs.map(input => [input.messageId, input.status])).toEqual([['b', 'failed'], ['c', 'queued']]);
  expect(setInput).not.toHaveBeenCalled();
});

test('rapid withdrawals append in click order and retain attached browser files', async () => {
  const { view, inputValueRef, setInput, setAttachedFiles } = harness();
  const file = new File(['photo'], 'photo.png');
  act(() => view.result.current.updatePendingInputs(() => [item('a', { status: 'failed' }), item('b', { attachments: [file] }), item('c')]));
  const [a, b, c] = view.result.current.pendingInputs;
  await act(async () => { await Promise.all([view.result.current.restorePendingInput(c), view.result.current.restorePendingInput(b), view.result.current.restorePendingInput(a)]); });
  expect(inputValueRef.current).toBe('draft\n\nc\n\nb\n\na');
  expect(setInput).toHaveBeenLastCalledWith(inputValueRef.current);
  expect(setAttachedFiles.mock.calls[1][0]([])).toEqual([file]);
  expect(view.result.current.pendingInputs).toEqual([]);
});

test('unknown results block following inputs and retry queries a receipt without submitting content', () => {
  const { view, sent } = harness();
  act(() => view.result.current.updatePendingInputs(() => [item('a', { status: 'unknown' }), item('b')]));
  expect(sent).not.toHaveBeenCalled();
  act(() => view.result.current.retry(view.result.current.pendingInputs[0]));
  expect(sent).toHaveBeenCalledExactlyOnceWith({ type: 'chat.reconcile-input', sessionId: 'session', options: { messageId: 'a' } });
  act(() => view.result.current.handleInputOutcome('session', 'a', 'unknown', 'not confirmed'));
  expect(view.result.current.pendingInputs.map(input => input.status)).toEqual(['unknown', 'queued']);
});

test('a native queue submission failure also holds later inputs until explicit retry or discard', async () => {
  const submitQueued = vi.fn(async (_input: PendingChatInput) => { throw new Error('temporary failure'); });
  const { view, sent } = harness(submitQueued);
  await act(async () => view.result.current.updatePendingInputs(() => [item('a', { delivery: 'queue' }), item('b', { delivery: 'queue' })]));
  expect(submitQueued).toHaveBeenCalledTimes(1);
  expect(view.result.current.pendingInputs.map(input => input.status)).toEqual(['failed', 'queued']);
  expect(sent).not.toHaveBeenCalled();
});

test('disconnect makes in-flight results uncertain, and reconnect never retries them automatically', () => {
  const { view, sent } = harness();
  act(() => view.result.current.updatePendingInputs(() => [item('a'), item('b')]));
  view.rerender({ connected: false });
  view.rerender({ connected: true });
  expect(view.result.current.pendingInputs.map(input => input.status)).toEqual(['unknown', 'queued']);
  expect(sent).toHaveBeenCalledTimes(1);
});

test('an interrupted native withdrawal retains its receipt-backed attachments for restoration after reload', async () => {
  const original = harness();
  const source = { type: 'queue-operation' as const, operationId: 'removal-receipt' };
  const restoration = { content: 'native draft', files: [{ name: 'native.txt', path: '/native/file.txt' }], attachmentSource: source };
  act(() => original.view.result.current.retainRestoredInput('session', restoration, [new File(['native'], 'native.txt')]));
  const pending = original.view.result.current.pendingInputs[0];
  act(() => original.view.result.current.retry(pending));
  expect(original.sent).not.toHaveBeenCalled();
  original.view.unmount();
  const attachment = vi.spyOn(api.sessionHistory, 'attachment').mockResolvedValue(new Response('native', { headers: { 'Content-Type': 'text/plain' } }));
  try {
    const reloaded = harness();
    await act(async () => reloaded.view.result.current.restorePendingInput(reloaded.view.result.current.pendingInputs[0]));
    expect(attachment).toHaveBeenCalledWith('session', source, 'files', 0);
    expect(reloaded.inputValueRef.current).toBe('draft\n\nnative draft');
    expect(reloaded.view.result.current.pendingInputs).toEqual([]);
  } finally { attachment.mockRestore(); }
});
