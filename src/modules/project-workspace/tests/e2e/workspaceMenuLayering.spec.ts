import { expect, test } from '@playwright/test';

for (const width of [390, 820, 1440]) for (const theme of ['light', 'dark'] as const) test(`composer menu remains reachable beside the title bar at ${width}px in ${theme}`, async ({ page, request, context }) => {
  const credentials = { username: 'codex-e2e', password: 'local-browser-fixture-password' };
  let account = await (await request.post('/api/auth/login', { data: credentials })).json();
  if (!account.success) account = await (await request.post('/api/auth/register', { data: credentials })).json();
  await request.post('/api/user/complete-onboarding', { headers: { Authorization: `Bearer ${account.token}` } });
  await context.addInitScript(token => localStorage.setItem('auth-token', token), account.token);
  await page.route('https://fonts.googleapis.com/**', route => route.fulfill({ contentType: 'text/css', body: '' }));
  await page.route('**/api/user/preferences', route => route.fulfill({ json: { preferences: { theme } } }));
  await page.emulateMedia({ colorScheme: theme });
  await page.setViewportSize({ width, height: 600 });
  await page.goto('/session/e2e-main');
  // Narrow composers reveal the model control only after entering input mode.
  if (width < 768) await page.locator('[data-slot="composer-text-input"]').focus();
  const trigger = page.getByRole('button', { name: 'Select model, approval policy and reasoning effort', exact: true });
  await page.mouse.move(0, 0);
  for (const button of [trigger, page.locator('.composer-attachment-trigger')]) {
    await expect(button).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    await expect(button).toHaveCSS('box-shadow', 'none');
    await expect(button).toHaveCSS('backdrop-filter', 'none');
    await button.hover();
    await expect(button).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    await expect(button).toHaveCSS('box-shadow', 'none');
    await page.mouse.move(0, 0);
  }
  await trigger.click();
  const menu = page.getByRole('menu', { name: 'Select model, approval policy and reasoning effort', exact: true });
  await expect(menu).toBeVisible();
  await expect(menu).not.toHaveAttribute('data-morphing');
  await expect(menu.locator('.lg-menu-content')).toHaveCSS('opacity', '1');
  await expect(menu.locator('.lg-menu-content')).toHaveCSS('transform', 'none');
  const geometry = await menu.evaluate(element => {
    const bounds = element.getBoundingClientRect();
    const header = (document.querySelector('[data-workspace-top-controls]') ?? document.querySelector('.workspace-header'))!.getBoundingClientRect();
    const x = bounds.x + bounds.width / 2;
    const y = Math.max(bounds.top + 10, header.top + 10);
    return { menu: bounds.toJSON(), header: header.toJSON(), hit: document.elementFromPoint(x, y)?.closest('[role="menu"]') === element };
  });
  console.log(JSON.stringify({ width, ...geometry }));
  await page.screenshot({ path: `tmp/workspace-menu-${width}-${theme}.png` });
  expect(geometry.menu.top).toBeGreaterThanOrEqual(geometry.header.bottom + 7);
  expect(geometry.hit).toBe(true);
  const modelEntry = menu.getByRole('menuitem', { name: /^Model/ });
  await expect.poll(() => modelEntry.evaluate(element => {
    const bounds = element.getBoundingClientRect();
    return element.contains(document.elementFromPoint(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2));
  })).toBe(true);
  await modelEntry.click();
  await expect(menu.getByRole('menuitem', { name: 'Back to settings', exact: true })).toBeVisible();
  await expect(menu.locator('.lg-menu-content')).toHaveCSS('transform', 'none');
  expect((await menu.boundingBox())!.y).toBeGreaterThanOrEqual(geometry.header.bottom + 7);
  await menu.getByRole('menuitem', { name: 'Back to settings', exact: true }).click();
  await expect(menu.locator('.lg-menu-content')).toHaveCSS('transform', 'none');
  await page.setViewportSize({ width, height: 500 });
  await expect.poll(async () => (await menu.boundingBox())!.y).toBeGreaterThanOrEqual(geometry.header.bottom + 7);
  await menu.getByRole('menuitem').last().scrollIntoViewIfNeeded();
  await expect(menu.getByRole('menuitem').last()).toBeInViewport();
});
