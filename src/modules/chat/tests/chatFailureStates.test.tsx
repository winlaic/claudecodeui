import { act, render, renderHook, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { i18n } from '@/modules/i18n';
import { api } from '@/shared/api';
import { useScheduledMessages } from '@/modules/chat/composer/useScheduledMessages';
import { useVoiceInput } from '@/modules/chat/hooks/useVoiceInput';
import { ToolRenderer } from '@/modules/chat/tools/ToolRenderer';
import { requestSessionHistoryPage } from '@/modules/chat/utils/sessionHistoryReader';

const badGateway = () => new Response('<html>Bad Gateway</html>', { status: 502 });
const pending = { id: 'p1', content: 'Later', status: 'pending' };

afterEach(async () => {
  vi.restoreAllMocks();
  await i18n.changeLanguage('en');
});

it('keeps the history HTTP status without exposing the gateway document', async () => {
  vi.spyOn(api.providers, 'sessionMessages').mockResolvedValue(badGateway());
  await expect(requestSessionHistoryPage('A', { limit: 10 })).rejects.toMatchObject({ status: 502, message: 'HTTP 502' });
});

it('preserves the scheduled list across a failed refresh and only retries reads', async () => {
  const list = vi.spyOn(api.scheduledMessages, 'list').mockImplementation(async () => Response.json({ data: [pending] }));
  const cancel = vi.spyOn(api.scheduledMessages, 'cancel').mockResolvedValue(badGateway());
  const create = vi.spyOn(api.scheduledMessages, 'create').mockResolvedValue(badGateway());
  const { result, rerender } = renderHook((session: string) => useScheduledMessages(session), { initialProps: 'A' });
  await waitFor(() => expect(result.current.scheduledMessages).toHaveLength(1));
  list.mockResolvedValueOnce(Response.json({ error: 'Failed' }, { status: 503 }));
  await act(async () => { await result.current.refresh(); });
  expect(result.current.scheduledMessages).toHaveLength(1);
  expect(result.current.failure?.action).toBe('load');
  await act(async () => { await result.current.cancel('p1'); });
  expect(result.current.failure?.action).toBe('cancel');
  await act(async () => { await result.current.refresh(); });
  expect(result.current.failure).toBeNull();
  await act(async () => {
    expect(await result.current.schedule({ content: 'Draft', scheduledFor: new Date(Date.now() + 60_000) })).toBe(false);
  });
  expect(result.current.failure?.action).toBe('create');
  expect(cancel).toHaveBeenCalledTimes(1);
  expect(create).toHaveBeenCalledTimes(1);
  rerender('B');
  expect(result.current.failure).toBeNull();
  await act(async () => {});
});

it('reports a denied microphone permission in the current language', async () => {
  await i18n.changeLanguage('zh-CN');
  const previous = Object.getOwnPropertyDescriptor(navigator, 'mediaDevices');
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: {
    getUserMedia: vi.fn().mockRejectedValue(new DOMException('denied', 'NotAllowedError')),
  } });
  try {
    const onError = vi.fn();
    const { result } = renderHook(() => useVoiceInput(vi.fn(), onError));
    await act(async () => result.current.toggle());
    expect(onError.mock.calls[0]?.[0]).toMatch(/麦克风/);
  } finally {
    if (previous) Object.defineProperty(navigator, 'mediaDevices', previous);
    else Reflect.deleteProperty(navigator, 'mediaDevices');
  }
});

it.each([
  ['permission request timed out', '审批超时'],
  ['permission request cancelled', '已取消'],
  ['tool disallowed by settings', '设置已禁用'],
  ['user denied tool use', '已拒绝'],
])('localizes the distinct tool outcome %s', async (content, label) => {
  await i18n.changeLanguage('zh-CN');
  const view = render(<ToolRenderer toolName="Bash" toolInput={{ command: 'ls' }} toolResult={{ content, isError: true }} mode="input" />);
  expect(view.container.textContent).toContain(label);
});
