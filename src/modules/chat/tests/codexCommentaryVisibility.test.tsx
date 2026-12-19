import { act, renderHook } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

import { normalizedToChatMessages } from '@/modules/chat/hooks/useChatMessages';
import { useSessionStore } from '@/modules/chat/hooks/useSessionStore';
import { getIntrinsicMessageKey } from '@/modules/chat/utils/messageKeys';
import type { NormalizedMessage } from '@/shared/types';

it('keeps the opening commentary visible when streamed fragments become a completed native item', () => {
  vi.useFakeTimers();
  const { result, unmount } = renderHook(() => useSessionStore());
  const base: NormalizedMessage = {
    id: 'opening', nativeItemId: 'opening', sessionId: 'session', threadId: 'thread', turnId: 'turn',
    provider: 'codex', kind: 'text', role: 'assistant', timestamp: '2026-12-19T00:00:00.000Z',
  };
  const read = () => normalizedToChatMessages(result.current.getMessages('session'));
  try {
    act(() => {
      result.current.appendRealtime('session', { ...base, content: '我先检查', itemDelta: true, seq: 1 });
      vi.advanceTimersByTime(60);
    });
    expect(read().map(message => message.content)).toEqual(['我先检查']);
    const renderKey = getIntrinsicMessageKey(read()[0]);
    act(() => {
      result.current.appendRealtime('session', { ...base, content: '项目配置。', itemDelta: true, seq: 2 });
      vi.advanceTimersByTime(60);
    });
    expect(read().map(message => message.content)).toEqual(['我先检查项目配置。']);
    act(() => result.current.appendRealtime('session', {
      ...base, content: '我先检查项目配置。', seq: 3, providerMetadata: { phase: 'commentary' },
    }));
    expect(read().map(message => message.content)).toEqual(['我先检查项目配置。']);
    expect(getIntrinsicMessageKey(read()[0])).toBe(renderKey);
    act(() => result.current.appendRealtime('session', {
      ...base, id: 'answer', nativeItemId: 'answer', content: '检查完成。', seq: 4,
      providerMetadata: { phase: 'final_answer' },
    }));
    expect(read().map(message => message.content)).toEqual(['我先检查项目配置。', '检查完成。']);
    // Hydrated history must display the same completed messages as realtime.
    expect(normalizedToChatMessages(result.current.getMessages('session').map(message => ({ ...message })))
      .map(message => message.content)).toEqual(['我先检查项目配置。', '检查完成。']);
  } finally {
    unmount();
    vi.useRealTimers();
  }
});
