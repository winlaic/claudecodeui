import { act, renderHook } from '@testing-library/react';
import { expect, it } from 'vitest';

import { useSessionStore } from '@/modules/chat/hooks/useSessionStore';
import { normalizedToChatMessages } from '@/modules/chat/hooks/useChatMessages';
import { getIntrinsicMessageKey } from '@/modules/chat/utils/messageKeys';

it('keeps one mounted reply across stream ticks and completion, while a later turn gets a distinct identity', () => {
  const { result } = renderHook(() => useSessionStore());
  act(() => result.current.updateStreaming('session', 'First', 'codex'));
  const key = getIntrinsicMessageKey(normalizedToChatMessages(result.current.getMessages('session'))[0]);
  act(() => result.current.updateStreaming('session', 'First reply', 'codex'));
  expect(getIntrinsicMessageKey(normalizedToChatMessages(result.current.getMessages('session'))[0])).toBe(key);
  act(() => result.current.finalizeStreaming('session'));
  expect(getIntrinsicMessageKey(normalizedToChatMessages(result.current.getMessages('session'))[0])).toBe(key);
  act(() => result.current.updateStreaming('session', 'Second reply', 'codex'));
  const messages = normalizedToChatMessages(result.current.getMessages('session'));
  expect(messages.map(message => message.content)).toEqual(['First reply', 'Second reply']);
  expect(getIntrinsicMessageKey(messages[1])).not.toBe(key);
});
