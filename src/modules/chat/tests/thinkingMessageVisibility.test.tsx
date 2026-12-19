import { render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';

import '@/modules/i18n';
import MessageComponent from '@/modules/chat/transcript/MessageComponent';
import { normalizedToChatMessages } from '@/modules/chat/hooks/useChatMessages';
import type { ChatMessage } from '@/shared/types';

const thinking = (content?: string): ChatMessage => ({
  id: 'reasoning', type: 'assistant', isThinking: true,
  content, timestamp: '2026-12-19T04:50:13.184Z',
});

const row = (message: ChatMessage, isThinkingStreaming = false) => (
  <MessageComponent message={message} prevMessage={null} createDiff={() => []}
    provider="codex" showThinking isThinkingStreaming={isThinkingStreaming} />
);

it.each([undefined, '', ' \n\t '])('does not mount an empty thinking row (%j)', content => {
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
    { id: 'reasoning', kind: 'thinking', content: '', provider: 'codex', sessionId: 'session', timestamp: '2026-12-19T04:50:13Z' },
    { id: 'opening', kind: 'text', role: 'assistant', content: '我先检查。', providerMetadata: { phase: 'commentary' }, provider: 'codex', sessionId: 'session', timestamp: '2026-12-19T04:50:15Z' },
  ]);
  expect(messages.map(message => message.content)).toEqual(['检查一下', '我先检查。']);
});
