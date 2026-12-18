import { act, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { api } from '@/shared/api';
import { useHistoryOperationPreview } from '@/modules/chat/hooks/useHistoryOperationPreview';
import type { SessionHistoryPreview } from '@/shared/types';

const preview: SessionHistoryPreview = { previewToken: 'token', historyVersion: 4, targetTurnId: 'turn-b', removedTurns: 2, canRevert: true, queuedInputs: [] };
const response = (data = preview) => new Response(JSON.stringify({ success: true, data }), { status: 200 });
afterEach(() => vi.restoreAllMocks());

it('returns the versioned preview only after explicit confirmation', async () => {
  vi.spyOn(api.sessionHistory, 'preview').mockResolvedValue(response());
  const hook = renderHook(() => useHistoryOperationPreview('session-a'));
  let pending!: Promise<SessionHistoryPreview | null>;
  await act(async () => { pending = hook.result.current.confirm('session-a', 'turn-b', 'revert'); await new Promise((resolve) => setTimeout(resolve, 0)); });
  expect(hook.result.current.confirmation?.preview.historyVersion).toBe(4);
  act(() => hook.result.current.resolve(true));
  expect(await pending).toEqual(preview);
});

it('a busy or legacy preview cannot authorize a history mutation', async () => {
  vi.spyOn(api.sessionHistory, 'preview').mockResolvedValue(response({ ...preview, canRevert: false, reason: 'SESSION_BUSY' }));
  const hook = renderHook(() => useHistoryOperationPreview('session-a'));
  let pending!: Promise<SessionHistoryPreview | null>;
  await act(async () => { pending = hook.result.current.confirm('session-a', 'turn-b', 'revert'); await new Promise((resolve) => setTimeout(resolve, 0)); });
  act(() => hook.result.current.resolve(true));
  expect(await pending).toBeNull();
});

it('switching sessions cancels confirmation and hides the previous preview', async () => {
  vi.spyOn(api.sessionHistory, 'preview').mockResolvedValue(response());
  const hook = renderHook(({ sessionId }) => useHistoryOperationPreview(sessionId), { initialProps: { sessionId: 'session-a' } });
  let pending!: Promise<SessionHistoryPreview | null>;
  await act(async () => { pending = hook.result.current.confirm('session-a', 'turn-b', 'edit-send'); await new Promise((resolve) => setTimeout(resolve, 0)); });
  hook.rerender({ sessionId: 'session-b' });
  expect(await pending).toBeNull();
  expect(hook.result.current.confirmation).toBeNull();
});
