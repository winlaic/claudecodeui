import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import { getSystemNotificationPermission, requestSystemNotificationPermission, showSystemNotification } from '@/modules/session-notifications/browserNotifications';
import type { SessionNotificationNotice } from '@/shared/types';

class FakeNotification {
  static permission: NotificationPermission = 'granted';
  static requestPermission = vi.fn(async () => 'granted' as NotificationPermission);
  static created: FakeNotification[] = [];
  onclick: (() => void) | null = null;
  close = vi.fn();
  constructor(public title: string, public options?: NotificationOptions) { FakeNotification.created.push(this); }
}
const notice: SessionNotificationNotice = { id: 'run-id', sessionId: 'session', projectName: 'Project', sessionName: 'Conversation', provider: 'codex', event: 'finished' };
beforeEach(() => {
  vi.stubGlobal('isSecureContext', true);
  vi.stubGlobal('Notification', FakeNotification);
  FakeNotification.permission = 'granted';
  FakeNotification.created = [];
  FakeNotification.requestPermission.mockClear();
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); Reflect.deleteProperty(navigator, 'serviceWorker'); });

test('reading capability does not request permission', () => {
  FakeNotification.permission = 'default';
  expect(getSystemNotificationPermission()).toBe('default');
  expect(FakeNotification.requestPermission).not.toHaveBeenCalled();
});

test('permission is requested only explicitly and denial is respected', async () => {
  FakeNotification.permission = 'default';
  expect(await requestSystemNotificationPermission()).toBe('granted');
  expect(FakeNotification.requestPermission).toHaveBeenCalledTimes(1);
  FakeNotification.permission = 'denied';
  expect(await requestSystemNotificationPermission()).toBe('denied');
  const close = await showSystemNotification(notice, 'Agent finished', vi.fn());
  close();
  expect(FakeNotification.created).toHaveLength(0);
});

test('constructor fallback preserves title, two body lines and click target', async () => {
  const open = vi.fn();
  vi.spyOn(window, 'focus').mockImplementation(() => {});
  const close = await showSystemNotification(notice, 'Agent finished', open);
  const notification = FakeNotification.created[0];
  expect(notification.title).toBe('Project');
  expect(notification.options?.body).toBe('Conversation\nAgent finished');
  expect(notification.options?.tag).toBe('cloudcli:run-id');
  notification.onclick?.();
  expect(open).toHaveBeenCalledTimes(1);
  close();
  expect(notification.close).toHaveBeenCalled();
});

test('service-worker delivery supports mobile browsers and stores the canonical click route', async () => {
  const notifications = [{ close: vi.fn(), data: { noticeId: notice.id } }];
  const registration = { showNotification: vi.fn(async () => {}), getNotifications: vi.fn(async () => notifications) };
  Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: { getRegistration: vi.fn(async () => registration) } });
  const close = await showSystemNotification(notice, 'Agent finished', vi.fn());
  expect(registration.showNotification).toHaveBeenCalledWith('Project', expect.objectContaining({ body: 'Conversation\nAgent finished', data: expect.objectContaining({ sessionId: 'session', provider: 'codex' }) }));
  expect(FakeNotification.created).toHaveLength(0);
  close();
  await Promise.resolve();
  expect(registration.getNotifications).toHaveBeenCalledWith({ tag: 'cloudcli:run-id' });
  expect(notifications[0].close).toHaveBeenCalled();
});

test('long Unicode conversation names remain one body line with an ellipsis', async () => {
  await showSystemNotification({ ...notice, sessionName: '😀'.repeat(200) }, 'Agent finished', vi.fn());
  const lines = FakeNotification.created[0].options!.body!.split('\n');
  expect(lines).toHaveLength(2);
  expect(Array.from(lines[0])).toHaveLength(100);
  expect(lines[0].endsWith('…')).toBe(true);
});

test('an older notice timeout cannot close a newer notice in the same system group', async () => {
  const latest = { data: { noticeId: 'later-run' }, close: vi.fn() };
  const registration = { showNotification: vi.fn(async () => {}), getNotifications: vi.fn(async () => [latest]) };
  Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: { getRegistration: vi.fn(async () => registration) } });
  const close = await showSystemNotification(notice, 'Agent finished', vi.fn());
  close();
  await Promise.resolve();
  expect(latest.close).not.toHaveBeenCalled();
});

test('an active worker owns foreground delivery instead of a second direct showNotification call', async () => {
  class Channel {
    port1 = { onmessage: null as ((event: { data: unknown }) => void) | null, close: vi.fn() };
    port2 = { close: vi.fn(), postMessage: (data: unknown) => { this.port1.onmessage?.({ data }); } };
  }
  vi.stubGlobal('MessageChannel', Channel);
  const postMessage = vi.fn((_message: unknown, ports: Array<{ postMessage: (value: unknown) => void }>) => ports[0].postMessage({ success: true }));
  const registration = { active: { postMessage }, showNotification: vi.fn(), getNotifications: vi.fn(async () => []) };
  Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: { getRegistration: vi.fn(async () => registration) } });
  await showSystemNotification(notice, 'Agent finished', vi.fn());
  expect(registration.showNotification).not.toHaveBeenCalled();
  expect(postMessage.mock.calls[0][0]).toEqual(expect.objectContaining({ type: 'notification:show', payload: expect.objectContaining({ data: expect.objectContaining({ notice }) }) }));
});

function stalledWorker(existing: unknown[] = [], post?: () => void) {
  const channels: Array<{ port1: { onmessage: ((event: { data: unknown }) => void) | null; onmessageerror: (() => void) | null; close: ReturnType<typeof vi.fn> }; port2: { close: ReturnType<typeof vi.fn> } }> = [];
  vi.stubGlobal('MessageChannel', class {
    port1 = { onmessage: null, onmessageerror: null, close: vi.fn() };
    port2 = { close: vi.fn() };
    constructor() { channels.push(this); }
  });
  const registration = { active: { postMessage: vi.fn(() => post?.()) }, showNotification: vi.fn(async () => {}), getNotifications: vi.fn(async () => existing) };
  Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: { getRegistration: vi.fn(async () => registration) } });
  return { registration, channels };
}

test('a missing worker acknowledgement falls back to the registration instead of losing every subsequent notice', async () => {
  vi.useFakeTimers();
  const { registration } = stalledWorker();
  for (const id of ['after-drop-1', 'after-drop-2']) {
    const pending = showSystemNotification({ ...notice, id }, 'Agent finished', vi.fn()).then(value => value, error => error);
    await vi.advanceTimersByTimeAsync(6000);
    const outcome = await pending;
    console.log(JSON.stringify({ event: 'worker-ack-timeout', id, error: outcome instanceof Error ? outcome.message : null, fallbackCalls: registration.showNotification.mock.calls.length }));
    expect(outcome).not.toBeInstanceOf(Error);
  }
  expect(registration.showNotification).toHaveBeenCalledTimes(2);
  expect(FakeNotification.created).toHaveLength(0);
  vi.useRealTimers();
});

test('a worker error falls back only if that occurrence has not already been shown', async () => {
  const { registration, channels } = stalledWorker();
  const pending = showSystemNotification(notice, 'Agent finished', vi.fn());
  await vi.waitFor(() => expect(channels).toHaveLength(1));
  channels[0].port1.onmessage?.({ data: { success: false, error: 'Worker storage unavailable' } });
  await expect(pending).resolves.toBeTypeOf('function');
  expect(registration.getNotifications).toHaveBeenCalledWith({ tag: 'cloudcli:run-id' });
  expect(registration.showNotification).toHaveBeenCalledTimes(1);
});

test('an acknowledgement lost after display does not create a duplicate system notification', async () => {
  vi.useFakeTimers();
  const existing = { close: vi.fn(), data: { noticeId: notice.id } };
  const { registration } = stalledWorker([existing]);
  const pending = showSystemNotification(notice, 'Agent finished', vi.fn()).then(value => value, error => error);
  await vi.advanceTimersByTimeAsync(6000);
  const close = await pending;
  expect(close).toBeTypeOf('function');
  expect(registration.showNotification).not.toHaveBeenCalled();
  close(); await Promise.resolve(); expect(existing.close).toHaveBeenCalled();
  vi.useRealTimers();
});

test('a replaced worker throwing on postMessage releases its ports and timeout before fallback', async () => {
  vi.useFakeTimers();
  const { registration, channels } = stalledWorker([], () => { throw new Error('Worker became redundant'); });
  const outcome = await showSystemNotification(notice, 'Agent finished', vi.fn()).then(value => value, error => error);
  expect(outcome).toBeTypeOf('function'); expect(registration.showNotification).toHaveBeenCalledTimes(1);
  expect(channels[0].port1.close).toHaveBeenCalled(); expect(vi.getTimerCount()).toBe(0);
  vi.useRealTimers();
});

test('a registration display failure is still reported instead of claiming delivery succeeded', async () => {
  const { registration, channels } = stalledWorker();
  registration.showNotification.mockRejectedValue(new Error('System notification permission was revoked'));
  const pending = showSystemNotification(notice, 'Agent finished', vi.fn());
  const rejected = expect(pending).rejects.toThrow('System notification permission was revoked');
  await vi.waitFor(() => expect(channels).toHaveLength(1));
  channels[0].port1.onmessage?.({ data: { success: false, error: 'Worker unavailable' } });
  await rejected;
});
