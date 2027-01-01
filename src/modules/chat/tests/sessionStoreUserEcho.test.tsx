import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { useSessionStore } from '@/modules/chat/hooks/useSessionStore';
import type * as SharedApiModule from '@/shared/api';
import type { NormalizedMessage } from '@/shared/types';

const sessionMessages = vi.hoisted(() => vi.fn());
vi.mock('@/shared/api', async (importOriginal) => ({
  ...await importOriginal<typeof SharedApiModule>(),
  api: { providers: { sessionMessages } },
}));

function row(id: string, index: number, role: 'user' | 'assistant' = 'assistant'): NormalizedMessage {
  return {
    id, sessionId: 'session', provider: 'codex', kind: 'text', role,
    content: role === 'user' ? 'original long task' : `progress ${index}`,
    timestamp: new Date(Date.UTC(2026, 11, 7, 7, 48, index)).toISOString(),
  };
}

const original = row('native-original', 0, 'user');
const optimistic = { ...original, id: 'local_original' };
const history = [original, ...Array.from({ length: 40 }, (_, index) => row(`progress-${index}`, index + 1))];

function page(messages: NormalizedMessage[], hasMore: boolean) {
  sessionMessages.mockResolvedValue({ ok: true, json: async () => ({ data: { messages, total: history.length, hasMore } }) });
}

beforeEach(() => sessionMessages.mockReset());

describe('ownership of optimistic user echoes', () => {
  it.each(['before', 'after'])('retires a local prompt when the native receipt arrives %s it, even before history indexing', (order) => {
    const { result } = renderHook(() => useSessionStore());
    act(() => {
      const messages = order === 'before' ? [original, optimistic] : [optimistic, original];
      for (const message of messages) result.current.appendRealtime('session', message);
      result.current.appendRealtime('session', original);
    });
    expect(result.current.getMessages('session').filter(message => message.role === 'user')).toEqual([original]);
    expect(result.current.getSessionSlot('session')?.realtimeMessages).not.toContainEqual(optimistic);
  });

  it('does not resurrect an echo retired by an older page after switching back to a bounded history window', async () => {
    const { result } = renderHook(() => useSessionStore());
    act(() => result.current.appendRealtime('session', optimistic));
    page(history.slice(-20), true);
    await act(async () => { await result.current.fetchFromServer('session', { limit: 20 }); });
    page(history.slice(0, -20), false);
    await act(async () => { await result.current.fetchMore('session', { limit: 21 }); });
    expect(result.current.getMessages('session').filter(message => message.role === 'user')).toEqual([original]);
    page(history.slice(-20), true);
    await act(async () => { await result.current.fetchFromServer('session', { limit: 20 }); });
    expect(result.current.getMessages('session').filter(message => message.role === 'user')).toEqual([]);
    expect(result.current.getSessionSlot('session')?.realtimeMessages).not.toContainEqual(optimistic);
  });

  it('retires an echo when replay arrives after its persisted copy, then keeps it retired on a later partial load', async () => {
    const { result } = renderHook(() => useSessionStore());
    page(history, false);
    await act(async () => { await result.current.fetchFromServer('session', { limit: null }); });
    act(() => result.current.appendRealtime('session', optimistic));
    expect(result.current.getMessages('session').filter(message => message.role === 'user')).toEqual([original]);
    page(history.slice(-20), true);
    await act(async () => { await result.current.fetchFromServer('session', { limit: 20 }); });
    expect(result.current.getMessages('session').filter(message => message.role === 'user')).toEqual([]);
  });

  it('retains unmatched and repeated sends, attachments and messages in another session', () => {
    const { result } = renderHook(() => useSessionStore());
    const second = { ...optimistic, id: 'local_second', timestamp: row('unused', 1).timestamp };
    const attachment = { ...optimistic, id: 'local_image', images: [{ path: 'image.png' }] };
    act(() => {
      for (const message of [optimistic, second, attachment, original]) result.current.appendRealtime('session', message);
      result.current.appendRealtime('other-session', optimistic);
    });
    expect(result.current.getMessages('session').map(message => message.id)).toEqual(['local_second', 'local_image', 'native-original']);
    expect(result.current.getMessages('other-session')).toHaveLength(1);
  });

  it('does not reuse one receipt for a later identical send across realtime updates or page refreshes', async () => {
    const { result } = renderHook(() => useSessionStore());
    const second = { ...optimistic, id: 'local_second', timestamp: row('unused', 1).timestamp };
    act(() => {
      result.current.appendRealtime('session', optimistic);
      result.current.appendRealtime('session', original);
      result.current.appendRealtime('session', second);
      result.current.appendRealtime('session', row('progress', 2));
    });
    expect(result.current.getMessages('session').filter(message => message.role === 'user').map(message => message.id)).toEqual(['native-original', 'local_second']);
    page(history, false);
    await act(async () => { await result.current.fetchFromServer('session', { limit: null }); });
    expect(result.current.getMessages('session').filter(message => message.role === 'user').map(message => message.id)).toEqual(['native-original', 'local_second']);
    act(() => result.current.appendRealtime('session', { ...second, id: 'native-second' }));
    expect(result.current.getSessionSlot('session')?.realtimeMessages.some(message => message.id === 'local_second')).toBe(false);
  });

  it('keeps confirmed realtime rows inside the loaded history window while retaining an unconfirmed send', async () => {
    const { result } = renderHook(() => useSessionStore());
    const unconfirmed = { ...optimistic, id: 'local_unconfirmed', content: 'not received yet' };
    act(() => {
      result.current.appendRealtime('session', optimistic);
      result.current.appendRealtime('session', original);
      result.current.appendRealtime('session', unconfirmed);
    });
    page(history.slice(-20), true);
    await act(async () => { await result.current.refreshLatestFromServer('session'); });
    expect(result.current.getMessages('session').filter(message => message.role === 'user')).toEqual([unconfirmed]);
    page(history.slice(0, -20), false);
    await act(async () => { await result.current.fetchMore('session', { limit: 21 }); });
    expect(result.current.getMessages('session').filter(message => message.role === 'user').map(message => message.id)).toEqual(['native-original', 'local_unconfirmed']);
  });
});
