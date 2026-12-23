import { expect, test } from '@playwright/test';
import sharp from 'sharp';

test.use({ isMobile: true, hasTouch: true, viewport: { width: 390, height: 900 } });

for (const theme of ['light', 'dark']) for (const preset of ['full', 'low']) test(`session menus cover and frost pin buttons in ${theme}/${preset}`, async ({ page, request, context }) => {
  const sessionTitle = (index: number) => `Layer conversation ${index}${index === 3 ? ' · 一个很长的对话标题用于验证省略号按钮的触摸区域和文字截断行为' : ''}`;
  const credentials = { username: 'codex-e2e', password: 'local-browser-fixture-password' };
  let account = await (await request.post('http://127.0.0.1:3088/api/auth/login', { data: credentials })).json();
  if (!account.success) account = await (await request.post('http://127.0.0.1:3088/api/auth/register', { data: credentials })).json();
  await request.post('http://127.0.0.1:3088/api/user/complete-onboarding', { headers: { Authorization: `Bearer ${account.token}` } });
  await context.addInitScript(token => localStorage.setItem('auth-token', token), account.token);
  await page.route('https://fonts.googleapis.com/**', route => route.fulfill({ contentType: 'text/css', body: '' }));
  await page.route('**/api/user/preferences', route => route.fulfill({ json: { preferences: { theme, liquidGlassMobile: { preset } } } }));
  await page.route('**/api/projects', async route => {
    const projects = await (await route.fetch()).json();
    const reference = projects.find((project: { sessions?: { id: string }[] }) => project.sessions?.some(session => session.id === 'e2e-main'));
    await route.fulfill({ json: [{ ...reference,
      sessions: [reference.sessions.find((session: { id: string }) => session.id === 'e2e-main'), ...Array.from({ length: 8 }, (_, i) => ({ id: `layer-${i}`, provider: 'codex', summary: sessionTitle(i), lastActivity: '2026-12-23T05:00:00Z' }))],
      sessionMeta: { total: 9, hasMore: false } }] });
  });
  await page.goto('/session/e2e-main');
  await page.getByRole('button', { name: 'Open menu', exact: true }).tap();
  const sidebar = page.locator('.sidebar-material');
  await expect.poll(() => sidebar.evaluate(node => node.getBoundingClientRect().left)).toBe(0);
  const row = sidebar.locator('[data-session-id="e2e-main"] .sidebar-session-row');
  await row.getByRole('button', { name: 'Session options for Browser fixture', exact: true }).tap();
  const menu = page.getByRole('menu');
  await expect(menu).not.toHaveAttribute('data-morphing');
  await expect(menu.locator('.lg-menu-content')).toHaveCSS('transform', 'none');
  await page.screenshot({ path: `tmp/sidebar-pin-layer-${theme}-${preset}.png` });
  for (const name of ['Browser fixture', 'Layer conversation 1']) {
    const pin = sidebar.getByRole('button', { name: `Pin session: ${name}`, exact: true });
    const bounds = (await pin.boundingBox())!;
    const point = { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 };
    const hit = await menu.evaluate((node, point) => node.contains(document.elementFromPoint(point.x, point.y)), point);
    await pin.evaluate(node => {
      (node as HTMLElement).style.setProperty('background', 'repeating-linear-gradient(90deg,#000 0 2px,#fff 2px 4px)', 'important');
      node.querySelector('svg')!.style.visibility = 'hidden';
    });
    const clip = { x: Math.ceil(bounds.x + 4), y: Math.ceil(bounds.y + 4), width: 20, height: 20 };
    const pixels = await sharp(await page.screenshot({ clip })).removeAlpha().raw().toBuffer();
    const values = Array.from(pixels).filter((_, i) => i % 3 === 0);
    const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
    const contrast = Math.sqrt(values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / values.length);
    expect(hit).toBe(true);
    expect(contrast).toBeLessThan(35);
    await pin.evaluate(node => { (node as HTMLElement).style.removeProperty('background'); node.querySelector('svg')!.style.removeProperty('visibility'); });
  }
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  for (const index of [0, 3, 7]) {
    const conversation = sidebar.locator(`[data-session-id="layer-${index}"] .sidebar-session-row`);
    const trigger = conversation.getByRole('button', { name: `Session options for ${sessionTitle(index)}`, exact: true });
    await trigger.scrollIntoViewIfNeeded();
    const title = conversation.locator('.sidebar-session-title');
    const width = (await title.boundingBox())!.width;
    await trigger.tap();
    await expect(trigger).toHaveAttribute('aria-expanded', 'true');
    await expect(menu).toBeVisible();
    await expect(menu).not.toHaveAttribute('data-morphing');
    expect((await title.boundingBox())!.width).toBeCloseTo(width, 0);
    await page.keyboard.press('Escape');
    await expect(menu).toHaveCount(0);
    await expect(trigger).toHaveAttribute('aria-expanded', 'false');
  }
});
