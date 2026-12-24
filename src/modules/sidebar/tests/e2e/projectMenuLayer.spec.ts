import { devices, expect, test } from '@playwright/test';
import sharp from 'sharp';

for (const mobile of [true, false]) test.describe(mobile ? 'phone' : 'desktop', () => {
  test.use(mobile ? { userAgent: devices['Pixel 7'].userAgent, isMobile: true, hasTouch: true, deviceScaleFactor: 2.625, viewport: { width: 390, height: 900 } } : { viewport: { width: 1440, height: 900 } });
  for (const theme of ['light', 'dark']) for (const preset of ['low', 'full']) {
    test(`project menus cover neighboring heading actions in ${mobile ? 'phone' : 'desktop'}/${theme}/${preset}`, async ({ page, context, request }) => {
      const credentials = { username: 'codex-e2e', password: 'local-browser-fixture-password' };
      let account = await (await request.post('http://127.0.0.1:3088/api/auth/login', { data: credentials })).json();
      if (!account.success) account = await (await request.post('http://127.0.0.1:3088/api/auth/register', { data: credentials })).json();
      await request.post('http://127.0.0.1:3088/api/user/complete-onboarding', { headers: { Authorization: `Bearer ${account.token}` } });
      await context.addInitScript(token => localStorage.setItem('auth-token', token), account.token);
      await page.setViewportSize({ width: mobile ? 390 : 1440, height: 900 });
      await page.route('https://fonts.googleapis.com/**', route => route.fulfill({ contentType: 'text/css', body: '' }));
      await page.route('**/api/user/preferences', route => route.fulfill({ json: { preferences: { theme, liquidGlassMobile: { preset }, liquidGlassDesktop: { preset } } } }));
      await page.route('**/api/projects', async route => {
        const projects = await (await route.fetch()).json();
        const reference = projects.find((project: { sessions?: { id: string }[] }) => project.sessions?.some(session => session.id === 'e2e-main'));
        await route.fulfill({ json: [reference, ...Array.from({ length: 4 }, (_, i) => ({ ...reference, projectId: `layer-project-${i}`, displayName: `Layer project ${i}`, fullPath: `/fixture/layer-${i}`, sessions: [], sessionMeta: { total: 0, hasMore: false } }))] });
      });
      await page.goto('/session/e2e-main');
      if (mobile) await page.getByRole('button', { name: 'Open menu', exact: true }).click();
      const sidebar = page.locator('.sidebar-material');
      const first = sidebar.locator('.sidebar-project-surface').filter({ hasText: 'Layer project 0' });
      await expect.poll(() => first.evaluate(node => node.getBoundingClientRect().left)).toBe(8);
      await first.getByRole('button', { name: 'Project options', exact: true }).click();
      const menu = page.getByRole('menu');
      await expect(menu).not.toHaveAttribute('data-morphing');
      await expect(menu.locator('.lg-menu-content')).toHaveCSS('transform', 'none');
      await page.screenshot({ path: `tmp/project-menu-layer-${mobile}-${theme}-${preset}.png` });
      const neighbor = sidebar.locator('.sidebar-project-surface').filter({ hasText: 'Layer project 1' });
      const trigger = neighbor.getByRole('button', { name: 'Project options', exact: true });
      const bounds = (await trigger.boundingBox())!;
      const point = { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 };
      expect(await menu.evaluate((node, point) => node.contains(document.elementFromPoint(point.x, point.y)), point)).toBe(true);
      await trigger.evaluate(node => {
        (node as HTMLElement).style.setProperty('background', 'repeating-linear-gradient(90deg,#000 0 2px,#fff 2px 4px)', 'important');
        node.querySelector('svg')!.style.visibility = 'hidden';
      });
      const pixels = await sharp(await page.screenshot({ clip: { x: Math.ceil(bounds.x + 4), y: Math.ceil(bounds.y + 4), width: 20, height: 20 } })).removeAlpha().raw().toBuffer();
      const values = Array.from(pixels).filter((_, i) => i % 3 === 0);
      const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
      expect(Math.sqrt(values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / values.length)).toBeLessThan(35);
      await page.keyboard.press('Escape');
      await expect(menu).toHaveCount(0);
      await trigger.click();
      await expect(trigger).toHaveAttribute('aria-expanded', 'true');
      await expect(menu).not.toHaveAttribute('data-morphing');
    });
  }
});
