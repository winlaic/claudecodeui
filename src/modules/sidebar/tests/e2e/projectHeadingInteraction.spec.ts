import { expect, test } from '@playwright/test';

for (const width of [390, 820, 1440]) test(`project headings have one rounded highlight and one disclosure target at ${width}px`, async ({ page, request, context }) => {
  const credentials = { username: 'codex-e2e', password: 'local-browser-fixture-password' };
  let account = await (await request.post('/api/auth/login', { data: credentials })).json();
  if (!account.success) account = await (await request.post('/api/auth/register', { data: credentials })).json();
  await request.post('/api/user/complete-onboarding', { headers: { Authorization: `Bearer ${account.token}` } });
  await context.addInitScript(token => localStorage.setItem('auth-token', token), account.token);
  await page.route('https://fonts.googleapis.com/**', route => route.fulfill({ contentType: 'text/css', body: '' }));
  await page.route('**/api/user/preferences', route => route.fulfill({ json: { preferences: { theme: 'light' } } }));
  await page.route('**/api/projects', async route => {
    const projects = await (await route.fetch()).json();
    await route.fulfill({ json: [...projects, { ...projects[0], projectId: 'heading-second', displayName: 'Second project',
      sessions: [], sessionMeta: { total: 0, hasMore: false }, fullPath: '/fixture/second' }] });
  });
  await page.setViewportSize({ width, height: 900 });
  await page.goto('/session/e2e-main');
  if (width < 768) await page.getByRole('button', { name: 'Open menu', exact: true }).click();
  const heading = page.locator('.sidebar-project-surface').first();
  await heading.locator('.sidebar-project-name').hover();
  await expect(heading).toHaveCSS('background-color', 'rgba(60, 60, 67, 0.09)');
  const surfaces = await heading.evaluate(element => [element, ...element.querySelectorAll('button')].map(node => ({
    className: node.className, background: getComputedStyle(node).backgroundColor, radius: getComputedStyle(node).borderRadius,
  })));
  console.log(JSON.stringify({ surfaces }));
  await page.screenshot({ path: `tmp/project-heading-hover-${width}.png` });
  const actions = await page.getByRole('button', { name: 'Settings', exact: true }).locator('..').getByRole('button').evaluateAll(nodes => nodes.map(node => node.getBoundingClientRect().toJSON()));
  expect(surfaces[0].radius).not.toBe('0px');
  expect(surfaces[0].background).not.toBe('rgba(0, 0, 0, 0)');
  expect(surfaces[1].background).toBe('rgba(0, 0, 0, 0)');
  expect(surfaces.slice(2).every(surface => surface.background === 'rgba(0, 0, 0, 0)')).toBe(true);
  if (width >= 768) {
    const toggle = (await page.getByRole('button', { name: 'Hide sidebar', exact: true }).boundingBox())!;
    console.log(JSON.stringify({ actions, toggle }));
    for (const action of actions) {
      expect(action.width).toBe(toggle.width);
      expect(action.height).toBe(toggle.height);
      expect(action.y).toBe(toggle.y);
    }
  }
  const beforeUrl = page.url();
  const disclosure = heading.locator('.sidebar-project-name');
  await expect(disclosure).toHaveAttribute('aria-expanded', 'true');
  const chevron = (await heading.locator('.sidebar-project-chevron').boundingBox())!;
  await page.mouse.click(chevron.x + chevron.width / 2, chevron.y + chevron.height / 2);
  await expect(disclosure).toHaveAttribute('aria-expanded', 'false');
  await disclosure.focus();
  await page.keyboard.press('Enter');
  await expect(disclosure).toHaveAttribute('aria-expanded', 'true');
  const second = page.locator('.sidebar-project-surface').filter({ hasText: 'Second project' });
  await second.locator('.sidebar-project-name').click();
  await expect(second.locator('.sidebar-project-name')).toHaveAttribute('aria-expanded', 'true');
  expect(page.url()).toBe(beforeUrl);
  await expect(page.locator('header.liquid-header h2')).toHaveText('Browser fixture');
  await second.getByRole('button', { name: 'Project options', exact: true }).click();
  await expect(second.locator('.sidebar-project-name')).toHaveAttribute('aria-expanded', 'true');
  await expect(page.getByRole('menu')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menu')).toHaveCount(0);
  if (await disclosure.getAttribute('aria-expanded') === 'false') await disclosure.click();
  await expect.poll(() => page.locator('.sidebar-material').evaluate(element => element.getAnimations({ subtree: true }).length)).toBe(0);
  const session = page.locator('[data-session-id="e2e-main"] .sidebar-session-row');
  await session.hover({ timeout: 5000 });
  await expect(session.locator('.sidebar-session-options')).toHaveCSS('opacity', '1');
  await session.getByRole('button', { name: 'Session options for Browser fixture', exact: true }).click({ timeout: 5000 });
  const menu = page.getByRole('menu', { name: 'Session options for Browser fixture', exact: true });
  await expect(menu.locator('.lg-menu-content')).toHaveCSS('transform', 'none');
  const bounds = await menu.boundingBox();
  expect(bounds!.height).toBeGreaterThan(150);
  const hit = await menu.getByRole('menuitem', { name: 'Archive session', exact: true }).evaluate(element => {
    const bounds = element.getBoundingClientRect();
    return element.contains(document.elementFromPoint(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2));
  });
  expect(hit).toBe(true);
  await page.screenshot({ path: `tmp/session-menu-${width}.png` });
});
