import { devices, expect, test } from '@playwright/test';

test.use({ ...devices['Pixel 7'] });

test('selecting another conversation closes the mobile sidebar', async ({ page, context, request }) => {
  const credentials = { username: 'codex-e2e', password: 'local-browser-fixture-password' };
  let account = await (await request.post('http://127.0.0.1:3088/api/auth/login', { data: credentials })).json();
  if (!account.success) account = await (await request.post('http://127.0.0.1:3088/api/auth/register', { data: credentials })).json();
  await request.post('http://127.0.0.1:3088/api/user/complete-onboarding', { headers: { Authorization: `Bearer ${account.token}` } });
  await context.addInitScript(token => localStorage.setItem('auth-token', token), account.token);
  await page.route('https://fonts.googleapis.com/**', route => route.fulfill({ contentType: 'text/css', body: '' }));
  await page.goto('/session/e2e-main');
  await page.getByRole('button', { name: 'Open menu', exact: true }).tap();
  const sidebar = page.locator('.sidebar-material');
  await expect.poll(() => sidebar.evaluate(node => node.getBoundingClientRect().left)).toBe(0);
  const target = sidebar.locator('[data-session-id]:not([data-session-id="e2e-main"]) .sidebar-session-navigation').first();
  const href = await target.getAttribute('href');
  await target.tap();
  await expect(page).toHaveURL(new RegExp(`${href}$`));
  await expect(sidebar).not.toBeVisible();
  await page.getByRole('button', { name: 'Open menu', exact: true }).tap();
  await expect.poll(() => sidebar.evaluate(node => node.getBoundingClientRect().left)).toBe(0);
});
