import { expect, test } from '@playwright/test';

const prefix = process.env.CLOUDCLI_TEST_PREFIX ?? '';
test('the selected conversation suppresses popups even in a background browser tab', async ({ page, request, context }) => {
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
  await page.goto(`${prefix}/session/e2e-main`);
  const input = page.locator('[data-slot="composer-text-input"]'); await expect(input).toBeVisible(); await input.click();
  await expect.poll(() => page.evaluate(() => (window as unknown as { notificationFocusSockets: WebSocket[] }).notificationFocusSockets.some(socket => socket.readyState === WebSocket.OPEN))).toBe(true);
  // Headless Chrome does not model OS window focus; control this browser API while keeping the real document and chat mounted.
  await page.evaluate(() => Object.defineProperty(document, 'hasFocus', { configurable: true, value: () => false }));
  const emit = async (id: string, sessionId = 'e2e-main', event = 'finished') => {
    await page.evaluate(notice => {
      const sockets = (window as unknown as { notificationFocusSockets: WebSocket[] }).notificationFocusSockets;
      sockets.filter(socket => socket.readyState === WebSocket.OPEN).forEach(socket => socket.dispatchEvent(new MessageEvent('message', { data: JSON.stringify({ kind: 'session_notification', notice }) })));
    }, { id, sessionId, event, projectName: sessionId === 'e2e-main' ? 'Current project' : 'Other project', sessionName: 'Conversation' });
  };
  for (const event of ['finished', 'question', 'stopped', 'failed']) await emit(`current-${event}`, 'e2e-main', event);
  await emit('other', 'another-conversation');
  const cards = page.locator('.session-notifications .session-notification-card'); await expect(cards).toHaveCount(1);
  await expect(cards).toContainText('Other project');
  const state = () => page.evaluate(() => ({ focused: document.hasFocus(), visibility: document.visibilityState,
    inputSelected: document.activeElement?.getAttribute('data-slot') === 'composer-text-input', popups: document.querySelectorAll('.session-notifications .session-notification-card').length }));
  console.log(JSON.stringify({ event: 'visible-chat-window-unfocused', simulatedWindowFocus: true, ...(await state()) }));
  await page.evaluate(() => Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' }));
  await emit('hidden-current'); await expect(cards).toHaveCount(1); await expect(cards).toContainText('Other project');
  await page.evaluate(() => { Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' }); document.dispatchEvent(new Event('visibilitychange')); });
  await expect(cards).toHaveCount(1); await expect(cards).toContainText('Other project');
  await page.evaluate(() => Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' }));
  for (const event of ['finished', 'question', 'stopped', 'failed']) await emit(`hidden-${event}`, 'e2e-main', event);
  await emit('hidden-other', 'another-conversation'); await expect(cards).toHaveCount(2);
  await expect(cards.nth(0)).toContainText('Other project'); await expect(cards.nth(1)).toContainText('Other project');
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
    Object.defineProperty(document, 'hasFocus', { configurable: true, value: () => true });
    window.dispatchEvent(new Event('focus'));
  });
  await expect(cards).toHaveCount(2);
  console.log(JSON.stringify({ event: 'return-to-visible-chat', simulatedWindowFocus: true, ...(await state()) }));
});
