import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { api } from '@/shared/api';
import { useSessionStore } from '@/modules/chat/hooks/useSessionStore';
import type { NormalizedMessage } from '@/shared/types';

function message(id: string): NormalizedMessage {
  return { id, sessionId: 'cursor-session', provider: 'codex', kind: 'text', role: 'assistant', content: id, timestamp: '2026-12-05T00:00:00Z' };
}

function page(ids: string[], cursor: string | null, historyVersion = 0): Response {
  return new Response(JSON.stringify({ success: true, data: {
    messages: ids.map(message), cursor, hasMore: cursor !== null, historyVersion,
    total: ids.length, totalKnown: cursor === null,
  } }), { headers: { 'Content-Type': 'application/json' } });
}

afterEach(() => vi.restoreAllMocks());

describe('native cursor history', () => {
  it('loads the current revision after a late initial page was invalidated before it arrived', async () => {
    let resolve!: (response: Response) => void;
    const request = vi.spyOn(api.providers, 'sessionMessages')
      .mockImplementationOnce(() => new Promise((done) => { resolve = done; }))
      .mockResolvedValueOnce(page(['retained'], null, 2));
    const { result } = renderHook(() => useSessionStore());
    let loading!: Promise<unknown>;
    await act(async () => { loading = result.current.fetchFromServer('cursor-session', { limit: 2 }); });
    act(() => result.current.truncateAt('cursor-session', 'unloaded-turn', 2));
    await act(async () => { resolve(page(['removed'], null, 1)); await loading; });
    const slot = result.current.getSessionSlot('cursor-session');
    expect(result.current.getMessages('cursor-session').map((row) => row.id)).toEqual(['retained']);
    expect(slot?.fetchedAt).toBeGreaterThan(0);
    expect(request).toHaveBeenCalledTimes(2);
  });
  it('uses the earlier cursor and keeps loaded counts separate from native totals', async () => {
    const request = vi.spyOn(api.providers, 'sessionMessages')
      .mockResolvedValueOnce(page(['C', 'D'], 'before-C'))
      .mockResolvedValueOnce(page(['A', 'B'], null));
    const { result } = renderHook(() => useSessionStore());
    await act(async () => { await result.current.fetchFromServer('cursor-session', { limit: 2 }); });
    expect(result.current.getSessionSlot('cursor-session')?.totalKnown).toBe(false);
    await act(async () => { await result.current.fetchMore('cursor-session', { limit: 2 }); });
    expect(request.mock.calls[1][1]).toMatchObject({ cursor: 'before-C' });
    expect(result.current.getMessages('cursor-session').map((row) => row.id)).toEqual(['A', 'B', 'C', 'D']);
    expect(result.current.getSessionSlot('cursor-session')).toMatchObject({ total: 4, totalKnown: true, cursor: null });
  });

  it('bridges a disjoint tail through cursors even when every row has the same timestamp', async () => {
    const request = vi.spyOn(api.providers, 'sessionMessages')
      .mockResolvedValueOnce(page(['A', 'B'], 'before-A'))
      .mockResolvedValueOnce(page(['E', 'F'], 'before-E'))
      .mockResolvedValueOnce(page(['C', 'D'], 'before-C'))
      .mockResolvedValueOnce(page(['A', 'B'], 'before-A-new'));
    const { result } = renderHook(() => useSessionStore());
    await act(async () => { await result.current.fetchFromServer('cursor-session', { limit: 2 }); });
    await act(async () => { await result.current.refreshLatestFromServer('cursor-session', { limit: 2 }); });
    expect(request.mock.calls.slice(2).map((call) => call[1]?.cursor)).toEqual(['before-E', 'before-C']);
    expect(result.current.getMessages('cursor-session').map((row) => row.id)).toEqual(['A', 'B', 'C', 'D', 'E', 'F']);
  });

  it('does not replace a newer history version with a late page', async () => {
    vi.spyOn(api.providers, 'sessionMessages')
      .mockResolvedValueOnce(page(['current'], null, 2))
      .mockResolvedValueOnce(page(['discarded'], null, 1));
    const { result } = renderHook(() => useSessionStore());
    await act(async () => { await result.current.fetchFromServer('cursor-session', { limit: 2 }); });
    await act(async () => { await result.current.fetchFromServer('cursor-session', { limit: 2 }); });
    expect(result.current.getMessages('cursor-session').map((row) => row.id)).toEqual(['current']);
    expect(result.current.getSessionSlot('cursor-session')?.status).toBe('idle');
  });
});
