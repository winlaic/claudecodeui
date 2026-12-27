import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import { NotificationTray, SessionNotificationsProvider } from '@/modules/session-notifications';
import * as browserNotifications from '@/modules/session-notifications/browserNotifications';
import type { ServerEvent, SessionNotificationRecord } from '@/shared/types';

const requests = vi.hoisted(() => ({ preferences: vi.fn(), history: vi.fn(), remove: vi.fn() }));
vi.mock('@/shared/api', () => ({ api: { settings: { notificationPreferences: requests.preferences }, notifications: requests } }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key.split('.').pop(), i18n: { resolvedLanguage: 'en-US' } }) }));
const record = (sequence: number): SessionNotificationRecord => ({ id: `run-${sequence}`, sequence, createdAt: '2026-12-18T04:00:00.000Z',
  sessionId: 'same-session', provider: 'codex', projectName: 'Project', sessionName: `Conversation ${sequence}`, event: 'finished' });
const listeners = new Set<(event: ServerEvent) => void>();
let records: SessionNotificationRecord[];
const subscribe = (listener: (event: ServerEvent) => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
const emit = (event: ServerEvent) => listeners.forEach(listener => listener(event));
beforeEach(() => {
  records = [record(102), record(101)];
  requests.preferences.mockResolvedValue({ ok: true, json: async () => ({ success: true, preferences: {
    channels: { inApp: true, browser: false }, events: { actionRequired: true, stop: true, error: true },
  } }) });
  requests.history.mockImplementation(async () => ({ ok: true, json: async () => ({ data: { notifications: [...records], hasMore: false } }) }));
  requests.remove.mockImplementation(async (sequence: number) => {
    records = records.filter(item => item.sequence !== sequence);
    emit({ kind: 'notification_history_changed' });
    return { ok: true };
  });
});
afterEach(() => {
  cleanup(); listeners.clear(); vi.resetAllMocks(); vi.restoreAllMocks();
  Reflect.deleteProperty(navigator, 'serviceWorker');
  window.history.replaceState(null, '', '/');
});
async function mount(activeSessionId: string | null = null) {
  const open = vi.fn();
  const view = render(<SessionNotificationsProvider activeSessionId={activeSessionId} subscribe={subscribe} onOpen={open}>
    <NotificationTray>{action => <button data-notification-trigger onClick={action.onToggle}>Notices</button>}</NotificationTray>
  </SessionNotificationsProvider>);
  fireEvent.click(screen.getByRole('button', { name: 'Notices' }));
  await waitFor(() => expect(view.container.querySelectorAll('.session-notification-card')).toHaveLength(2));
  return { ...view, open };
}

test('opening a popup removes only that occurrence from durable history and the center', async () => {
  const view = await mount();
  fireEvent.click(screen.getByRole('button', { name: 'Notices' }));
  await act(async () => { for (const notice of records) emit({ kind: 'session_notification', notice }); });
  const popup = document.querySelector('.session-notifications') as HTMLElement;
  fireEvent.click(within(popup).getByRole('button', { name: 'Project · Conversation 102 · finished' }));
  await waitFor(() => expect(requests.remove).toHaveBeenCalledExactlyOnceWith(102));
  expect(view.open).toHaveBeenCalledWith(record(102));
  if (screen.queryByRole('button', { name: 'Notices' })?.getAttribute('aria-expanded') === 'false') fireEvent.click(screen.getByRole('button', { name: 'Notices' }));
  await waitFor(() => expect(view.container.querySelectorAll('.session-notification-card')).toHaveLength(1));
  expect(records.map(item => item.sequence)).toEqual([101]);
  view.unmount();
  const remount = render(<NotificationTray>{action => <button data-notification-trigger onClick={action.onToggle}>Notices</button>}</NotificationTray>);
  fireEvent.click(screen.getByRole('button', { name: 'Notices' }));
  await waitFor(() => expect(remount.container.querySelectorAll('.session-notification-card')).toHaveLength(1));
  expect(remount.container.textContent).toContain('Conversation 101');
});

test('opening a center card clears it while other notices for the same session remain', async () => {
  const view = await mount('same-session');
  fireEvent.click(screen.getByRole('button', { name: 'Project · Conversation 101 · finished' }));
  await waitFor(() => expect(requests.remove).toHaveBeenCalledExactlyOnceWith(101));
  expect(view.open).toHaveBeenCalledWith(record(101));
  if (screen.queryByRole('button', { name: 'Notices' })?.getAttribute('aria-expanded') === 'false') fireEvent.click(screen.getByRole('button', { name: 'Notices' }));
  await waitFor(() => expect(view.container.querySelectorAll('.session-notification-card')).toHaveLength(1));
  expect(records.map(item => item.sequence)).toEqual([102]);
});

test('the direct browser notification callback consumes the same durable occurrence', async () => {
  const show = vi.spyOn(browserNotifications, 'showSystemNotification').mockResolvedValue(() => {});
  requests.preferences.mockResolvedValue({ ok: true, json: async () => ({ success: true, preferences: {
    channels: { browser: true }, events: { stop: true },
  } }) });
  const view = await mount();
  await act(async () => emit({ kind: 'session_notification', notice: record(102) }));
  await waitFor(() => expect(show).toHaveBeenCalledTimes(1));
  await act(async () => show.mock.calls[0][2]());
  expect(requests.remove).toHaveBeenCalledExactlyOnceWith(102);
  expect(view.open).toHaveBeenCalledWith(record(102));
});

test('worker clicks remove the matching occurrence and ignore unrelated worker messages', async () => {
  const worker = new EventTarget();
  Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: worker });
  await mount();
  await act(async () => worker.dispatchEvent(new MessageEvent('message', { data: { type: 'unrelated', notificationSequence: 101 } })));
  expect(requests.remove).not.toHaveBeenCalled();
  await act(async () => worker.dispatchEvent(new MessageEvent('message', { data: {
    type: 'notification:navigate', sessionId: 'same-session', noticeId: 'run-102', notificationSequence: 102,
  } })));
  expect(requests.remove).toHaveBeenCalledExactlyOnceWith(102);
  expect(records.map(item => item.sequence)).toEqual([101]);
});

test('a system notification opening a new window consumes its deep-linked occurrence', async () => {
  window.history.replaceState(null, '', '/session/same-session?notification=102');
  render(<SessionNotificationsProvider subscribe={subscribe} onOpen={vi.fn()}>Workspace</SessionNotificationsProvider>);
  await waitFor(() => expect(requests.remove).toHaveBeenCalledExactlyOnceWith(102));
  expect(records.map(item => item.sequence)).toEqual([101]);
});

test('a failed deletion keeps the durable record and reports feedback without blocking navigation', async () => {
  requests.remove.mockResolvedValue({ ok: false });
  const view = await mount('same-session');
  fireEvent.click(screen.getByRole('button', { name: 'Project · Conversation 102 · finished' }));
  expect(view.open).toHaveBeenCalledWith(record(102));
  await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('clearFailed'));
  expect(records).toHaveLength(2);
});
