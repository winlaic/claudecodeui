import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import { useWebPush } from '@/modules/settings/hooks/useWebPush';

const api = vi.hoisted(() => ({ vapidPublicKey: vi.fn(), subscribe: vi.fn(), unsubscribe: vi.fn() }));
vi.mock('@/shared/api', () => ({ api: { settings: { push: api } } }));
const subscription = { endpoint: 'https://push.example.test', toJSON: () => ({ endpoint: 'https://push.example.test', keys: { auth: 'auth', p256dh: 'key' } }), unsubscribe: vi.fn(async () => true) };
const registration = { pushManager: { getSubscription: vi.fn(async () => null as unknown), subscribe: vi.fn(async () => subscription) } };
beforeEach(() => {
  vi.clearAllMocks(); vi.stubGlobal('isSecureContext', true); vi.stubGlobal('PushManager', class {});
  vi.stubGlobal('Notification', { permission: 'granted', requestPermission: vi.fn(async () => 'granted') });
  Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: { ready: Promise.resolve(registration) } });
  registration.pushManager.getSubscription.mockResolvedValue(null);
  api.vapidPublicKey.mockResolvedValue({ ok: true, json: async () => ({ publicKey: 'AQID' }) });
  api.subscribe.mockResolvedValue({ ok: true, json: async () => ({ success: true }) });
});
afterEach(() => { vi.unstubAllGlobals(); Reflect.deleteProperty(navigator, 'serviceWorker'); });
test('browser permission denial returns false without registering or enabling push', async () => {
  vi.stubGlobal('Notification', { permission: 'default', requestPermission: async () => 'denied' });
  const { result } = renderHook(() => useWebPush()); let success;
  await act(async () => { success = await result.current.subscribe(); });
  expect(success).toBe(false); expect(api.subscribe).not.toHaveBeenCalled(); expect(result.current.isSubscribed).toBe(false);
});
test('server failure rolls back a newly allocated browser subscription and reports the error', async () => {
  api.subscribe.mockResolvedValue({ ok: false }); const { result } = renderHook(() => useWebPush()); let success;
  await act(async () => { success = await result.current.subscribe(); });
  expect(success).toBe(false); expect(subscription.unsubscribe).toHaveBeenCalledTimes(1); expect(result.current.isSubscribed).toBe(false); expect(result.current.error).toContain('server');
});
test('an existing browser subscription is reused and only server success reports enabled', async () => {
  registration.pushManager.getSubscription.mockResolvedValue(subscription);
  const { result } = renderHook(() => useWebPush()); let success;
  await act(async () => { success = await result.current.subscribe(); });
  expect(success).toBe(true); expect(registration.pushManager.subscribe).not.toHaveBeenCalled(); expect(api.subscribe).toHaveBeenCalledTimes(1);
});
