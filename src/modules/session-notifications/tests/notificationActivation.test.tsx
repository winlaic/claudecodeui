import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import { NotificationTray, SessionNotificationsProvider } from '@/modules/session-notifications';
import { useNotificationActivation } from '@/modules/session-notifications/hooks/useNotificationActivation';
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
async function mount() {
  const open = vi.fn();
  const view = render(<SessionNotificationsProvider subscribe={subscribe} onOpen={open}>
    <NotificationTray>{action => <button data-notification-trigger data-count={action.count} onClick={action.onToggle}>Notices</button>}</NotificationTray>
  </SessionNotificationsProvider>);
  await waitFor(() => expect(view.container.querySelectorAll('.session-notification-card')).toHaveLength(2));
  return { ...view, open };
}

test('reading results coalesces repeated input and never consumes a later notification', async () => {
  const { result } = renderHook(() => useNotificationActivation(vi.fn()));
  let release!: () => void;
  requests.remove.mockImplementationOnce(() => new Promise(resolve => { release = () => resolve({ ok: true }); }));
  result.current.trackResults([record(101), { ...record(100), provider: 'claude' },
    { ...record(99), event: 'stopped' }, { ...record(98), event: 'question' }]);
  result.current.readResults('same-session', 'codex');
  result.current.readResults('same-session', 'codex');
  await waitFor(() => expect(requests.remove).toHaveBeenCalledExactlyOnceWith(101));
  result.current.trackResults([record(102)]);
  await act(async () => release());
  expect(requests.remove).toHaveBeenCalledTimes(1);
  result.current.readResults('same-session', 'codex');
  await waitFor(() => expect(requests.remove).toHaveBeenLastCalledWith(102));
  expect(requests.remove).toHaveBeenCalledTimes(2);
});

test('an interaction can read older results without including newer arrivals during pagination', async () => {
  const { result } = renderHook(() => useNotificationActivation(vi.fn()));
  let release!: () => void;
  requests.history.mockImplementationOnce(() => new Promise(resolve => {
    release = () => resolve({ ok: true, json: async () => ({ data: { notifications: [record(99)] } }) });
  }));
  result.current.trackResults([{ ...record(100), sessionId: 'other' }], true, 100);
  result.current.readResults('same-session', 'codex');
  // A history refresh replaces the head while the previous page is outstanding.
  result.current.trackResults([record(101)], true);
  await act(async () => release());
  expect(requests.history).toHaveBeenCalledExactlyOnceWith(100);
  expect(requests.remove).toHaveBeenCalledExactlyOnceWith(99);
  result.current.readResults('same-session', 'codex');
  await waitFor(() => expect(requests.remove).toHaveBeenLastCalledWith(101));
  expect(requests.remove).toHaveBeenCalledTimes(2);
});

test('opening a center card clears it while other notices for the same session remain', async () => {
  const view = await mount();
  fireEvent.click(screen.getByRole('button', { name: 'Project · Conversation 101 · finished' }));
  await waitFor(() => expect(requests.remove).toHaveBeenCalledExactlyOnceWith(101));
  expect(view.open).toHaveBeenCalledWith(record(101));
  if (screen.queryByRole('button', { name: 'Notices' })?.getAttribute('aria-expanded') === 'false') fireEvent.click(screen.getByRole('button', { name: 'Notices' }));
  await waitFor(() => expect(view.container.querySelectorAll('.session-notification-card')).toHaveLength(1));
  expect(records.map(item => item.sequence)).toEqual([102]);
});

test('activation updates the tray and badge without an echo and ignores a stale history response', async () => {
  const view = await mount();
  const stale = [...records];
  let finish!: () => void;
  requests.history.mockImplementationOnce(() => new Promise(resolve => {
    finish = () => resolve({ ok: true, json: async () => ({ data: { notifications: stale, total: 2 } }) });
  }));
  await act(async () => emit({ kind: 'notification_history_changed' }));
  requests.remove.mockResolvedValueOnce({ ok: true });
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Project · Conversation 101 · finished' })));
  expect(view.container.querySelector('[data-notification-id="run-101"]')).toBeNull();
  expect(view.container.querySelector('[data-notification-id="run-102"]')).not.toBeNull();
  await act(async () => finish());
  expect(screen.getAllByRole('listitem')).toHaveLength(1);
  expect(screen.getByRole('button', { name: 'Notices' }).getAttribute('data-count')).toBe('1');
  expect(requests.remove).toHaveBeenCalledExactlyOnceWith(101);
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
  const view = await mount();
  fireEvent.click(screen.getByRole('button', { name: 'Project · Conversation 102 · finished' }));
  expect(view.open).toHaveBeenCalledWith(record(102));
  await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('clearFailed'));
  expect(records).toHaveLength(2);
});

test('the tray starts expanded, stays open while working and never renders empty content or a clear-all action', async () => {
  const view = await mount();
  expect(screen.queryByRole('button', { name: 'clearAll' })).toBeNull();
  const outside = document.createElement('button'); document.body.append(outside);
  fireEvent.pointerDown(outside); fireEvent.click(outside);
  expect(screen.getAllByRole('listitem')).toHaveLength(2);
  expect(requests.remove).not.toHaveBeenCalled();
  records = [];
  await act(async () => emit({ kind: 'notification_history_changed' }));
  await waitFor(() => expect(screen.queryAllByRole('listitem')).toHaveLength(0));
  await waitFor(() => expect(screen.queryByRole('region')).toBeNull());
  expect(view.container.textContent).not.toContain('empty');
  outside.remove();
});

test('a manual collapse lasts until remount, and saved automatic expansion off starts collapsed', async () => {
  const view = await mount();
  fireEvent.click(screen.getByRole('button', { name: 'Notices' }));
  await waitFor(() => expect(screen.queryByRole('region')).toBeNull());
  await act(async () => emit({ kind: 'session_notification', notice: record(103) }));
  expect(screen.queryByRole('region')).toBeNull();
  view.unmount();
  const next = await mount();
  expect(screen.getAllByRole('listitem')).toHaveLength(2);
  next.unmount();
  requests.preferences.mockResolvedValue({ ok: true, json: async () => ({ success: true, preferences: { autoExpand: false } }) });
  render(<SessionNotificationsProvider subscribe={subscribe} onOpen={vi.fn()}>
    <NotificationTray>{action => <button data-notification-trigger onClick={action.onToggle}>Notices</button>}</NotificationTray>
  </SessionNotificationsProvider>);
  await act(async () => {});
  expect(screen.queryByRole('region')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Notices' }));
  await waitFor(() => expect(screen.getAllByRole('listitem')).toHaveLength(2));
});

test('a fresh notice enters from the right in the unified tray, without a second popup', async () => {
  await mount();
  records.unshift({ ...record(103), event: 'question' });
  await act(async () => emit({ kind: 'session_notification', notice: records[0] }));
  await waitFor(() => expect(screen.getAllByRole('listitem')).toHaveLength(3));
  expect(document.querySelector('[data-notification-id="run-103"]')?.classList.contains('is-transient')).toBe(true);
  expect(document.querySelector('.session-notifications')).toBeNull();
});

for (const autoExpand of [true, false]) test(`an empty tray can be toggled and controls the next notification (autoExpand=${autoExpand})`, async () => {
  records = [];
  requests.preferences.mockResolvedValue({ ok: true, json: async () => ({ success: true, preferences: { autoExpand } }) });
  render(<SessionNotificationsProvider subscribe={subscribe} onOpen={vi.fn()}>
    <NotificationTray>{action => <button data-notification-trigger aria-pressed={action.open} onClick={action.onToggle}>Notices</button>}</NotificationTray>
  </SessionNotificationsProvider>);
  await act(async () => {});
  const bell = screen.getByRole('button', { name: 'Notices' });
  expect(bell.getAttribute('aria-pressed')).toBe(String(autoExpand));
  fireEvent.click(bell);
  expect(bell.getAttribute('aria-pressed')).toBe(String(!autoExpand));
  expect(screen.queryByRole('region')).toBeNull();
  if (autoExpand) fireEvent.click(bell);
  expect(bell.getAttribute('aria-pressed')).toBe('true');
  records = [record(103)];
  await act(async () => emit({ kind: 'session_notification', notice: records[0] }));
  await waitFor(() => expect(screen.getAllByRole('listitem')).toHaveLength(1));
  records = [];
  await act(async () => emit({ kind: 'notification_history_changed' }));
  await waitFor(() => expect(screen.queryByRole('region')).toBeNull());
  expect(bell.getAttribute('aria-pressed')).toBe('true');
  fireEvent.click(bell);
  records = [record(104)];
  await act(async () => emit({ kind: 'session_notification', notice: records[0] }));
  expect(bell.getAttribute('aria-pressed')).toBe('false');
  expect(screen.queryByRole('region')).toBeNull();
  fireEvent.click(bell);
  await waitFor(() => expect(screen.getAllByRole('listitem')).toHaveLength(1));
});
