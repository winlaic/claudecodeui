import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';

import { useNotificationHistory } from '@/modules/session-notifications/hooks/useNotificationHistory';
import type { ServerEvent, SessionNotificationRecord } from '@/shared/types';

const requests = vi.hoisted(() => ({ history: vi.fn(), clear: vi.fn(), remove: vi.fn() }));
vi.mock('@/shared/api', () => ({ api: { notifications: requests } }));
afterEach(() => vi.resetAllMocks());
const item = (sequence: number): SessionNotificationRecord => ({ id: String(sequence), sequence, createdAt: new Date().toISOString(), sessionId: 'session', provider: 'codex', event: 'finished', projectName: 'Project', sessionName: 'Conversation' });
const response = (items: SessionNotificationRecord[], nextCursor?: number) => ({ ok: true, json: async () => ({ success: true, data: { notifications: items, hasMore: nextCursor !== undefined, nextCursor } }) });
function harness() {
  let receive: ((event: ServerEvent) => void) | undefined;
  const subscribe = (listener: (event: ServerEvent) => void) => { receive = listener; return () => {}; };
  const view = renderHook(() => useNotificationHistory(subscribe));
  return { ...view, emit: async (event: ServerEvent) => { await act(async () => receive?.(event)); } };
}
test('the center loads server history again after remounting and merges stable older pages', async () => {
  requests.history.mockResolvedValueOnce(response([item(3), item(2)], 2)).mockResolvedValueOnce(response([item(1)])).mockResolvedValueOnce(response([item(3), item(2), item(1)]));
  const view = harness(); await waitFor(() => expect(view.result.current.items).toHaveLength(2));
  await act(async () => view.result.current.loadMore()); expect(view.result.current.items.map(record => record.sequence)).toEqual([3, 2, 1]);
  view.unmount(); const remount = harness(); await waitFor(() => expect(remount.result.current.items).toHaveLength(3));
});
test('an older outstanding fetch cannot resurrect history after a confirmed clear', async () => {
  let finish!: (value: unknown) => void;
  requests.history.mockResolvedValueOnce(response([item(2), item(1)])).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; })).mockResolvedValueOnce(response([]));
  requests.clear.mockResolvedValue({ ok: true, json: async () => ({ data: { clearedThrough: 2 } }) });
  const view = harness(); await waitFor(() => expect(view.result.current.items).toHaveLength(2));
  await view.emit({ kind: 'session_notification' });
  await act(async () => { await view.result.current.clearAll(); }); expect(view.result.current.items).toHaveLength(0);
  await act(async () => finish(response([item(2), item(1)]))); expect(view.result.current.items).toHaveLength(0);
});
test('failed clearing leaves the displayed cards and reports an error', async () => {
  requests.history.mockResolvedValue(response([item(1)])); requests.clear.mockResolvedValue({ ok: false });
  const view = harness(); await waitFor(() => expect(view.result.current.items).toHaveLength(1));
  await act(async () => view.result.current.clearAll()); expect(view.result.current.items).toHaveLength(1); expect(view.result.current.error).toBe('clearFailed');
});

test('live refresh merges newly arrived records at the top without dropping older pages', async () => {
  requests.history.mockResolvedValueOnce(response([item(2), item(1)])).mockResolvedValueOnce(response([item(3), item(2)]));
  const view = harness();
  await waitFor(() => expect(view.result.current.items).toHaveLength(2));
  await view.emit({ kind: 'session_notification' });
  await waitFor(() => expect(view.result.current.items.map(record => record.sequence)).toEqual([3, 2, 1]));
});

test('a live head refresh keeps the older-page cursor and the badge uses the server total', async () => {
  const page = (items: SessionNotificationRecord[], nextCursor?: number) => ({ ok: true, json: async () => ({ data: {
    notifications: items, total: 120, hasMore: nextCursor !== undefined, nextCursor,
  } }) });
  requests.history.mockResolvedValueOnce(page([item(100), item(99)], 99))
    .mockResolvedValueOnce(page([item(98), item(97)], 97))
    .mockResolvedValueOnce(page([item(101), item(100)], 100))
    .mockResolvedValueOnce(page([item(96)], 96));
  const view = harness();
  await waitFor(() => expect(view.result.current.total).toBe(120));
  await act(async () => view.result.current.loadMore());
  await view.emit({ kind: 'session_notification' });
  await act(async () => view.result.current.loadMore());
  expect(requests.history.mock.calls.map(call => call[0])).toEqual([undefined, 99, undefined, 97]);
  expect(view.result.current.items.map(record => record.sequence)).toEqual([101, 100, 99, 98, 97, 96]);
});

test('a new result replaces the same session/type while older pages and independent pending requests remain', async () => {
  const pending = { ...item(2), event: 'question' as const };
  const other = { ...item(1), sessionId: 'other' };
  const latest = item(4);
  requests.history.mockResolvedValueOnce(response([item(3), pending, other]))
    .mockResolvedValueOnce(response([latest, pending, other]));
  const view = harness();
  await waitFor(() => expect(view.result.current.items).toHaveLength(3));
  await view.emit({ kind: 'session_notification', notice: latest });
  await waitFor(() => expect(view.result.current.items.map(item => item.sequence)).toEqual([4, 2, 1]));
});
