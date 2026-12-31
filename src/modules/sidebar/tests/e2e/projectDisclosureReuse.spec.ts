import { devices, expect, test } from '@playwright/test';
import sharp from 'sharp';

import { swipeSession } from '@/modules/sidebar/tests/e2e/swipeSession';

test.use({ ...devices['Pixel 7'], viewport: { width: 390, height: 900 } });

test('phone project disclosure reuses rows and keeps its animation and menus', async ({ page, request, context }) => {
  test.setTimeout(120_000);
  const credentials = { username: 'codex-e2e', password: 'local-browser-fixture-password' };
  let account = await (await request.post('http://127.0.0.1:3088/api/auth/login', { data: credentials })).json();
  if (!account.success) account = await (await request.post('http://127.0.0.1:3088/api/auth/register', { data: credentials })).json();
  await request.post('http://127.0.0.1:3088/api/user/complete-onboarding', { headers: { Authorization: `Bearer ${account.token}` } });
  await context.addInitScript(token => localStorage.setItem('auth-token', token), account.token);
  await page.route('https://fonts.googleapis.com/**', route => route.fulfill({ contentType: 'text/css', body: '' }));
  await page.route('**/api/user/preferences', route => route.fulfill({ json: { preferences: { theme: 'light', liquidGlassMobile: { preset: 'low' } } } }));
  await page.route('**/api/projects', async route => {
    const projects = await (await route.fetch()).json();
    const reference = projects.find((project: { sessions?: { id: string }[] }) => project.sessions?.some(session => session.id === 'e2e-main'));
    await route.fulfill({ json: [reference, { ...reference, projectId: 'perf-project', displayName: 'Performance project', fullPath: '/fixture/perf',
      sessions: Array.from({ length: 20 }, (_, i) => ({ id: `perf-${i}`, provider: 'codex', summary: `Performance conversation ${i}`, lastActivity: '2026-12-23T05:00:00Z' })), sessionMeta: { total: 20, hasMore: false } }] });
  });
  await page.goto('/session/e2e-main');
  await page.getByRole('button', { name: 'Open menu', exact: true }).tap();
  const heading = page.locator('.sidebar-project-surface').filter({ hasText: 'Performance project' });
  await expect.poll(() => heading.evaluate(node => node.getBoundingClientRect().left)).toBe(8);
  const trigger = heading.locator('.sidebar-project-name');
  const group = heading.locator('xpath=../..');
  const content = group.locator('.sidebar-project-sessions');
  const collapse = content.locator('..');
  await expect(collapse).toHaveCSS('display', 'grid');
  await expect(collapse).toHaveCSS('transition-property', 'grid-template-rows, opacity, visibility');
  await expect(collapse).toHaveCSS('transition-duration', '0.35s, 0.25s, 0s');
  await trigger.tap();
  await expect(content.locator('[data-session-id]')).toHaveCount(20);
  const row = content.locator('[data-session-id="perf-0"]');
  await expect(row).toBeVisible();
  const handle = (await row.elementHandle())!;
  await expect.poll(() => content.evaluate(node => node.parentElement!.getAnimations().length)).toBe(0);
  await trigger.tap();
  await expect(content).toHaveAttribute('inert', '');
  await expect.poll(() => content.evaluate(node => node.parentElement!.getAnimations().length)).toBe(0);
  await expect(collapse).toHaveCSS('height', '0px');
  expect(await handle.evaluate(node => node.isConnected)).toBe(true);
  await expect(row).toBeHidden();
  await trigger.tap();
  await expect(row).toBeVisible();
  expect(await row.evaluate((node, previous) => node === previous, handle)).toBe(true);
  await expect(content).not.toHaveAttribute('inert');
  await expect.poll(() => content.evaluate(node => node.parentElement!.getAnimations().length)).toBe(0);
  await swipeSession(row.locator('.sidebar-session-row'), 'actions');
  await row.getByRole('button', { name: 'Session options for Performance conversation 0', exact: true }).tap();
  const menu = page.getByRole('menu');
  await expect(menu).not.toHaveAttribute('data-morphing');
  await expect(menu.locator('.lg-menu-content')).toHaveCSS('transform', 'none');
  const cached = await sharp(await menu.screenshot()).removeAlpha().raw().toBuffer();
  const withoutCache = await page.addStyleTag({ content: '.sidebar-project-sessions > div { will-change: auto !important; }' });
  const uncached = await sharp(await menu.screenshot()).removeAlpha().raw().toBuffer();
  expect(cached.length).toBe(uncached.length);
  const difference = cached.reduce((sum, value, i) => sum + Math.abs(value - uncached[i]), 0) / cached.length;
  expect(difference).toBeLessThan(1);
  await withoutCache.evaluate(node => (node as HTMLElement).remove());
  const box = (await menu.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(390);
  await page.screenshot({ path: 'tmp/sidebar-reused-session-menu.png' });
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  // Reverse a disclosure in flight; the retained rows and menu must remain usable.
  await trigger.tap();
  await trigger.tap();
  await expect.poll(() => collapse.evaluate(node => node.getAnimations().length)).toBe(0);
  await expect(row).toBeVisible();
  await expect(content).not.toHaveAttribute('inert');
});
