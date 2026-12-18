import fs from 'node:fs';

import { expect, test } from '@playwright/test';
import type { BrowserContext, Page } from '@playwright/test';

const prefix = process.env.CLOUDCLI_TEST_PREFIX ?? '';
const legacyWorker = `self.notificationTestProtocol = 'legacy'; self.addEventListener('install', () => self.skipWaiting()); self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));`;

const workerDisplayBoundary = `self.notificationTestProtocol = 'current'; self.registration.showNotification = async (title, options) => { for (const client of await self.clients.matchAll({ type: 'window', includeUncontrolled: true })) client.postMessage({ type: 'test:system-display', title, options }); }; self.registration.getNotifications = async () => [];`;

test.beforeEach(async ({ page, request, context }) => {
  const credentials = { username: 'codex-e2e', password: 'local-browser-fixture-password' };
  let account = await (await request.post(`${prefix}/api/auth/login`, { data: credentials })).json();
  if (!account.success) account = await (await request.post(`${prefix}/api/auth/register`, { data: credentials })).json();
  const headers = { Authorization: `Bearer ${account.token}` };
  await request.post(`${prefix}/api/user/complete-onboarding`, { headers });
  await request.put(`${prefix}/api/settings/notification-preferences`, { headers, data: { channels: { inApp: true, browser: true, webPush: false, desktop: false, sound: false }, events: { actionRequired: true, stop: true, error: true } } });
  await context.addInitScript(token => {
    localStorage.setItem('auth-token', token);
    // Headless Chromium denies OS notifications; keep the real worker/MessageChannel and replace only the system display boundary.
    Object.defineProperty(Notification, 'permission', { configurable: true, get: () => 'granted' });
    type Display = { title: string; body: string; data: unknown; tag: string; source: 'registration' | 'worker'; close: () => void };
    const displays: Display[] = [];
    const add = (title: string, options: NotificationOptions, source: Display['source']) => {
      const display: Display = { title, body: options.body ?? '', data: options.data, tag: options.tag ?? '', source,
        close: () => { const index = displays.indexOf(display); if (index >= 0) displays.splice(index, 1); } };
      displays.push(display);
    };
    ServiceWorkerRegistration.prototype.showNotification = async function (title, options = {}) { add(title, options, 'registration'); };
    ServiceWorkerRegistration.prototype.getNotifications = async function (options = {}) { return displays.filter(item => !options.tag || item.tag === options.tag) as unknown as Notification[]; };
    navigator.serviceWorker.addEventListener('message', event => { if (event.data?.type === 'test:system-display') add(event.data.title, event.data.options, 'worker'); });
    const sockets: WebSocket[] = [];
    (window as unknown as { deliverySockets: WebSocket[] }).deliverySockets = sockets;
    const NativeSocket = window.WebSocket;
    window.WebSocket = class extends NativeSocket {
      constructor(url: string | URL, protocols?: string | string[]) { super(url, protocols); sockets.push(this); }
    };
  }, account.token);
  await page.route('https://fonts.googleapis.com/**', route => route.fulfill({ contentType: 'text/css', body: '' }));
});
async function open(page: Page) {
  await page.goto(`${prefix}/session/e2e-main`);
  await expect(page.locator('[data-slot="composer-text-input"]')).toBeVisible();
  await expect.poll(() => page.evaluate(() => (window as unknown as { deliverySockets: WebSocket[] }).deliverySockets.some(socket => socket.readyState === WebSocket.OPEN))).toBe(true);
  expect(await page.evaluate(() => Notification.permission)).toBe('granted');
  await page.evaluate(async () => { await navigator.serviceWorker.ready; });
}
async function emit(page: Page, id: string) {
  await page.evaluate(id => {
    const notice = { id, sessionId: 'e2e-main', provider: 'codex', projectName: 'Delivery project', sessionName: 'Delivery conversation', event: 'finished' };
    const sockets = (window as unknown as { deliverySockets: WebSocket[] }).deliverySockets;
    sockets.filter(socket => socket.readyState === WebSocket.OPEN).forEach(socket => socket.dispatchEvent(new MessageEvent('message', { data: JSON.stringify({ kind: 'session_notification', notice }) })));
  }, id);
}
async function hasNotification(page: Page, id: string) {
  return page.evaluate(async id => (await (await navigator.serviceWorker.ready).getNotifications({ tag: `cloudcli:${id}` })).map(item => ({ title: item.title, body: item.body, data: item.data, tag: item.tag, source: (item as unknown as { source: string }).source })), id);
}
async function reconnect(page: Page, context: BrowserContext) {
  await context.setOffline(true); expect(await page.evaluate(() => navigator.onLine)).toBe(false);
  await context.setOffline(false);
  await expect.poll(() => page.evaluate(() => (window as unknown as { deliverySockets: WebSocket[] }).deliverySockets.some(socket => socket.readyState === WebSocket.OPEN))).toBe(true);
}

test('an older active worker without the message protocol still delivers after repeated network changes', async ({ page, context }) => {
  await context.route(`**${prefix}/sw.js`, route => route.fulfill({ contentType: 'application/javascript', body: legacyWorker }));
  await open(page);
  await expect.poll(() => context.serviceWorkers()[0]?.evaluate(() => (self as unknown as { notificationTestProtocol?: string }).notificationTestProtocol)).toBe('legacy');
  // Probe the replaced OS display boundary; the worker registration and communication stay native.
  await page.evaluate(async () => {
    const registration = await navigator.serviceWorker.ready;
    await registration.showNotification('Registration probe', { tag: 'delivery-probe', silent: true });
    for (const item of await registration.getNotifications({ tag: 'delivery-probe' })) item.close();
  });
  for (const id of ['legacy-after-network-1', 'legacy-after-network-2']) {
    await reconnect(page, context); await emit(page, id);
    await expect.poll(() => hasNotification(page, id), { timeout: 12_000 }).toHaveLength(1);
    const notification = (await hasNotification(page, id))[0];
    expect(notification.source).toBe('registration'); expect(notification.title).toBe('Delivery project'); expect(notification.body).toContain('Delivery conversation'); expect(notification.data.sessionId).toBe('e2e-main');
    console.log(JSON.stringify({ event: 'legacy-worker-registration-fallback', id, notification }));
  }
  await expect(page.locator('.session-notifications .session-notification-card')).toHaveCount(0);
});

test('a normal worker resumes after termination and network changes without duplicate notifications', async ({ page, context }) => {
  await context.route(`**${prefix}/sw.js`, route => route.fulfill({ contentType: 'application/javascript', body: workerDisplayBoundary + fs.readFileSync('public/sw.js', 'utf8') }));
  await open(page);
  await expect.poll(() => context.serviceWorkers()[0]?.evaluate(() => (self as unknown as { notificationTestProtocol?: string }).notificationTestProtocol)).toBe('current');
  await emit(page, 'before-worker-stop');
  await expect.poll(() => hasNotification(page, 'before-worker-stop'), { timeout: 10_000 }).toHaveLength(1);
  const debuggerSession = await context.newCDPSession(page);
  await debuggerSession.send('ServiceWorker.enable'); await debuggerSession.send('ServiceWorker.stopAllWorkers');
  await reconnect(page, context); await emit(page, 'after-worker-stop');
  await expect.poll(() => hasNotification(page, 'after-worker-stop'), { timeout: 10_000 }).toHaveLength(1);
  expect((await hasNotification(page, 'after-worker-stop'))[0].source).toBe('worker');
  await emit(page, 'after-worker-stop'); expect(await hasNotification(page, 'after-worker-stop')).toHaveLength(1);
  console.log(JSON.stringify({ event: 'worker-restart-delivery', notification: (await hasNotification(page, 'after-worker-stop'))[0] }));
  await debuggerSession.detach();
});
