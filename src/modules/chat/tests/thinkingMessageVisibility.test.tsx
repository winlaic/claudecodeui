import { act, render, renderHook, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

import '@/modules/i18n';
import MessageComponent from '@/modules/chat/transcript/MessageComponent';
import { normalizedToChatMessages } from '@/modules/chat/hooks/useChatMessages';
import { useSessionStore } from '@/modules/chat/hooks/useSessionStore';
import type { ChatMessage, NormalizedMessage } from '@/shared/types';

const thinking = (content?: string): ChatMessage => ({
  id: 'reasoning', type: 'assistant', isThinking: true,
  content, timestamp: '2026-12-19T04:50:13.184Z',
});

const row = (message: ChatMessage, isThinkingStreaming = false) => (
  <MessageComponent message={message} prevMessage={null} createDiff={() => []}
    provider="codex" showThinking isThinkingStreaming={isThinkingStreaming} />
);

it.each([undefined, '', ' \n\t ', '\u200b'.repeat(27), '\u200c\u200d\u2060\ufe0f'])('does not mount an empty thinking row (%j)', content => {
  const { container } = render(row(thinking(content), true));
  expect(container.firstChild === null).toBe(true);
});

it('removes the entire thought row when a completed item has no content', () => {
  const { container, rerender } = render(row(thinking('**Checking clean state**'), true));
  expect(screen.getByText('Checking clean state').tagName).toBe('STRONG');
  expect(container.querySelector('.lucide-brain') !== null).toBe(true);
  rerender(row(thinking('')));
  expect(container.firstChild === null).toBe(true);
});

it('keeps Markdown summaries visible when thinking stops', () => {
  const { container, rerender } = render(row(thinking('**Checking clean state**'), true));
  expect(container.querySelector('[class*="animate-shimmer"]') !== null).toBe(true);
  rerender(row(thinking('**Checking clean state**')));
  expect(screen.getByText('Checking clean state').tagName).toBe('STRONG');
  expect(container.querySelector('[class*="animate-shimmer"]')).toBeNull();
});

it('projects no empty thought between the prompt and opening commentary after history hydration', () => {
  const messages = normalizedToChatMessages([
    { id: 'user', kind: 'text', role: 'user', content: '检查一下', provider: 'codex', sessionId: 'session', timestamp: '2026-12-19T04:50:06Z' },
    { id: 'reasoning', kind: 'thinking', content: '\u200b'.repeat(27), provider: 'codex', sessionId: 'session', timestamp: '2026-12-19T04:50:13Z' },
    { id: 'opening', kind: 'text', role: 'assistant', content: '我先检查。', providerMetadata: { phase: 'commentary' }, provider: 'codex', sessionId: 'session', timestamp: '2026-12-19T04:50:15Z' },
  ]);
  expect(messages.map(message => message.content)).toEqual(['检查一下', '我先检查。']);
});

it('keeps invisible streamed reasoning out of the transcript, including replay, without removing real summary text', () => {
  vi.useFakeTimers();
  const { result, unmount } = renderHook(() => useSessionStore());
  const base: NormalizedMessage = {
    id: 'rs_init', nativeItemId: 'rs_init', sessionId: 'invisible-reasoning', threadId: 'thread', turnId: 'turn',
    provider: 'codex', kind: 'thinking', timestamp: '2026-12-19T05:26:38.938Z',
  };
  const read = () => normalizedToChatMessages(result.current.getMessages(base.sessionId));
  try {
    // Actual browser payload: 27 U+200B characters in the initial reasoning.
    act(() => {
      result.current.appendRealtime(base.sessionId, { ...base, content: '\u200b'.repeat(27), itemDelta: true, seq: 1 });
      vi.advanceTimersByTime(60);
    });
    expect(read()).toHaveLength(0);
    expect(normalizedToChatMessages(result.current.getMessages(base.sessionId).map(message => ({ ...message })))).toHaveLength(0);
    const summary = '**检查 👩‍💻**\u200b';
    act(() => {
      result.current.appendRealtime(base.sessionId, { ...base, content: summary, itemDelta: true, seq: 2 });
      vi.advanceTimersByTime(60);
    });
    // Visibility checks must not strip joiners or mutate provider content.
    expect(read().map(message => message.content)).toEqual(['\u200b'.repeat(27) + summary]);
    act(() => result.current.appendRealtime(base.sessionId, { ...base, content: summary, seq: 3 }));
    expect(read().map(message => message.content)).toEqual([summary]);
  } finally {
    unmount();
    vi.useRealTimers();
  }
});
