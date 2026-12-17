import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';

import SessionNotificationSettings from '@/modules/settings/tabs/SessionNotificationSettings';
import type { NotificationPreferencesState } from '@/shared/types';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key.split('.').pop() }) }));
afterEach(() => { vi.unstubAllGlobals(); });
const preferences: NotificationPreferencesState = { channels: { inApp: false, webPush: false, desktop: false, sound: true }, events: { actionRequired: true, stop: true, error: true } };

test('the in-page switch edits the notification draft without changing other channels', () => {
  const change = vi.fn();
  render(<SessionNotificationSettings preferences={preferences} onChange={change} />);
  fireEvent.click(screen.getByRole('switch', { name: 'inApp' }));
  expect(change).toHaveBeenCalledWith({ ...preferences, channels: { ...preferences.channels, inApp: true } });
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
