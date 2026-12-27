import { expect, test } from '@playwright/test';

const prefix = process.env.CLOUDCLI_TEST_PREFIX ?? '';
test('viewing, focusing and typing in the selected conversation do not mark notifications read', async ({ page, request, context }) => {
  const credentials = { username: 'codex-e2e', password: 'local-browser-fixture-password' };
  let account = await (await request.post(`${prefix}/api/auth/login`, { data: credentials })).json();
  if (!account.success) account = await (await request.post(`${prefix}/api/auth/register`, { data: credentials })).json();
  const headers = { Authorization: `Bearer ${account.token}` };
  await request.post(`${prefix}/api/user/complete-onboarding`, { headers });
  await request.put(`${prefix}/api/settings/notification-preferences`, { headers, data: { channels: { inApp: true, browser: false, webPush: false, desktop: false, sound: false }, events: { actionRequired: true, stop: true, error: true } } });
  await context.addInitScript(token => {
    localStorage.setItem('auth-token', token);
    const NativeSocket = window.WebSocket;
    const sockets: WebSocket[] = [];
    (window as unknown as { notificationFocusSockets: WebSocket[] }).notificationFocusSockets = sockets;
    window.WebSocket = class extends NativeSocket {
      constructor(url: string | URL, protocols?: string | string[]) { super(url, protocols); sockets.push(this); }
    };
  }, account.token);
  await page.route('https://fonts.googleapis.com/**', route => route.fulfill({ contentType: 'text/css', body: '' }));
  const records: Array<Record<string, unknown>> = [];
  let deletions = 0;
  await page.route('**/api/notifications/history**', route => {
    if (route.request().method() === 'DELETE') { deletions++; return route.fulfill({ json: { success: true } }); }
    return route.fulfill({ json: { data: { notifications: records, total: records.length, hasMore: false } } });
  });
  await page.goto(`${prefix}/session/e2e-main`);
  const input = page.locator('[data-slot="composer-text-input"]'); await expect(input).toBeVisible(); await input.click();
  await expect.poll(() => page.evaluate(() => (window as unknown as { notificationFocusSockets: WebSocket[] }).notificationFocusSockets.some(socket => socket.readyState === WebSocket.OPEN))).toBe(true);
  // Headless Chrome does not model OS window focus; control this browser API while keeping the real document and chat mounted.
  await page.evaluate(() => Object.defineProperty(document, 'hasFocus', { configurable: true, value: () => false }));
  const emit = async (id: string, sessionId = 'e2e-main', event = 'finished') => {
    const notice = { id, sequence: records.length + 1, sessionId, event, projectName: sessionId === 'e2e-main' ? 'Current project' : 'Other project', sessionName: 'Conversation' };
    records.unshift(notice);
    await page.evaluate(notice => {
      const sockets = (window as unknown as { notificationFocusSockets: WebSocket[] }).notificationFocusSockets;
      sockets.filter(socket => socket.readyState === WebSocket.OPEN).forEach(socket => socket.dispatchEvent(new MessageEvent('message', { data: JSON.stringify({ kind: 'session_notification', notice }) })));
    }, notice);
  };
  for (const event of ['finished', 'question', 'stopped', 'failed']) await emit(`current-${event}`, 'e2e-main', event);
  await emit('other', 'another-conversation');
  const cards = page.locator('.notification-tray .session-notification-card');
  await expect(cards).toHaveCount(5);
  await page.evaluate(() => Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' }));
  await emit('hidden-current', 'e2e-main', 'question'); await expect(cards).toHaveCount(6);
  await page.evaluate(() => { Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' }); document.dispatchEvent(new Event('visibilitychange')); window.dispatchEvent(new Event('focus')); });
  await input.fill('A draft that has not been sent');
  await expect(cards).toHaveCount(6);
  expect(deletions).toBe(0);
  await expect(page.locator('.session-notifications')).toHaveCount(0);
});
