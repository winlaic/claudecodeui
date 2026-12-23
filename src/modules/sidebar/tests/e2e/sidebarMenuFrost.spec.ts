import { expect, test } from '@playwright/test';
import sharp from 'sharp';

for (const width of [390, 1440]) for (const theme of ['light', 'dark'] as const) for (const preset of ['full', 'low']) {
  test(`sidebar menus frost their backdrop at ${width}px in ${theme} with ${preset} effects`, async ({ page, request, context }) => {
    const credentials = { username: 'codex-e2e', password: 'local-browser-fixture-password' };
    let account = await (await request.post('http://127.0.0.1:3088/api/auth/login', { data: credentials })).json();
    if (!account.success) account = await (await request.post('http://127.0.0.1:3088/api/auth/register', { data: credentials })).json();
    await request.post('http://127.0.0.1:3088/api/user/complete-onboarding', { headers: { Authorization: `Bearer ${account.token}` } });
    await context.addInitScript(token => localStorage.setItem('auth-token', token), account.token);
    await page.route('https://fonts.googleapis.com/**', route => route.fulfill({ contentType: 'text/css', body: '' }));
    await page.route('**/api/user/preferences', route => route.fulfill({ json: { preferences: {
      theme, liquidGlassDesktop: { preset }, liquidGlassMobile: { preset },
    } } }));
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/session/e2e-main');
    if (width < 768) await page.getByRole('button', { name: 'Open menu', exact: true }).click();
    const sidebar = page.locator('.sidebar-material');
    const panel = page.locator('.workspace-sidebar-layout .lg-sidebar-panel');
    await expect(panel).toHaveCSS('backdrop-filter', 'none');
    await expect.poll(() => panel.evaluate(node => getComputedStyle(node, '::before').backdropFilter)).toContain('blur(1.5px)');
    const session = sidebar.locator('[data-session-id="e2e-main"] .sidebar-session-row');
    const heading = sidebar.locator('.sidebar-project-surface').first();
    for (const kind of ['project', 'session']) {
      const row = kind === 'project' ? heading : session;
      await row.hover();
      await row.getByRole('button', { name: kind === 'project' ? 'Project options' : 'Session options for Browser fixture', exact: true }).click();
      const menu = page.getByRole('menu');
      await expect(menu).not.toHaveAttribute('data-morphing');
      await expect(menu.locator('.lg-menu-content')).toHaveCSS('transform', 'none');
      const surface = menu.locator('.lg-menu-surface');
      await expect(surface).toHaveCSS('transform', 'none');
      await expect(surface).toHaveCSS('backdrop-filter', /blur\(12px\)/);
      await page.screenshot({ path: `tmp/sidebar-${kind}-menu-${width}-${theme}-${preset}.png` });
      const bounds = (await menu.boundingBox())!;
      const clip = { x: Math.ceil(bounds.x + 35), y: Math.ceil(bounds.y + bounds.height - 14), width: 100, height: 6 };
      // A high-frequency reference catches a sharp backdrop even when computed blur() looks correct.
      await sidebar.evaluate((node, clip) => {
        const stripes = document.createElement('div');
        stripes.setAttribute('data-menu-frost-reference', '');
        Object.assign(stripes.style, { position: 'fixed', left: `${clip.x - 8}px`, top: `${clip.y - 24}px`, width: `${clip.width + 16}px`, height: '54px', background: 'repeating-linear-gradient(90deg,#000 0 4px,#fff 4px 8px)', pointerEvents: 'none' });
        node.prepend(stripes);
      }, clip);
      const contrast = async (blur: number) => {
        await surface.evaluate((node, blur) => (node as HTMLElement).style.setProperty('--lg-blur', `${blur}px`), blur);
        await expect(surface).toHaveCSS('backdrop-filter', new RegExp(`blur\\(${blur}px\\)`));
        const pixels = await sharp(await page.screenshot({ clip })).removeAlpha().raw().toBuffer();
        const values = Array.from(pixels).filter((_, i) => i % 3 === 0);
        const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
        return Math.sqrt(values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / values.length);
      };
      const clear = await contrast(0);
      const frosted = await contrast(12);
      expect(clear).toBeGreaterThan(30);
      expect(frosted).toBeLessThan(clear / 3);
      await sidebar.locator('[data-menu-frost-reference]').evaluate(node => node.remove());
      await page.keyboard.press('Escape');
      await expect(menu).toHaveCount(0);
    }
  });
}
