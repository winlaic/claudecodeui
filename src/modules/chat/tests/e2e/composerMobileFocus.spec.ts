import { expect, test } from '@playwright/test';

for (const width of [390, 767, 768, 1280]) test(`composer focus respects phone layout at ${width}px`, async ({ browser, request }) => {
  const credentials = { username: 'codex-e2e', password: 'local-browser-fixture-password' };
  let account = await (await request.post('http://127.0.0.1:3088/api/auth/login', { data: credentials })).json();
  if (!account.success) account = await (await request.post('http://127.0.0.1:3088/api/auth/register', { data: credentials })).json();
  await request.post('http://127.0.0.1:3088/api/user/complete-onboarding', { headers: { Authorization: `Bearer ${account.token}` } });
  const phone = width < 768;
  const context = await browser.newContext({ viewport: { width, height: 900 }, hasTouch: phone, isMobile: phone, baseURL: 'http://127.0.0.1:5188' });
  await context.addInitScript(token => localStorage.setItem('auth-token', token), account.token);
  const page = await context.newPage();
  await page.route('https://fonts.googleapis.com/**', route => route.fulfill({ contentType: 'text/css', body: '' }));
  await page.goto('/session/e2e-main');
  const editor = page.locator('[data-slot="composer-text-input"]');
  const layout = page.locator('.composer-input-layout');
  await expect(layout).toHaveAttribute('data-expanded', 'false');
  if (phone) await editor.tap(); else await editor.click();
  await expect(editor).toBeFocused();
  await expect(layout).toHaveAttribute('data-expanded', String(phone));
  await editor.fill('Hi');
  await expect(layout).toHaveAttribute('data-expanded', String(phone));
  await editor.clear();
  await expect(layout).toHaveAttribute('data-expanded', String(phone));
  await page.getByRole('button', { name: 'Select model, approval policy and reasoning effort' }).click();
  const menu = page.getByRole('menu');
  await expect(menu).not.toHaveAttribute('data-morphing');
  await expect(layout).toHaveAttribute('data-expanded', String(phone));
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  await editor.focus();
  if (width === 390) {
    await page.setViewportSize({ width: 820, height: 900 });
    await expect(layout).toHaveAttribute('data-expanded', 'false');
    await page.setViewportSize({ width, height: 900 });
    await expect(layout).toHaveAttribute('data-expanded', 'true');
  }
  await page.screenshot({ path: `tmp/composer-focused-${width}.png` });
  await page.getByRole('button', { name: 'Show all commands', exact: true }).focus();
  await expect(layout).toHaveAttribute('data-expanded', 'false');
  await editor.fill('First line\nSecond line');
  await page.getByRole('button', { name: 'Show all commands', exact: true }).focus();
  await expect(layout).toHaveAttribute('data-expanded', 'true');
  await context.close();
});
