import { useEffect } from 'react';
import { act, cleanup, render, screen } from '@testing-library/react';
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
async function mount(preferences = prefs(), delayed?: Promise<unknown>) {
  mocks.preferences.mockReturnValue(delayed ?? Promise.resolve({ ok: true, json: async () => ({ success: true, preferences }) }));
  const listeners = new Set<(event: ServerEvent) => void>();
  const subscribe = (listener: (event: ServerEvent) => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
  let actions: ReturnType<typeof useOptionalSessionNotificationActions>;
  function Child() { const value = useOptionalSessionNotificationActions(); useEffect(() => { actions = value; }, [value]); return <div>Workspace</div>; }
  const onOpen = vi.fn();
  render(<SessionNotificationsProvider subscribe={subscribe} onOpen={onOpen}><Child /></SessionNotificationsProvider>);
  await act(async () => {});
  return { onOpen,
    update: async (value: NotificationPreferencesState) => { await act(async () => { actions!.updatePreferences(value); }); },
    emit: async (value: ServerEvent) => { await act(async () => { listeners.forEach(listener => listener(value)); }); },
  };
}


test('automatic expansion defaults on and saved opt-out is respected', async () => {
  expect(normalizeNotificationPreferences().autoExpand).toBe(true);
  expect(normalizeNotificationPreferences({ autoExpand: false }).autoExpand).toBe(false);
  const app = await mount(prefs(true));
  await app.emit(notice());
  expect(screen.queryAllByRole('listitem')).toHaveLength(0);
});
test('native delivery remains independent of the selected conversation and the removed popup channel', async () => {
  const native = vi.spyOn(browserNotifications, 'showSystemNotification').mockResolvedValue(() => {});
  const app = await mount(prefs(false, true));
  await app.emit(notice()); await app.emit(notice()); await app.emit(notice('s2', 'second'));
  expect(native).toHaveBeenCalledTimes(2);
  expect(screen.queryAllByRole('listitem')).toHaveLength(0);
});
test('native notifications wait for preferences and ignore replayed transcript/control events', async () => {
  const native = vi.spyOn(browserNotifications, 'showSystemNotification').mockResolvedValue(() => {});
  let finish!: (value: unknown) => void;
  const app = await mount(prefs(), new Promise(resolve => { finish = resolve; }));
  await app.emit(notice()); expect(native).not.toHaveBeenCalled();
  await act(async () => finish({ ok: true, json: async () => ({ success: true, preferences: prefs(false, true) }) }));
  expect(native).toHaveBeenCalledTimes(1);
  for (const kind of ['complete', 'async_question', 'permission_request', 'chat_subscribed']) await app.emit({ kind });
  expect(native).toHaveBeenCalledTimes(1);
});
test('event filters and disabling native delivery still close operating system notifications', async () => {
  const close = vi.fn();
  const native = vi.spyOn(browserNotifications, 'showSystemNotification').mockResolvedValue(close);
  const app = await mount({ ...prefs(false, true), events: { actionRequired: false, stop: false, error: true } });
  for (const event of ['question', 'finished', 'stopped', 'failed'] as const) await app.emit(notice('s1', event, event));
  expect(native).toHaveBeenCalledTimes(1);
  await app.update(prefs());
  expect(close).toHaveBeenCalledTimes(1);
});
