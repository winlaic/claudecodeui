import { expect, test } from '@playwright/test';

test.use({ hasTouch: true });

for (const theme of ['light', 'dark'] as const) test(`mobile floating views dismiss outside without reopening in ${theme}`, async ({ page, context, request }) => {
  const credentials = { username: 'codex-e2e', password: 'local-browser-fixture-password' };
  let account = await (await request.post('http://127.0.0.1:3088/api/auth/login', { data: credentials })).json();
  if (!account.success) account = await (await request.post('http://127.0.0.1:3088/api/auth/register', { data: credentials })).json();
  expect(account.success).toBe(true);
  await request.post('http://127.0.0.1:3088/api/user/complete-onboarding', { headers: { Authorization: `Bearer ${account.token}` } });
  await context.addInitScript(token => localStorage.setItem('auth-token', token), account.token);
  await page.route('https://fonts.googleapis.com/**', route => route.fulfill({ contentType: 'text/css', body: '' }));
  await page.route('**/api/user/preferences', route => route.fulfill({ json: { preferences: { theme } } }));
  await page.route('**/api/commands/list', route => route.fulfill({ json: { builtIn: [{ name: 'help', description: 'Show available commands' }], custom: [] } }));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/session/e2e-main');
  const header = page.locator('header.workspace-header');
  const views = header.getByRole('button', { name: 'Workspace views: Chat' });
  await expect(views).toBeVisible();
  for (const [width, height] of [[320, 740], [390, 844], [700, 390]]) {
    await page.setViewportSize({ width, height });
    const sidebar = (await header.getByRole('button', { name: 'Open menu' }).boundingBox())!;
    const switcher = (await views.boundingBox())!;
    expect(Math.abs(sidebar.y - switcher.y)).toBeLessThan(1);
    expect([sidebar.width, sidebar.height, switcher.width, switcher.height]).toEqual([40, 40, 40, 40]);
    await expect(header.getByRole('button', { name: 'Open menu' })).toHaveClass(/lg-button/);
    await expect(views).toHaveClass(/lg-button/);
    await expect(views).toHaveCSS('border-radius', '50%');
    await expect(header.getByRole('button', { name: 'Open menu' })).toHaveCSS('border-radius', '50%');
    expect((await header.boundingBox())!.height).toBeLessThan(58);
    await expect(header.getByRole('tablist')).toHaveCount(0);
    await views.tap();
    const menu = page.getByRole('menu');
    await expect(menu).toBeVisible();
    await expect(menu).not.toHaveAttribute('data-morphing');
    await expect(menu.locator('.lg-menu-content')).toHaveCSS('transform', 'none');
    const bounds = (await menu.boundingBox())!;
    expect(bounds.x).toBeGreaterThanOrEqual(8);
    expect(bounds.x + bounds.width).toBeLessThanOrEqual(width - 8);
    expect(bounds.y + bounds.height).toBeLessThanOrEqual(height - 8);
    expect(await menu.locator('.lg-menu-surface').evaluate(element => getComputedStyle(element).backdropFilter)).toContain('blur');
    if (width === 390) await page.screenshot({ path: 'tmp/mobile-workspace-view-menu.png' });
    // Glisse's in-place menu covers its trigger; dismiss from the unobstructed page.
    await page.touchscreen.tap(20, Math.min(200, height - 100));
    await expect(menu).toHaveCount(0);
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await views.click();
  await page.getByRole('menuitem', { name: 'Files', exact: true }).click();
  await expect(page.getByRole('menu')).toHaveCount(0);
  await expect(header.getByRole('button', { name: 'Workspace views: Files' })).toBeVisible();
  await expect(header.getByRole('button', { name: 'Workspace views: Files' }).locator('.lucide-folder')).toBeVisible();
  await header.getByRole('button', { name: 'Workspace views: Files' }).click();
  await page.getByRole('menuitem', { name: 'Chat', exact: true }).click();
  await page.screenshot({ path: `tmp/mobile-workspace-navigation-${theme}.png` });

  await page.setViewportSize({ width: 1200, height: 900 });
  await expect(header.getByRole('radiogroup', { name: 'Workspace views' })).toBeVisible();
  await expect(views).toHaveCount(0);

});
