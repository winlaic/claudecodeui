import { act, renderHook } from '@testing-library/react';
import { beforeEach, expect, test, vi } from 'vitest';

import { useChatInputDelivery } from '@/modules/chat/hooks/useChatInputDelivery';
import { readDraftText, resetChatDrafts, writeDraftText } from '@/shared/chatDrafts';
import type { PendingChatInput } from '@/shared/types';

beforeEach(() => { localStorage.clear(); resetChatDrafts(); });
const input: PendingChatInput = { messageId: 'input', sessionKey: 'A', delivery: 'send',
  content: 'def main():\n    print("hello")', attachments: [], uploadedAttachments: [], status: 'sending' };
function harness(scope = 'A', text = '') {
  const draftScopeRef = { current: scope };
  const inputValueRef = { current: text };
  const setInput = vi.fn(); const setAttachedFiles = vi.fn(); const addMessage = vi.fn(); const onFailure = vi.fn();
  const hook = renderHook(() => useChatInputDelivery({ draftScopeRef, inputValueRef, setInput, setAttachedFiles, addMessage, onFailure }));
  act(() => hook.result.current.updatePendingInputs(() => [input]));
  return { hook, draftScopeRef, inputValueRef, setInput, setAttachedFiles, addMessage, onFailure };
}

test('a refused prompt returns exactly to the composer with indentation and later typing intact', () => {
  const view = harness('A', 'new draft');
  act(() => view.hook.result.current.handleInputOutcome('A', 'input', 'refused', 'active writer'));
  expect(view.hook.result.current.pendingInputs).toEqual([]);
  expect(view.setInput).toHaveBeenCalledWith(`${input.content}\n\nnew draft`);
  expect(readDraftText('A')).toBe(`${input.content}\n\nnew draft`);
  expect(view.onFailure).toHaveBeenCalledWith('active writer');
  expect(view.addMessage).not.toHaveBeenCalled();
});

test('a structured writer conflict retains the exact input and attachments until explicit recovery, including after reload', () => {
  const view = harness('A', 'new draft');
  const file = new File(['image'], 'image.png', { type: 'image/png' });
  act(() => view.hook.result.current.updatePendingInputs(() => [{ ...input, wireContent: 'expanded content', attachments: [file], uploadedAttachments: [{ path: '/uploads/image.png' }] }]));
  act(() => view.hook.result.current.handleInputOutcome('A', 'input', 'refused', 'active writer', {
    code: 'CODEX_THREAD_WRITER_CONFLICT', details: { threadId: 'native-thread' },
  }));
  expect(view.hook.result.current.pendingInputs[0]).toMatchObject({ status: 'blocked', writerThreadId: 'native-thread', attachments: [file], wireContent: 'expanded content' });
  expect(view.setInput).not.toHaveBeenCalled(); expect(view.onFailure).not.toHaveBeenCalled();
  expect(view.inputValueRef.current).toBe('new draft');
  view.hook.unmount();
  const restored = renderHook(() => useChatInputDelivery({ draftScopeRef: { current: 'A' }, inputValueRef: { current: 'new draft' },
    setInput: vi.fn(), setAttachedFiles: vi.fn(), addMessage: vi.fn() }));
  expect(restored.result.current.pendingInputs[0]).toMatchObject({ status: 'blocked', delivery: 'send', writerThreadId: 'native-thread',
    wireContent: 'expanded content', uploadedAttachments: [{ path: '/uploads/image.png' }] });
});

test('writer-like ordinary text remains an ordinary refusal and explicit restoration merges the newer draft', () => {
  const view = harness('A', 'new draft');
  act(() => view.hook.result.current.handleInputOutcome('A', 'input', 'refused', 'thread native-thread already has an active writer'));
  expect(view.hook.result.current.pendingInputs).toEqual([]);
  expect(view.setInput).toHaveBeenCalledWith(`${input.content}\n\nnew draft`);
});

test('native acceptance is the only direct-send path that creates a local user row', () => {
  const view = harness();
  expect(view.addMessage).not.toHaveBeenCalled();
  act(() => view.hook.result.current.handleInputOutcome('A', 'input', 'accepted'));
  expect(view.addMessage).toHaveBeenCalledWith(expect.objectContaining({ id: 'local_input', type: 'user', content: input.content }), 'A');
  expect(view.hook.result.current.pendingInputs).toEqual([]);
  act(() => view.hook.result.current.handleInputOutcome('A', 'input', 'accepted'));
  expect(view.addMessage).toHaveBeenCalledTimes(1);
});

test('a native user echo retires the card without creating another user row', () => {
  const view = harness();
  act(() => view.hook.result.current.handleInputOutcome('A', 'input', 'delivered'));
  expect(view.hook.result.current.pendingInputs).toEqual([]);
  expect(view.addMessage).not.toHaveBeenCalled();
});

test('recovery preserves whitespace-only typing and an identical later draft', () => {
  for (const later of ['\t    ', input.content]) {
    const view = harness('A', later);
    act(() => view.hook.result.current.handleInputOutcome('A', 'input', 'refused', 'active writer'));
    expect(view.setInput).toHaveBeenCalledWith(`${input.content}\n\n${later}`);
    view.hook.unmount();
  }
});

test('unknown receipt stays in the pending card, without restoring or inventing history', () => {
  const view = harness();
  act(() => view.hook.result.current.handleInputOutcome('A', 'input', 'unknown', 'connection closed'));
  expect(view.hook.result.current.pendingInputs[0].status).toBe('unknown');
  expect(view.addMessage).not.toHaveBeenCalled(); expect(view.setInput).not.toHaveBeenCalled();
});

test('a refused background input only restores its own session draft', () => {
  writeDraftText('A', 'draft A');
  const view = harness('B', 'draft B');
  act(() => view.hook.result.current.handleInputOutcome('B', 'input', 'refused', 'wrong session'));
  expect(view.hook.result.current.pendingInputs).toHaveLength(1);
  act(() => view.hook.result.current.handleInputOutcome('A', 'input', 'refused', 'active writer'));
  expect(readDraftText('A')).toBe(`${input.content}\n\ndraft A`);
  expect(view.setInput).not.toHaveBeenCalled(); expect(view.onFailure).not.toHaveBeenCalled();
  expect(view.inputValueRef.current).toBe('draft B');
});

test('refresh preserves an unconfirmed ordinary send and never reclassifies it as a steer', () => {
  const view = harness(); view.hook.unmount();
  const restored = renderHook(() => useChatInputDelivery({ draftScopeRef: { current: 'B' }, inputValueRef: { current: '' },
    setInput: vi.fn(), setAttachedFiles: vi.fn(), addMessage: vi.fn() }));
  expect(restored.result.current.pendingInputs[0]).toMatchObject({ delivery: 'send', status: 'unknown', content: input.content });
});

test('legacy pending steers migrate with their identities while ordinary sends use a separate storage key', () => {
  const legacy = { ...input, delivery: undefined, status: 'accepted' };
  localStorage.setItem('cloudcli:pending-steers', JSON.stringify([legacy]));
  const view = renderHook(() => useChatInputDelivery({ draftScopeRef: { current: 'A' }, inputValueRef: { current: '' },
    setInput: vi.fn(), setAttachedFiles: vi.fn(), addMessage: vi.fn() }));
  expect(view.result.current.pendingInputs[0]).toMatchObject({ messageId: 'input', delivery: 'steer', status: 'accepted' });
  act(() => view.result.current.updatePendingInputs(current => [...current, { ...input, messageId: 'direct' }]));
  expect(localStorage.getItem('cloudcli:pending-steers')).toBeNull();
  expect(JSON.parse(localStorage.getItem('cloudcli:pending-inputs')!).map((entry: PendingChatInput) => entry.messageId)).toEqual(['input', 'direct']);
});
