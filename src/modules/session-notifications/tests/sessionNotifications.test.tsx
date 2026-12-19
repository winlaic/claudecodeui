import { useEffect } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';

import { SessionNotificationsProvider, useOptionalSessionNotificationActions } from '@/modules/session-notifications';
import * as browserNotifications from '@/modules/session-notifications/browserNotifications';
import { normalizeNotificationPreferences } from '@/shared/utils';
import type { NotificationPreferencesState, ServerEvent, SessionNotificationNotice } from '@/shared/types';

const mocks = vi.hoisted(() => ({ preferences: vi.fn() }));
vi.mock('@/shared/api', () => ({ api: { settings: { notificationPreferences: mocks.preferences } } }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key.split('.').pop() }) }));
const prefs = (inApp = false, browser = false): NotificationPreferencesState => ({ channels: { inApp, browser, webPush: false, desktop: false, sound: true }, events: { actionRequired: true, stop: true, error: true }, inAppDurationSeconds: 10 });
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); });
const notice = (sessionId = 's1', id = 'run1', event: SessionNotificationNotice['event'] = 'finished'): ServerEvent => ({
  kind: 'session_notification', sessionId, notice: { id, sessionId, provider: 'codex', projectName: sessionId === 's1' ? 'Project A' : 'Project B', sessionName: 'Conversation', event },
});
async function mount(preferences = prefs(), delayed?: Promise<unknown>, activeSessionId: string | null = null) {
  mocks.preferences.mockReturnValue(delayed ?? Promise.resolve({ ok: true, json: async () => ({ success: true, preferences }) }));
  const listeners = new Set<(event: ServerEvent) => void>();
  const subscribe = (listener: (event: ServerEvent) => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
  let actions: ReturnType<typeof useOptionalSessionNotificationActions>;
  function Child() { const value = useOptionalSessionNotificationActions(); useEffect(() => { actions = value; }, [value]); return <div>Workspace</div>; }
  const onOpen = vi.fn();
  render(<SessionNotificationsProvider activeSessionId={activeSessionId} subscribe={subscribe} onOpen={onOpen}><Child /></SessionNotificationsProvider>);
  await act(async () => {});
  return { onOpen,
    update: async (value: NotificationPreferencesState) => { await act(async () => { actions!.updatePreferences(value); }); },
    emit: async (value: ServerEvent) => { await act(async () => { listeners.forEach(listener => listener(value)); }); },
  };
}

test('new channels default off while an existing background opt-in remains enabled', async () => {
  expect(normalizeNotificationPreferences().channels.browser).toBe(false);
  expect(normalizeNotificationPreferences({ channels: { ...prefs().channels, browser: undefined, webPush: true } }).channels.browser).toBe(true);
  const app = await mount(); await app.emit(notice()); expect(screen.queryAllByRole('listitem')).toHaveLength(0);
});
test('distinct sessions stack using the server metadata and the same occurrence is deduplicated', async () => {
  const app = await mount(prefs(true));
  await app.emit(notice()); await app.emit(notice()); await app.emit(notice('s2', 'run2')); await app.emit(notice('s2', 'question', 'question'));
  expect(screen.getAllByRole('listitem')).toHaveLength(3);
  fireEvent.click(screen.getByRole('button', { name: 'Project B · Conversation · finished' }));
  expect(app.onOpen).toHaveBeenCalledWith(expect.objectContaining({ sessionId: 's2', projectName: 'Project B' }));
});
test('two rapid runs of one session remain separate cards', async () => {
  const app = await mount(prefs(true)); await app.emit(notice()); await app.emit(notice('s1', 'next-run'));
  expect(screen.getAllByRole('listitem')).toHaveLength(2);
});
test('all transcript, permission replay and history control events are ignored', async () => {
  const app = await mount(prefs(true));
  for (const kind of ['complete', 'async_question', 'permission_request', 'chat_subscribed', 'session_completed', 'session_questioned']) await app.emit({ kind, sessionId: 's1', id: 'old', notificationId: 'old', requestId: 'old' });
  expect(screen.queryAllByRole('listitem')).toHaveLength(0);
});
test('each of the three event filters governs its corresponding card types', async () => {
  const app = await mount({ ...prefs(true), events: { actionRequired: false, stop: false, error: true } });
  for (const event of ['question', 'finished', 'stopped', 'failed'] as const) await app.emit(notice('s1', event, event));
  expect(screen.getAllByRole('listitem')).toHaveLength(1); expect(screen.getByRole('listitem').textContent).toContain('failed');
});
test('manual stops and failures have distinct labels and icons', async () => {
  const app = await mount(prefs(true)); await app.emit(notice('s1', 'stop', 'stopped')); await app.emit(notice('s2', 'failure', 'failed'));
  expect(document.querySelector('.session-notification-icon.stopped')).toBeTruthy(); expect(document.querySelector('.session-notification-icon.failed')).toBeTruthy();
});
test('closing does not navigate and cards expire independently after ten seconds', async () => {
  vi.useFakeTimers(); const app = await mount(prefs(true)); await app.emit(notice());
  fireEvent.click(screen.getByRole('button', { name: 'close' })); await act(async () => { vi.advanceTimersByTime(240); });
  expect(app.onOpen).not.toHaveBeenCalled(); expect(screen.queryAllByRole('listitem')).toHaveLength(0);
  await app.emit(notice('s2', 'run2')); await act(async () => { vi.advanceTimersByTime(9999); }); expect(screen.getAllByRole('listitem')).toHaveLength(1);
  await act(async () => { vi.advanceTimersByTime(1); });
  await act(async () => { vi.advanceTimersByTime(240); }); expect(screen.queryAllByRole('listitem')).toHaveLength(0);
});
test('saved preference changes apply immediately and disabling clears cards', async () => {
  const app = await mount(); await app.update(prefs(true)); await app.emit(notice()); expect(screen.getAllByRole('listitem')).toHaveLength(1);
  await app.update(prefs()); expect(screen.queryAllByRole('listitem')).toHaveLength(0);
});
test('an early live event waits for initial saved preferences', async () => {
  let resolve!: (value: unknown) => void; const app = await mount(prefs(), new Promise(done => { resolve = done; }));
  await app.emit(notice()); expect(screen.queryAllByRole('listitem')).toHaveLength(0);
  await act(async () => resolve({ ok: true, json: async () => ({ success: true, preferences: prefs(true) }) }));
  expect(screen.getAllByRole('listitem')).toHaveLength(1);
});

test('hover pauses the lifetime, and leaving starts a complete new ten-second interval', async () => {
  vi.useFakeTimers(); const app = await mount(prefs(true)); await app.emit(notice());
  await act(async () => { vi.advanceTimersByTime(9000); });
  fireEvent.mouseEnter(screen.getByRole('listitem'));
  await act(async () => { vi.advanceTimersByTime(30_000); });
  expect(screen.getByRole('listitem').classList.contains('is-closing')).toBe(false);
  fireEvent.mouseLeave(screen.getByRole('listitem'));
  await act(async () => { vi.advanceTimersByTime(9999); });
  expect(screen.getByRole('listitem').classList.contains('is-closing')).toBe(false);
  await act(async () => { vi.advanceTimersByTime(1); });
  expect(screen.getByRole('listitem').classList.contains('is-closing')).toBe(true);
});

test('persistent in-page cards stay open until opened or dismissed', async () => {
  vi.useFakeTimers(); const app = await mount({ ...prefs(true), inAppDurationSeconds: 0 }); await app.emit(notice());
  await act(async () => { vi.advanceTimersByTime(10 * 60_000); });
  expect(screen.getByRole('listitem').classList.contains('is-closing')).toBe(false);
  fireEvent.click(screen.getByRole('button', { name: 'close' }));
  await act(async () => { vi.advanceTimersByTime(240); });
  expect(screen.queryAllByRole('listitem')).toHaveLength(0);
});

test.each([5, 30] as const)('in-page cards use the configured %s second lifetime', async duration => {
  vi.useFakeTimers(); const app = await mount({ ...prefs(true), inAppDurationSeconds: duration }); await app.emit(notice());
  await act(async () => { vi.advanceTimersByTime(duration * 1_000 - 1); });
  expect(screen.getByRole('listitem').classList.contains('is-closing')).toBe(false);
  await act(async () => { vi.advanceTimersByTime(1); });
  expect(screen.getByRole('listitem').classList.contains('is-closing')).toBe(true);
});

test('changing the saved lifetime updates visible cards', async () => {
  vi.useFakeTimers(); const app = await mount(prefs(true)); await app.emit(notice());
  await app.update({ ...prefs(true), inAppDurationSeconds: 0 });
  await act(async () => { vi.advanceTimersByTime(60_000); });
  expect(screen.getByRole('listitem').classList.contains('is-closing')).toBe(false);
  await app.update({ ...prefs(true), inAppDurationSeconds: 5 });
  await act(async () => { vi.advanceTimersByTime(5_000); });
  expect(screen.getByRole('listitem').classList.contains('is-closing')).toBe(true);
});

test('a focused viewed conversation suppresses only its own popup', async () => {
  vi.spyOn(document, 'hasFocus').mockReturnValue(true);
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
  mocks.preferences.mockResolvedValue({ ok: true, json: async () => ({ success: true, preferences: prefs(true) }) });
  let receive: ((event: ServerEvent) => void) | undefined;
  const subscribe = (listener: (event: ServerEvent) => void) => { receive = listener; return () => {}; };
  render(<SessionNotificationsProvider activeSessionId="s1" subscribe={subscribe} onOpen={vi.fn()}>Workspace</SessionNotificationsProvider>);
  await act(async () => {});
  await act(async () => { receive?.(notice()); });
  expect(screen.queryAllByRole('listitem')).toHaveLength(0);
  await act(async () => { receive?.(notice('s2', 'different')); });
  expect(screen.getAllByRole('listitem')).toHaveLength(1);
});

test('focus suppression leaves system delivery enabled and opening a notified session hides its popup', async () => {
  vi.spyOn(document, 'hasFocus').mockReturnValue(true);
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
  const native = vi.spyOn(browserNotifications, 'showSystemNotification').mockResolvedValue(() => {});
  mocks.preferences.mockResolvedValue({ ok: true, json: async () => ({ success: true, preferences: prefs(true, true) }) });
  let receive: ((event: ServerEvent) => void) | undefined;
  const subscribe = (listener: (event: ServerEvent) => void) => { receive = listener; return () => {}; };
  const open = vi.fn();
  const view = render(<SessionNotificationsProvider activeSessionId="s1" subscribe={subscribe} onOpen={open}>Workspace</SessionNotificationsProvider>);
  await act(async () => {});
  await act(async () => receive?.(notice()));
  expect(screen.queryAllByRole('listitem')).toHaveLength(0); expect(native).toHaveBeenCalledTimes(1);
  await act(async () => receive?.(notice('s2', 'other')));
  expect(screen.getAllByRole('listitem')).toHaveLength(1); expect(native).toHaveBeenCalledTimes(2);
  view.rerender(<SessionNotificationsProvider activeSessionId="s2" subscribe={subscribe} onOpen={open}>Workspace</SessionNotificationsProvider>);
  expect(screen.queryAllByRole('listitem')).toHaveLength(0); expect(native).toHaveBeenCalledTimes(2);
});

test('new popups appear above existing notifications', async () => {
  const app = await mount(prefs(true));
  await app.emit(notice('s1', 'older', 'finished'));
  await app.emit(notice('s2', 'newer', 'question'));
  expect(screen.getAllByRole('listitem').map(node => node.querySelector('.session-notification-project')?.textContent)).toEqual(['Project B', 'Project A']);
});

test('a visible selected conversation suppresses all its popup types even when the browser window loses focus', async () => {
  vi.spyOn(document, 'hasFocus').mockReturnValue(false);
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
  const native = vi.spyOn(browserNotifications, 'showSystemNotification').mockResolvedValue(() => {});
  const app = await mount(prefs(true, true), undefined, 's1');
  for (const event of ['finished', 'question', 'stopped', 'failed'] as const) await app.emit(notice('s1', event, event));
  expect(screen.queryAllByRole('listitem')).toHaveLength(0);
  expect(native).toHaveBeenCalledTimes(4);
  await app.emit(notice('s2', 'other'));
  expect(screen.getAllByRole('listitem')).toHaveLength(1);
});

test('the selected conversation has no popup while its browser tab is hidden, and system delivery stays enabled', async () => {
  vi.spyOn(document, 'hasFocus').mockReturnValue(false);
  const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
  const native = vi.spyOn(browserNotifications, 'showSystemNotification').mockResolvedValue(() => {});
  const app = await mount(prefs(true, true), undefined, 's1');
  for (const event of ['finished', 'question', 'stopped', 'failed'] as const) await app.emit(notice('s1', event, event));
  expect(screen.queryAllByRole('listitem')).toHaveLength(0);
  expect(native).toHaveBeenCalledTimes(4);
  await app.emit(notice('s2', 'other')); expect(screen.getAllByRole('listitem')).toHaveLength(1);
  visibility.mockReturnValue('visible'); fireEvent(document, new Event('visibilitychange')); fireEvent(window, new Event('focus'));
  expect(screen.getAllByRole('listitem')).toHaveLength(1);
  expect(screen.getByRole('listitem').textContent).toContain('Project B');
});

test('switching from another conversation dismisses its existing popup even in a hidden browser tab', async () => {
  vi.spyOn(document, 'hasFocus').mockReturnValue(false);
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
  const native = vi.spyOn(browserNotifications, 'showSystemNotification').mockResolvedValue(() => {});
  mocks.preferences.mockResolvedValue({ ok: true, json: async () => ({ success: true, preferences: prefs(true, true) }) });
  let receive: ((event: ServerEvent) => void) | undefined;
  const subscribe = (listener: (event: ServerEvent) => void) => { receive = listener; return () => {}; };
  const onOpen = vi.fn();
  const view = render(<SessionNotificationsProvider activeSessionId="s2" subscribe={subscribe} onOpen={onOpen}>Workspace</SessionNotificationsProvider>);
  await act(async () => {}); await act(async () => receive?.(notice()));
  expect(screen.getAllByRole('listitem')).toHaveLength(1); expect(native).toHaveBeenCalledTimes(1);
  view.rerender(<SessionNotificationsProvider activeSessionId="s1" subscribe={subscribe} onOpen={onOpen}>Workspace</SessionNotificationsProvider>);
  expect(screen.queryAllByRole('listitem')).toHaveLength(0); expect(native).toHaveBeenCalledTimes(1);
});
