import { expect, test } from '@playwright/test';

for (const width of [390, 1200]) test(`glass rims and native carets follow live theme changes at ${width}px`, async ({ page, request, context }) => {
  const credentials = { username: 'codex-e2e', password: 'local-browser-fixture-password' };
  let account = await (await request.post('http://127.0.0.1:3088/api/auth/login', { data: credentials })).json();
  if (!account.success) account = await (await request.post('http://127.0.0.1:3088/api/auth/register', { data: credentials })).json();
  expect(account.success).toBe(true);
  const headers = { Authorization: `Bearer ${account.token}` };
  await request.post('http://127.0.0.1:3088/api/user/complete-onboarding', { headers });
  await request.patch('http://127.0.0.1:3088/api/user/preferences', { headers, data: { theme: 'system' } });
  await context.addInitScript(token => localStorage.setItem('auth-token', token), account.token);
  await page.route('https://fonts.googleapis.com/**', route => route.fulfill({ contentType: 'text/css', body: '' }));
  await page.route('**/api/providers/sessions/e2e-main/messages*', route => route.fulfill({ json: { success: true, data: {
    messages: Array.from({ length: 20 }, (_, i) => ({ id: `dark-glass-${i}`, sessionId: 'e2e-main', provider: 'codex', kind: 'text', role: 'assistant',
      content: `Dark glass row ${i}\n\n${'A paragraph of history.\n\n'.repeat(4)}`, timestamp: new Date(Date.UTC(2026, 11, 21, 0, 0, i)).toISOString() })),
    hasMore: false, totalKnown: false, historyVersion: 0,
  } } }));
  await page.setViewportSize({ width, height: 900 });
  await page.emulateMedia({ colorScheme: 'light' });
  await page.goto('/session/e2e-main');
  const editor = page.locator('[data-slot="composer-text-input"]');
  await expect(editor).toBeVisible();
  await editor.fill('Visible caret');
  const originalEditor = await editor.elementHandle();
  const pane = page.locator('.chat-messages-pane');
  await expect(page.getByText('Dark glass row 19', { exact: false })).toBeVisible();
  await pane.hover();
  await page.mouse.wheel(0, -400);
  const jump = page.getByRole('button', { name: 'Scroll to bottom', exact: true });
  await expect(jump).toBeVisible();
  await editor.evaluate(element => {
    const clipboardData = new DataTransfer();
    clipboardData.setData('text/plain', 'Pasted text caret. '.repeat(40));
    element.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
  });
  await page.locator('.composer-paste-tag').click();
  const pasteEditor = page.getByRole('textbox', { name: 'Pasted text content', exact: true });
  await expect(pasteEditor).toBeVisible();
  const materials = [page.locator('[data-composer-glass]'), jump.locator('[data-composer-scroll-glass]')];
  for (const theme of ['light', 'dark', 'light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: theme });
    await expect.poll(() => page.locator('html').evaluate(element => element.classList.contains('dark'))).toBe(theme === 'dark');
    for (const input of [editor, pasteEditor]) {
      await input.focus();
      await expect.poll(() => input.evaluate(element => getComputedStyle(element).caretColor === getComputedStyle(element).color)).toBe(true);
      const colour = await input.evaluate(element => getComputedStyle(element).caretColor);
      const channels = colour.match(/\d+/g)!.map(Number);
      expect(channels.slice(0, 3).every(channel => theme === 'dark' ? channel > 200 : channel < 100)).toBe(true);
    }
    expect(await editor.evaluate((element, original) => element === original, originalEditor)).toBe(true);
    for (const material of materials) {
      await expect(material.locator('feDisplacementMap')).toHaveCount(3);
      const rims = material.locator(':scope > span[style*="mask"]');
      await expect(rims).toHaveCount(2);
      await expect(rims.nth(0)).toHaveCSS('opacity', theme === 'dark' ? '0' : '0.2');
      await expect(rims.nth(1)).toHaveCSS('opacity', theme === 'dark' ? '0' : '1');
      await expect(material.locator('.glass__reflection')).toHaveCSS('opacity', theme === 'dark' ? '0.12' : '1');
    }
  }
  const border = await jump.evaluate(element => getComputedStyle(element).borderTopColor);
  expect(border).toMatch(/^rgba\(\d+, \d+, \d+, 0\.5\)$/);
  expect(border.match(/\d+/g)!.slice(0, 3).every(channel => Number(channel) < 100)).toBe(true);
  await page.getByRole('button', { name: 'Close paste editor', exact: true }).click();
  await editor.focus();
  await page.screenshot({ path: `tmp/composer-dark-glass-${width}.png` });
});
