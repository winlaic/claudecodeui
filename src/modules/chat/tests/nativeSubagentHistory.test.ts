import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { useNativeSubagentHistory } from '@/modules/chat/hooks/useNativeSubagentHistory';
import { api } from '@/shared/api';

afterEach(() => vi.restoreAllMocks());
const anchor = { sourceThreadId: 'source', sourceTurnId: 'turn', sourceItemId: 'spawn', childThreadId: 'child' };
const respond = (id: string, cursor: string | null = null) => new Response(JSON.stringify({ success: true, data: { activity: [{ id, kind: 'text', content: id }], status: 'completed', cursor, historyVersion: 2 } }));

it('child history is lazy, merges stable live rows and excludes pages from another app session sharing the spawn', async () => {
  let resolveOlder!: (response: Response) => void;
  const history = vi.spyOn(api.sessionActivities, 'history').mockImplementation(async (sessionId, request) => {
    if ((request as { cursor?: string }).cursor) return new Promise((resolve) => { resolveOlder = resolve; });
    return respond(`${sessionId}-row`, sessionId === 'a' ? 'next' : null);
  });
  const hook = renderHook(({ sessionId, open }) => useNativeSubagentHistory(sessionId, anchor, open, [{ id: 'a-row', kind: 'text', content: 'live replacement' }]), { initialProps: { sessionId: 'a', open: false } });
  expect(history).not.toHaveBeenCalled();
  hook.rerender({ sessionId: 'a', open: true });
  await waitFor(() => expect(hook.result.current.status).toBe('completed'));
  expect(hook.result.current.activity).toEqual([{ id: 'a-row', kind: 'text', content: 'live replacement' }]);
  let pending!: Promise<void>;
  act(() => { pending = hook.result.current.loadMore(); });
  expect(history.mock.calls.at(-1)?.[1]).toMatchObject({ cursor: 'next', historyVersion: 2 });
  hook.rerender({ sessionId: 'b', open: true });
  await waitFor(() => expect(hook.result.current.activity[0].id).toBe('b-row'));
  await act(async () => { resolveOlder(respond('a-older')); await pending; });
  expect(hook.result.current.activity.map((row) => row.id)).toEqual(['b-row', 'a-row']);
  expect(hook.result.current.hasMore).toBe(false);
});
