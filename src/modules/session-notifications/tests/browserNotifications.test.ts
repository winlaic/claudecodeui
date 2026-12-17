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
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); Reflect.deleteProperty(navigator, 'serviceWorker'); });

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
    port2 = { postMessage: (data: unknown) => { this.port1.onmessage?.({ data }); } };
  }
  vi.stubGlobal('MessageChannel', Channel);
  const postMessage = vi.fn((_message: unknown, ports: Array<{ postMessage: (value: unknown) => void }>) => ports[0].postMessage({ success: true }));
  const registration = { active: { postMessage }, showNotification: vi.fn(), getNotifications: vi.fn(async () => []) };
  Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: { getRegistration: vi.fn(async () => registration) } });
  await showSystemNotification(notice, 'Agent finished', vi.fn());
  expect(registration.showNotification).not.toHaveBeenCalled();
  expect(postMessage.mock.calls[0][0]).toEqual(expect.objectContaining({ type: 'notification:show', payload: expect.objectContaining({ data: expect.objectContaining({ notice }) }) }));
});
