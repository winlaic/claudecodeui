import { act, renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { useSessionStore } from '@/modules/chat/hooks/useSessionStore';
import type { NormalizedMessage } from '@/shared/types';

function message(id: string, content: string, role: 'assistant' | 'user' = 'assistant'): NormalizedMessage {
  return { id, sessionId: 'session', provider: 'codex', kind: 'text', role, content, timestamp: '2026-12-05T00:00:00Z' };
}

describe('native item snapshots in realtime history', () => {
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
