import { expect, test } from '@playwright/test';

test.use({ isMobile: true, hasTouch: true, viewport: { width: 390, height: 900 } });

for (const theme of ['light', 'dark']) test(`project heading has one surface during touch in ${theme}`, async ({ page, request, context }) => {
  const credentials = { username: 'codex-e2e', password: 'local-browser-fixture-password' };
  let account = await (await request.post('http://127.0.0.1:3088/api/auth/login', { data: credentials })).json();
  if (!account.success) account = await (await request.post('http://127.0.0.1:3088/api/auth/register', { data: credentials })).json();
  await request.post('http://127.0.0.1:3088/api/user/complete-onboarding', { headers: { Authorization: `Bearer ${account.token}` } });
  await context.addInitScript(token => localStorage.setItem('auth-token', token), account.token);
  await page.route('https://fonts.googleapis.com/**', route => route.fulfill({ contentType: 'text/css', body: '' }));
  await page.route('**/api/user/preferences', route => route.fulfill({ json: { preferences: { theme } } }));
  await page.goto('/session/e2e-main');
  await page.locator('[data-slot="composer-text-input"]').fill('Keep this draft');
  await page.getByRole('button', { name: 'Open menu', exact: true }).tap();
  const heading = page.locator('.sidebar-project-surface').first();
  const title = heading.locator('.sidebar-project-name');
  await expect.poll(() => heading.evaluate(node => node.getBoundingClientRect().left)).toBe(8);
  const box = (await title.boundingBox())!;
  const touch = await context.newCDPSession(page);
  await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: box.x + 40, y: box.y + box.height / 2 }] });
  await page.screenshot({ path: `tmp/project-touch-down-${theme}.png` });
  expect(await title.evaluate(node => getComputedStyle(node).backgroundColor)).toBe('rgba(0, 0, 0, 0)');
  await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await page.screenshot({ path: `tmp/project-touch-up-${theme}.png` });
  // Sample during the tap's transient hover, before the mobile browser clears it.
  expect(await title.evaluate(node => getComputedStyle(node).backgroundColor)).toBe('rgba(0, 0, 0, 0)');
  await expect(title).toHaveAttribute('aria-expanded', 'false');
  await title.tap();
  await expect(title).toHaveAttribute('aria-expanded', 'true');
});
