import { readFile } from 'node:fs/promises';

import { expect, test } from '@playwright/test';

import { swipeSession } from '@/modules/sidebar/tests/e2e/swipeSession';

for (const touch of [false, true]) test.describe(touch ? 'touch' : 'mouse', () => {
  test.use({ hasTouch: touch, isMobile: touch, viewport: { width: touch ? 390 : 1280, height: 860 } });

  test('exports the full history of an unselected sidebar row without moving the open chat', async ({ page, request, context }) => {
    const credentials = { username: 'codex-e2e', password: 'local-browser-fixture-password' };
    let account = await (await request.post('http://127.0.0.1:3088/api/auth/login', { data: credentials })).json();
    if (!account.success) account = await (await request.post('http://127.0.0.1:3088/api/auth/register', { data: credentials })).json();
    await request.post('http://127.0.0.1:3088/api/user/complete-onboarding', { headers: { Authorization: `Bearer ${account.token}` } });
    await context.addInitScript(token => localStorage.setItem('auth-token', token), account.token);
    await page.route('https://fonts.googleapis.com/**', route => route.fulfill({ contentType: 'text/css', body: '' }));
    await page.route('**/api/providers/sessions/e2e-main/messages*', route => {
      const older = new URL(route.request().url()).searchParams.has('cursor');
      const id = older ? 'first' : 'last';
      return route.fulfill({ json: { success: true, data: {
        messages: [{ id, sessionId: 'e2e-main', provider: 'codex', kind: 'text', role: 'user', content: id, timestamp: '2026-12-18T04:00:00.000Z' }],
        total: 2, historyVersion: 1, hasMore: !older, cursor: older ? null : 'older',
      } } });
    });
    await page.goto('/session/e2e-search-typed');
    const pane = page.locator('.chat-messages-pane');
    await expect(pane).toBeVisible();
    await expect(pane.getByRole('button', { name: 'Export conversation' })).toHaveCount(0);
    const scrollTop = await pane.evaluate(node => node.scrollTop);
    if (touch) {
      await page.getByRole('button', { name: 'Open menu', exact: true }).tap();
      await expect.poll(() => page.locator('.sidebar-material').evaluate(node => node.getBoundingClientRect().left)).toBe(0);
    }
    const row = page.locator('[data-session-id="e2e-main"] .sidebar-session-row');
    if (touch) await swipeSession(row, 'actions');
    else await row.hover();
    const options = row.getByRole('button', { name: 'Session options for Browser fixture' });
    if (touch) await options.tap();
    else await options.click();
    const item = page.getByRole('menuitem', { name: 'Export conversation' });
    if (touch) await item.tap();
    else await item.click();
    const panel = page.getByRole('dialog', { name: 'Export conversation' });
    await expect(panel).toBeVisible();
    await expect(panel.getByText('Browser fixture')).toBeVisible();
    await expect(panel.getByRole('switch')).not.toBeChecked();
    await expect(panel.getByRole('button', { name: 'Web page (.html)' })).toBeVisible();
    await expect(panel.getByRole('button', { name: 'Markdown (.md)' })).toBeVisible();
    const downloaded = page.waitForEvent('download');
    await panel.getByRole('button', { name: 'JSON (.json)' }).click();
    const file = await downloaded;
    expect(file.suggestedFilename()).toMatch(/^browser-fixture-.*\.json$/);
    const exported = JSON.parse(await readFile(await file.path(), 'utf8'));
    expect(exported.messages.map((message: { content: string }) => message.content)).toEqual(['first', 'last']);
    await expect(panel).toHaveCount(0);
    await expect(page).toHaveURL(/\/session\/e2e-search-typed$/);
    expect(await pane.evaluate(node => node.scrollTop)).toBe(scrollTop);
  });
});
