import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';

import SessionNotificationSettings from '@/modules/settings/tabs/SessionNotificationSettings';
import type { NotificationPreferencesState } from '@/shared/types';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key.split('.').pop() }) }));
afterEach(() => { vi.unstubAllGlobals(); });
const preferences: NotificationPreferencesState = { channels: { inApp: false, webPush: false, desktop: false, sound: true }, events: { actionRequired: true, stop: true, error: true }, inAppDurationSeconds: 10 };

test('automatic expansion defaults on and edits only that saved preference', () => {
  const change = vi.fn();
  render(<SessionNotificationSettings preferences={preferences} onChange={change} />);
  const toggle = screen.getByRole('switch', { name: 'autoExpand' });
  expect(toggle.getAttribute('aria-checked')).toBe('true');
  fireEvent.click(toggle);
  expect(change).toHaveBeenCalledWith({ ...preferences, autoExpand: false });
  expect(screen.queryByRole('combobox', { name: 'duration' })).toBeNull();
});

test('system permission is requested by the toggle, never by opening settings', async () => {
  vi.stubGlobal('isSecureContext', true);
  const requestPermission = vi.fn(async () => 'granted');
  vi.stubGlobal('Notification', { permission: 'default', requestPermission });
  const change = vi.fn();
  render(<SessionNotificationSettings preferences={preferences} onChange={change} />);
  expect(requestPermission).not.toHaveBeenCalled();
  await act(async () => { fireEvent.click(screen.getByRole('switch', { name: 'system' })); });
  expect(requestPermission).toHaveBeenCalledTimes(1);
  expect(change).toHaveBeenCalledWith({ ...preferences, channels: { ...preferences.channels, browser: true } });
});

test('denying permission leaves the system channel disabled', async () => {
  vi.stubGlobal('isSecureContext', true);
  vi.stubGlobal('Notification', { permission: 'default', requestPermission: async () => 'denied' });
  const change = vi.fn();
  render(<SessionNotificationSettings preferences={preferences} onChange={change} />);
  await act(async () => { fireEvent.click(screen.getByRole('switch', { name: 'system' })); });
  expect(change).not.toHaveBeenCalled();
  expect(screen.getByText('denied')).toBeTruthy();
});

test('background reception is a child of the system switch and disabling the master clears both choices', () => {
  vi.stubGlobal('isSecureContext', true);
  vi.stubGlobal('Notification', { permission: 'granted' });
  const onEnable = vi.fn(); const onDisable = vi.fn(); const change = vi.fn();
  const value = { ...preferences, channels: { ...preferences.channels, browser: true, webPush: true } };
  render(<SessionNotificationSettings preferences={value} onChange={change} push={{ permission: 'granted', subscribed: true, loading: false, onEnable, onDisable }} />);
  fireEvent.click(screen.getByRole('switch', { name: 'background' }));
  expect(onDisable).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole('switch', { name: 'system' }));
  expect(change).toHaveBeenCalledWith({ ...value, channels: { ...value.channels, browser: false, webPush: false } });
});

test.each(['enable', 'disable'] as const)('a failure to %s background notifications retries the same action only', action => {
  vi.stubGlobal('isSecureContext', true);
  vi.stubGlobal('Notification', { permission: 'granted' });
  const onEnable = vi.fn(); const onDisable = vi.fn();
  const subscribed = action === 'disable';
  const value = { ...preferences, channels: { ...preferences.channels, browser: true, webPush: subscribed } };
  render(<SessionNotificationSettings preferences={value} onChange={vi.fn()} push={{
    permission: 'granted', subscribed, loading: false, error: { action, details: 'Server refused subscription' }, onEnable, onDisable,
  }} />);
  expect(screen.getByRole('alert').textContent).toContain(subscribed ? 'disableFailed' : 'backgroundFailed');
  expect(screen.getByText('Server refused subscription').closest('details')?.open).toBe(false);
  expect(screen.getByRole('switch', { name: 'background' }).getAttribute('aria-checked')).toBe(String(subscribed));
  fireEvent.click(screen.getByRole('button', { name: 'retry' }));
  expect(onEnable).toHaveBeenCalledTimes(subscribed ? 0 : 1);
  expect(onDisable).toHaveBeenCalledTimes(subscribed ? 1 : 0);
});

test('a permission prompt failure can be retried without changing the preference first', async () => {
  vi.stubGlobal('isSecureContext', true);
  const requestPermission = vi.fn().mockRejectedValueOnce(new Error('Prompt failed')).mockResolvedValueOnce('granted');
  vi.stubGlobal('Notification', { permission: 'default', requestPermission });
  const change = vi.fn();
  render(<SessionNotificationSettings preferences={preferences} onChange={change} />);
  await act(async () => { fireEvent.click(screen.getByRole('switch', { name: 'system' })); });
  expect(change).not.toHaveBeenCalled();
  expect(screen.getByRole('alert').textContent).toContain('permissionFailed');
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'retry' })); });
  expect(change).toHaveBeenCalledWith({ ...preferences, channels: { ...preferences.channels, browser: true } });
  expect(screen.queryByRole('alert')).toBeNull();
});

test('desktop settings do not advertise unavailable browser permissions', () => {
  vi.stubGlobal('isSecureContext', false);
  render(<SessionNotificationSettings preferences={preferences} onChange={vi.fn()} isDesktop />);
  expect(screen.queryByText('unsupported')).toBeNull();
});
