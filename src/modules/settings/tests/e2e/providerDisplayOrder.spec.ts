import { expect, test } from '@playwright/test';

for (const width of [390, 1280]) test(`provider selectors keep the shared order at ${width}px`, async ({ page, context, request }) => {
  const credentials = { username: 'codex-e2e', password: 'local-browser-fixture-password' };
  let account = await (await request.post('http://127.0.0.1:3088/api/auth/login', { data: credentials })).json();
  if (!account.success) account = await (await request.post('http://127.0.0.1:3088/api/auth/register', { data: credentials })).json();
  expect(account.success).toBe(true);
  await request.post('http://127.0.0.1:3088/api/user/complete-onboarding', { headers: { Authorization: `Bearer ${account.token}` } });
  await context.addInitScript(token => localStorage.setItem('auth-token', token), account.token);
  await page.route('https://fonts.googleapis.com/**', route => route.fulfill({ contentType: 'text/css', body: '' }));
  await page.setViewportSize({ width, height: 900 });
  await page.goto('/session/e2e-main');
  await expect(page.locator('[data-slot="composer-text-input"]')).toBeVisible();
  const settings = page.getByRole('button', { name: 'Settings', exact: true });
  if (width < 768) await page.getByRole('button', { name: 'Open menu', exact: true }).click();
  await settings.click();
  const dialog = page.getByRole('dialog', { name: 'Settings', exact: true });
  await dialog.getByRole('button', { name: 'Agents', exact: true }).click();
  const providers = dialog.locator('button').filter({ hasText: /^(Codex|OpenCode|Cursor|Claude)$/ });
  await expect(providers).toHaveText(['Codex', 'OpenCode', 'Cursor', 'Claude']);
  await expect(dialog.getByRole('heading', { name: 'Codex', exact: true })).toBeVisible();
  await page.waitForTimeout(600);
  await page.screenshot({ path: `tmp/provider-order-settings-${width}.png` });
  await page.keyboard.press('Escape');
  if (width < 768 && await page.getByRole('button', { name: 'Close sidebar', exact: true }).isVisible()) {
    await page.getByRole('button', { name: 'Close sidebar', exact: true }).click({ position: { x: width - 10, y: 200 } });
  }
  await page.locator('[data-slot="composer-text-input"]').focus();
  await page.getByRole('button', { name: /^Select model/ }).click();
  await page.getByRole('menuitem', { name: /^Model / }).click();
  await page.getByRole('menuitem', { name: 'Manage models', exact: true }).click();
  const library = page.getByRole('dialog', { name: 'Manage models', exact: true });
  await expect(library.locator('button[aria-pressed]').filter({ hasText: /^(Codex|OpenCode|Cursor|Claude)$/ }))
    .toHaveText(['Codex', 'OpenCode', 'Cursor', 'Claude']);
  await page.waitForTimeout(600);
  await page.screenshot({ path: `tmp/provider-order-models-${width}.png` });
});
