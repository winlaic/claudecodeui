import { act, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { useSessionStore } from '@/modules/chat/hooks/useSessionStore';
import type { NormalizedMessage } from '@/shared/types';

function message(id: string, content: string, role: 'assistant' | 'user' = 'assistant'): NormalizedMessage {
  return { id, sessionId: 'session', provider: 'codex', kind: 'text', role, content, timestamp: '2026-12-05T00:00:00Z' };
}

describe('native item snapshots in realtime history', () => {
  it('keeps main-thread rows visible when a child observer repeats the same native item', () => {
    const { result } = renderHook(() => useSessionStore());
    const input = { ...message('input', 'Next', 'user'), threadId: 'main', turnId: 'second', nativeItemId: 'user-item' };
    const answer = { ...message('answer', 'Working'), threadId: 'main', turnId: 'second', nativeItemId: 'answer', itemDelta: true };
    const child = { ...message('child-answer', 'Report'), threadId: 'child', turnId: 'work', nativeItemId: 'child-answer', parentToolUseId: 'spawn' };
    act(() => {
      const send = (row: NormalizedMessage) => result.current.appendRealtime('session', row);
      send(input);
      send({ ...input, parentToolUseId: 'spawn' });
      send(answer);
      send({ ...answer, parentToolUseId: 'spawn' });
      send(child);
    });
    expect(result.current.getMessages('session').map(row => [row.content, row.parentToolUseId])).toEqual([
      ['Next', undefined], ['Working', undefined], ['Report', 'spawn'],
    ]);
  });

  it('rejects frames with unusable IDs before subsequent user and assistant rows reconcile', () => {
    const { result } = renderHook(() => useSessionStore());
    act(() => {
      result.current.setActiveSession('session');
      for (const id of [undefined, 42, ' ']) {
        result.current.appendRealtime('session', { ...message('unused', 'invalid'), id } as NormalizedMessage);
      }
      result.current.appendRealtime('session', message('local_input', 'accepted', 'user'));
      result.current.appendRealtime('session', message('input', 'accepted', 'user'));
      result.current.appendRealtime('session', message('reply', 'answer'));
    });
    expect(result.current.getMessages('session').map(row => row.id)).toEqual(['input', 'reply']);
  });

  it('replaces a confirmed local user echo by its native client identity without waiting for a history fetch', () => {
    const { result } = renderHook(() => useSessionStore());
    act(() => {
      result.current.setActiveSession('session');
      result.current.appendRealtime('session', message('local_input', 'accepted', 'user'));
      result.current.appendRealtime('session', message('input', 'accepted', 'user'));
    });
    expect(result.current.getMessages('session').map(row => row.id)).toEqual(['input']);
  });
  it('updates streaming text and repeated user receipts in place, preserving distinct messages and sessions', () => {
    const { result } = renderHook(() => useSessionStore());
    act(() => {
      result.current.setActiveSession('session');
      result.current.appendRealtime('session', message('user', 'supplement', 'user'));
      result.current.appendRealtime('session', message('assistant', 'partial'));
      result.current.appendRealtime('session', message('user', 'supplement', 'user'));
      result.current.appendRealtime('session', message('assistant', 'complete text'));
      result.current.appendRealtime('session', message('other-user', 'supplement', 'user'));
      result.current.appendRealtime('another-session', message('assistant', 'another thread'));
    });
    expect(result.current.getMessages('session').map(({ id, content }) => ({ id, content }))).toEqual([
      { id: 'user', content: 'supplement' }, { id: 'assistant', content: 'complete text' }, { id: 'other-user', content: 'supplement' },
    ]);
    expect(result.current.getMessages('another-session')[0].content).toBe('another thread');
  });
});

it('batches interleaved native fragments, ignores duplicate seq and replaces on replay and completion', () => {
  vi.useFakeTimers();
  const { result, unmount } = renderHook(() => useSessionStore());
  try {
    const send = (row: NormalizedMessage) => result.current.appendRealtime('session', row);
    const delta = (id: string, content: string, seq: number) => ({ ...message(id, content), itemDelta: true, nativeItemId: id, turnId: 'a', seq });
    act(() => {
      send(delta('one', 'hel', 1));
      send(delta('two', 'second', 2));
      send(delta('one', 'lo', 3));
      send(delta('one', 'lo', 3));
      vi.advanceTimersByTime(60);
    });
    expect(result.current.getMessages('session').map(row => row.content)).toEqual(['hello', 'second']);
    act(() => {
      send({ ...delta('one', 'hello replay', 4), itemDelta: undefined });
      send(delta('one', '!', 5));
      send({ ...delta('two', 'final', 6), itemDelta: undefined });
      vi.advanceTimersByTime(60);
    });
    expect(result.current.getMessages('session').map(row => row.content)).toEqual(['hello replay!', 'final']);
  } finally { unmount(); vi.useRealTimers(); }
});
