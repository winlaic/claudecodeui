import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

const prefix = process.env.CLOUDCLI_TEST_PREFIX ?? '';
const record = (sequence: number) => ({ id: `activation-${sequence}`, sequence, createdAt: '2026-12-18T04:00:00.000Z',
    sessionId: 'e2e-search-typed', provider: 'codex', projectName: 'Destination project', sessionName: `Conversation ${sequence}`, event: 'finished' });
async function emit(page: Page, event: unknown) {
  await page.evaluate(event => {
    const sockets = (window as unknown as { activationSockets: WebSocket[] }).activationSockets;
    sockets.filter(socket => socket.readyState === WebSocket.OPEN).forEach(socket => socket.dispatchEvent(new MessageEvent('message', { data: JSON.stringify(event) })));
  }, event);
}

for (const width of [390, 1440]) for (const source of ['tray']) {
  test(`${source} click clears one durable occurrence and survives refresh at ${width}px`, async ({ page, request, context }) => {
    const credentials = { username: 'codex-e2e', password: 'local-browser-fixture-password' };
    let account = await (await request.post(`${prefix}/api/auth/login`, { data: credentials })).json();
    if (!account.success) account = await (await request.post(`${prefix}/api/auth/register`, { data: credentials })).json();
    const headers = { Authorization: `Bearer ${account.token}` };
    await request.post(`${prefix}/api/user/complete-onboarding`, { headers });
    await request.put(`${prefix}/api/settings/notification-preferences`, { headers, data: {
      channels: { inApp: true, browser: false, webPush: false, desktop: false, sound: false }, events: { actionRequired: true, stop: true, error: true },
    } });
    await context.addInitScript(token => {
      localStorage.setItem('auth-token', token);
      const NativeSocket = window.WebSocket;
      const sockets: WebSocket[] = [];
      (window as unknown as { activationSockets: WebSocket[] }).activationSockets = sockets;
      window.WebSocket = class extends NativeSocket {
        constructor(url: string | URL, protocols?: string | string[]) { super(url, protocols); sockets.push(this); }
      };
    }, account.token);
    let records = [record(102), record(101)];
    const deleted: number[] = [];
    await page.route(`**${prefix}/api/notifications/history**`, route => {
      if (route.request().method() === 'DELETE') {
        const sequence = Number(new URL(route.request().url()).pathname.split('/').at(-1));
        deleted.push(sequence); records = records.filter(item => item.sequence !== sequence);
        return route.fulfill({ json: { success: true, data: { removed: true } } });
      }
      return route.fulfill({ json: { success: true, data: { notifications: records, hasMore: false } } });
    });
    await page.route('https://fonts.googleapis.com/**', route => route.fulfill({ contentType: 'text/css', body: '' }));
    await page.setViewportSize({ width, height: 1000 });
    await page.goto(`${prefix}/session/e2e-main`);
    await expect(page.locator('[data-slot="composer-text-input"]')).toBeVisible();
    await expect.poll(() => page.evaluate(() => (window as unknown as { activationSockets: WebSocket[] }).activationSockets.some(socket => socket.readyState === WebSocket.OPEN))).toBe(true);
    await expect(page.locator('.notification-tray .session-notification-card')).toHaveCount(2);
    const surface = '.notification-tray';
    await page.locator(`${surface} [data-notification-id="activation-102"] .session-notification-open`).click();
    await expect.poll(() => deleted).toEqual([102]);
    await expect(page).toHaveURL(new RegExp(`${prefix}/session/e2e-search-typed$`));
    await emit(page, { kind: 'notification_history_changed' });
    await page.reload(); await expect(page.locator('[data-slot="composer-text-input"]')).toBeVisible();
    const center = page.locator('.notification-tray');
    await expect(center.locator('.session-notification-card')).toHaveCount(1);
    await expect(center).toContainText('Conversation 101');
    await expect(center).not.toContainText('Conversation 102');
    expect(deleted).toEqual([102]);
    await expect.poll(() => page.evaluate(() => (window as unknown as { activationSockets: WebSocket[] }).activationSockets.some(socket => socket.readyState === WebSocket.OPEN))).toBe(true);
    records = [];
    await emit(page, { kind: 'notification_history_changed' });
    await expect(center).toHaveCount(0);
    const header = page.locator('.workspace-header');
    const emptyBell = header.getByRole('button', { name: 'Notifications', exact: true });
    await expect(emptyBell).toHaveAttribute('aria-pressed', 'true');
    await emptyBell.click();
    await expect(emptyBell).toHaveAttribute('aria-pressed', 'false');
    records = [record(103)];
    await emit(page, { kind: 'session_notification', notice: records[0] });
    const bell = header.getByRole('button', { name: 'Notifications (1)', exact: true });
    await expect(bell).toHaveAttribute('aria-pressed', 'false');
    await expect(center).toHaveCount(0);
    await bell.click();
    await expect(center.locator('.session-notification-card')).toHaveCount(1);
    records = [];
    await emit(page, { kind: 'notification_history_changed' });
    await expect(center).toHaveCount(0);
    await expect(emptyBell).toHaveAttribute('aria-pressed', 'true');
    records = [record(104)];
    await emit(page, { kind: 'session_notification', notice: records[0] });
    await expect(center.locator('.session-notification-card')).toHaveCount(1);
    console.log(JSON.stringify({ event: 'notification-activation', width, source, deleted, persisted: records.map(item => item.sequence), url: page.url() }));
  });
}
