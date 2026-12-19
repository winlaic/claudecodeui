import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';

import SessionNotificationSettings from '@/modules/settings/tabs/SessionNotificationSettings';
import type { NotificationPreferencesState } from '@/shared/types';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key.split('.').pop() }) }));
afterEach(() => { vi.unstubAllGlobals(); });
const preferences: NotificationPreferencesState = { channels: { inApp: false, webPush: false, desktop: false, sound: true }, events: { actionRequired: true, stop: true, error: true }, inAppDurationSeconds: 10 };

test('the in-page switch edits the notification draft without changing other channels', () => {
  const change = vi.fn();
  render(<SessionNotificationSettings preferences={preferences} onChange={change} />);
  fireEvent.click(screen.getByRole('switch', { name: 'inApp' }));
  expect(change).toHaveBeenCalledWith({ ...preferences, channels: { ...preferences.channels, inApp: true } });
});

test('the in-page card duration can be set to persistent or a timed dismissal', () => {
  const change = vi.fn();
  render(<SessionNotificationSettings preferences={preferences} onChange={change} />);
  fireEvent.change(screen.getByRole('combobox', { name: 'duration' }), { target: { value: '0' } });
  expect(change).toHaveBeenCalledWith({ ...preferences, inAppDurationSeconds: 0 });
  fireEvent.change(screen.getByRole('combobox', { name: 'duration' }), { target: { value: '30' } });
  expect(change).toHaveBeenLastCalledWith({ ...preferences, inAppDurationSeconds: 30 });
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

test('a subscription failure remains visible and never makes the background switch active', () => {
  vi.stubGlobal('isSecureContext', true); vi.stubGlobal('Notification', { permission: 'granted' });
  render(<SessionNotificationSettings preferences={{ ...preferences, channels: { ...preferences.channels, browser: true } }} onChange={vi.fn()} push={{ permission: 'granted', subscribed: false, loading: false, error: 'Server refused subscription', onEnable: vi.fn(), onDisable: vi.fn() }} />);
  expect(screen.getByRole('alert').textContent).toContain('Server refused subscription');
  expect(screen.getByRole('switch', { name: 'background' }).getAttribute('aria-checked')).toBe('false');
});
