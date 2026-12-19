import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { api, ApiRequestError } from '@/shared/api';
import { reservePendingHistoryEdit, readPendingHistoryEdit, clearPendingHistoryEdit } from '@/shared/chatDrafts';
import { useNativeQueue } from '@/modules/chat/hooks/useNativeQueue';

beforeEach(() => localStorage.clear());
afterEach(() => vi.restoreAllMocks());
const respond = (data: unknown) => new Response(JSON.stringify({ success: true, data }), { status: 200 });

it('preserves the complete edit and stable input identity across a reload and rejects conflicting reuse', () => {
  const request = { sessionId: 'edit-session', targetTurnId: 'turn-first', historyVersion: 2, input: { content: 'replacement', images: [{ path: '/stored/image.png', name: 'image.png' }] } };
  const reserved = reservePendingHistoryEdit(request);
  expect(readPendingHistoryEdit('edit-session')).toEqual(reserved);
  expect(reservePendingHistoryEdit(request)).toEqual(reserved);
  expect(() => reservePendingHistoryEdit({ ...request, input: { content: 'another replacement' } })).toThrow(/Reconcile/);
  clearPendingHistoryEdit('edit-session', 'different-operation');
  expect(readPendingHistoryEdit('edit-session')).toEqual(reserved);
  clearPendingHistoryEdit('edit-session', reserved.operationId);
  expect(readPendingHistoryEdit('edit-session')).toBeNull();
});

it('a dropped native queue response preserves the same IDs for an explicit retry and never leaks the intent into another session', async () => {
  vi.spyOn(api.sessionQueue, 'read').mockImplementation(async () => respond({ queuedInputs: [], operations: [] }));
  vi.spyOn(api.sessionQueue, 'reconcile').mockRejectedValue(new ApiRequestError('not found', { code: 'OPERATION_NOT_FOUND', status: 404 }));
  const change = vi.spyOn(api.sessionQueue, 'change').mockRejectedValueOnce(new Error('connection dropped')).mockImplementation(async (_sessionId, request) => respond({ ...(request as object), sessionId: 'session-a', status: 'applied' }));
  const subscribe = () => () => {};
  const hook = renderHook(({ sessionId }) => useNativeQueue(sessionId, true, subscribe), { initialProps: { sessionId: 'session-a' } });
  const draft = { content: 'queue this', attachments: [], uploadedAttachments: [{ path: '/stored/file.txt', mimeType: 'text/plain', name: 'file.txt' }], options: {} };
  await act(async () => { await expect(hook.result.current.enqueue('session-a', draft)).rejects.toThrow('connection dropped'); });
  const first = change.mock.calls[0][1];
  expect(hook.result.current.intent?.input.files?.[0].path).toBe('/stored/file.txt');
  hook.rerender({ sessionId: 'session-b' });
  expect(hook.result.current.intent).toBeNull();
  hook.rerender({ sessionId: 'session-a' });
  await act(async () => { await hook.result.current.enqueue('session-a', draft); });
  expect(change.mock.calls[1][1]).toEqual(first);
  expect(hook.result.current.intent).toBeNull();
});
