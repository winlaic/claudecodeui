import { expect, test } from '@playwright/test';

const prefix = process.env.CLOUDCLI_TEST_PREFIX ?? '';

for (const event of ['finished', 'failed'] as const) {
  test(`${event} notification resumes following latest messages in ${event === 'finished' ? 'another' : 'the current'} chat`, async ({ page, request, context }) => {
    const credentials = { username: 'codex-e2e', password: 'local-browser-fixture-password' };
    let account = await (await request.post(`${prefix}/api/auth/login`, { data: credentials })).json();
    if (!account.success) account = await (await request.post(`${prefix}/api/auth/register`, { data: credentials })).json();
    const headers = { Authorization: `Bearer ${account.token}` };
    await request.post(`${prefix}/api/user/complete-onboarding`, { headers });
    await request.put(`${prefix}/api/settings/notification-preferences`, { headers, data: {
      channels: { inApp: true, browser: false, webPush: false, desktop: false, sound: false }, events: { actionRequired: true, stop: true, error: true },
    } });
    await context.addInitScript(token => localStorage.setItem('auth-token', token), account.token);
    await page.setViewportSize({ width: event === 'finished' ? 1440 : 390, height: 900 });
    await page.route('https://fonts.googleapis.com/**', route => route.fulfill({ contentType: 'text/css', body: '' }));
    const notice = { id: 'jump', sequence: 32, createdAt: '2026-12-18T04:00:00.000Z',
      sessionId: 'e2e-main', provider: 'codex', projectName: 'Project', sessionName: 'Destination', event };
    // No websocket echo. The clicked tab must consume the occurrence itself.
    const deleted: string[] = [];
    await page.route('**/api/notifications/history**', route => {
      if (route.request().method() === 'DELETE') {
        deleted.push(new URL(route.request().url()).pathname.split('/').at(-1)!);
        return route.fulfill({ json: { success: true, data: { removed: true } } });
      }
      return route.fulfill({ json: { success: true, data: { notifications: deleted.length ? [] : [notice], hasMore: false } } });
    });
    const messages = Array.from({ length: 20 }, (_, i) => ({
      id: `line-${i}`, sessionId: 'e2e-main', provider: 'codex', kind: 'text', role: 'assistant',
      content: `Report ${i}\n\n${'Long conversation content. '.repeat(36)}`,
      timestamp: new Date(Date.UTC(2026, 11, 11, 0, 0, i)).toISOString(),
    }));
    await page.route('**/api/providers/sessions/e2e-main/messages*', route => route.fulfill({ json: {
      success: true, data: { messages, total: messages.length, hasMore: false, historyVersion: 0 },
    } }));
    await page.goto(`${prefix}/session/e2e-main`);
    const pane = page.locator('.chat-messages-pane:visible');
    const distance = () => pane.evaluate(node => node.scrollHeight - node.clientHeight - node.scrollTop);
    const scrollUp = async () => {
      await pane.hover();
      await page.mouse.wheel(0, -850);
      await expect.poll(distance).toBeGreaterThan(300);
    };
    await expect(pane.getByText('Report 19', { exact: true })).toBeVisible();
    await expect.poll(distance).toBeLessThan(2);
    await scrollUp();
    if (event === 'finished') {
      await page.locator(`a[href="${prefix}/session/e2e-reverted"]`).click();
      await expect(pane.getByText('Report 19', { exact: true })).toHaveCount(0);
    }
    const card = page.locator('[data-notification-id="jump"] .session-notification-open');
    await expect(card).toBeVisible();
    if (event === 'failed') {
      await page.getByRole('button', { name: 'Open menu', exact: true }).click();
      const sidebar = page.locator('.sidebar-material');
      await expect.poll(() => sidebar.evaluate(node => node.getBoundingClientRect().left)).toBe(0);
      const covered = () => card.evaluate(node => {
        const rect = node.getBoundingClientRect();
        return Boolean(document.elementFromPoint(rect.left + 50, rect.top + rect.height / 2)?.closest('.sidebar-material'));
      });
      await expect.poll(covered).toBe(true);
      await page.getByRole('button', { name: 'Close sidebar', exact: true }).click({ position: { x: 375, y: 640 } });
      await expect(sidebar).toBeHidden();
    }
    await card.click();
    await expect(page).toHaveURL(new RegExp(`${prefix}/session/e2e-main$`));
    await expect(pane.getByText('Report 19', { exact: true })).toBeVisible();
    await expect.poll(distance).toBeLessThan(2);
    await expect.poll(() => deleted).toEqual(['32']);
    await expect(card).toHaveCount(0);
    // The jump is one-shot. Subsequent reading must still be possible.
    await scrollUp();
    if (event === 'finished') {
      await page.locator(`a[href="${prefix}/session/e2e-reverted"]`).click();
      await expect(pane.getByText('Report 19', { exact: true })).toHaveCount(0);
      await page.locator(`a[href="${prefix}/session/e2e-main"]`).click();
      await expect(pane.getByText('Report 19', { exact: true })).toBeVisible();
      await expect.poll(distance).toBeGreaterThan(300);
    }
    // An already-open browser tab receives a worker message instead of a tray click.
    await page.evaluate(noticeEvent => navigator.serviceWorker.dispatchEvent(new MessageEvent('message', {
      data: { type: 'notification:navigate', noticeEvent, sessionId: 'e2e-main', provider: 'codex' },
    })), event);
    await expect.poll(distance).toBeLessThan(2);
  });
}
