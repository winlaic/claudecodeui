import { expect, test } from '@playwright/test';
import sharp from 'sharp';

for (const width of [390, 1440]) for (const theme of ['light', 'dark'] as const) {
  test(`glass text and icons retain their ${theme} halo beyond the editor clip at ${width}px`, async ({ page, context, request }) => {
    const credentials = { username: 'codex-e2e', password: 'local-browser-fixture-password' };
    let account = await (await request.post('http://127.0.0.1:3088/api/auth/login', { data: credentials })).json();
    if (!account.success) account = await (await request.post('http://127.0.0.1:3088/api/auth/register', { data: credentials })).json();
    await request.post('http://127.0.0.1:3088/api/user/complete-onboarding', { headers: { Authorization: `Bearer ${account.token}` } });
    await context.addInitScript(token => localStorage.setItem('auth-token', token), account.token);
    await page.route('https://fonts.googleapis.com/**', route => route.fulfill({ contentType: 'text/css', body: '' }));
    let strength = 1;
    await page.route('**/api/user/preferences', route => route.fulfill({ json: { preferences: { theme, liquidGlassDesktop: { preset: 'custom', textHalo: strength } } } }));
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/session/e2e-main');
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
    const haloFor = async (tint: string) => page.evaluate(tint => {
      const probe = document.createElement('span');
      probe.style.textShadow = `0 0 1.5px rgb(from ${tint} r g b / .8), 0 0 5px rgb(from ${tint} r g b / .5)`;
      document.body.append(probe);
      const shadow = getComputedStyle(probe).textShadow;
      probe.remove();
      return shadow;
    }, tint);
    const halo = await haloFor(theme === 'dark' ? '#26384f' : '#ffffff');
    const editor = page.locator('[data-slot="composer-text-input"]');
    await editor.clear();
    await expect(page.locator('[data-slot="prompt-input-placeholder"]')).toHaveCSS('filter', /drop-shadow/);
    await expect(page.locator('.composer-controls-menu-trigger')).toHaveCSS('text-shadow', halo);
    await expect(page.locator('.composer-send-primary svg').first()).toHaveCSS('text-shadow', 'none');
    await expect(page.locator('.composer-send-primary svg').first()).toHaveCSS('filter', 'none');
    await expect(page.locator('.composer-send-primary')).toHaveCSS('text-shadow', 'none');
    await expect(page.locator('[data-slot="composer-attachment-trigger"] svg')).toHaveCSS('filter', /drop-shadow/);
    await expect(page.locator('.liquid-main')).toHaveCSS('text-shadow', 'none');
    if (width < 768) await page.getByRole('button', { name: 'Open menu', exact: true }).click();
    const search = page.locator('.sidebar-material .lg-input input');
    const create = page.locator('.sidebar-material').getByRole('button', { name: 'Create new project', exact: true });
    await expect(create.locator('svg')).toHaveCSS('filter', 'none');
    await expect(create).toHaveCSS('text-shadow', 'none');
    await expect(page.locator('.sidebar-material [data-glass-halo="off"] svg')).toHaveCSS('filter', 'none');
    await expect(page.locator('.sidebar-material button:has(svg.lucide-refresh-cw) svg').first()).toHaveCSS('filter', /drop-shadow/);
    await expect(search).toHaveCSS('filter', /drop-shadow/);
    expect(await search.evaluate(node => getComputedStyle(node, '::placeholder').textShadow)).toBe('none');
    const sidebarTint = await page.locator('.lg-sidebar-panel').evaluate(node => getComputedStyle(node).getPropertyValue('--lg-sidebar-glass'));
    const sidebarHalo = await haloFor(sidebarTint);
    const selectedSegment = page.getByRole('radiogroup', { name: 'Sidebar view', exact: true }).getByRole('radio', { checked: true }).locator('.lg-tab-text');
    await expect.poll(async () => {
      const color = await selectedSegment.evaluate(node => getComputedStyle(node).getPropertyValue('--glass-text-halo-color'));
      return await selectedSegment.evaluate(node => getComputedStyle(node).textShadow) === await haloFor(color);
    }).toBe(true);
    await expect(page.locator('.sidebar-project-title').first()).toHaveCSS('text-shadow', sidebarHalo);
    const panel = page.locator('.lg-sidebar-panel');
    await panel.evaluate(node => (node as HTMLElement).style.setProperty('--lg-sidebar-glass', '#65778799'));
    await expect(page.locator('.sidebar-project-title').first()).toHaveCSS('text-shadow', await haloFor('#65778799'));
    await panel.evaluate(node => (node as HTMLElement).style.removeProperty('--lg-sidebar-glass'));
    const heading = page.locator('.sidebar-project-surface').first();
    await heading.hover();
    await heading.getByRole('button', { name: 'Project options', exact: true }).click();
    const sidebarMenu = page.getByRole('menu');
    await expect(sidebarMenu).not.toHaveAttribute('data-morphing');
    const sidebarOption = sidebarMenu.locator('.lg-menu-item').first();
    await expect.poll(async () => {
      const color = await sidebarOption.evaluate(node => getComputedStyle(node).getPropertyValue('--glass-text-halo-color'));
      return await sidebarOption.evaluate(node => getComputedStyle(node).textShadow) === await haloFor(color);
    }).toBe(true);
    await page.keyboard.press('Escape');
    await expect(sidebarMenu).toHaveCount(0);
    await page.locator('.sidebar-material').screenshot({ path: `tmp/glass-sidebar-halo-${width}-${theme}.png` });
    if (width < 768) {
      await page.getByRole('button', { name: 'Close sidebar', exact: true }).click({ position: { x: width - 10, y: 200 } });
      await expect(page.locator('.sidebar-material')).toBeHidden();
    }
    await editor.fill('玻璃上的文字 · Glass text readability');
    await expect(editor.locator('.cm-line').first()).toHaveCSS('text-shadow', 'none');
    await expect(page.locator('.composer-editor .cm-scroller')).toHaveCSS('filter', /drop-shadow/);
    const surface = page.locator('.composer-editor-surface');
    await surface.screenshot({ path: `tmp/glass-text-halo-${width}-${theme}-plain.png` });
    // Similar-luminance patches behind the live glass expose contrast without changing text colours.
    await surface.evaluate(node => {
      (node as HTMLElement).style.background = 'repeating-linear-gradient(110deg,#fafafa 0 70px,#76849a 70px 140px,#171f30 140px 210px)';
    });
    await surface.screenshot({ path: `tmp/glass-text-halo-${width}-${theme}-busy.png` });
    await page.getByRole('button', { name: 'Select model, approval policy and reasoning effort' }).click();
    const menu = page.getByRole('menu');
    await expect(menu).not.toHaveAttribute('data-morphing');
    await expect(menu.locator('.lg-menu-content')).toHaveCSS('transform', 'none');
    const menuOption = menu.locator('.lg-menu-item').first();
    await expect.poll(async () => {
      const color = await menuOption.evaluate(node => getComputedStyle(node).getPropertyValue('--glass-text-halo-color'));
      return await menuOption.evaluate(node => getComputedStyle(node).textShadow) === await haloFor(color);
    }).toBe(true);
    await expect(menu.locator('svg').first()).toHaveCSS('text-shadow', 'none');
    await expect(menu.locator('svg').first()).toHaveCSS('filter', /drop-shadow/);
    await page.screenshot({ path: `tmp/glass-text-halo-${width}-${theme}-menu.png` });
    await page.keyboard.press('Escape');
    strength = 10;
    await page.reload();
    await editor.fill('HHHHH 光晕边界\n多行输入与滚动保持正常');
    await surface.evaluate((node, theme) => { (node as HTMLElement).style.background = theme === 'dark' ? '#ddd' : '#333'; }, theme);
    const scroller = page.locator('.composer-editor .cm-scroller');
    await expect(scroller).toHaveCSS('overflow', 'auto');
    // Locator screenshots wait for the composer's height animation before measuring the pixel strip.
    await surface.screenshot({ path: `tmp/glass-content-halo-${width}-${theme}-10x.png` });
    await expect(page.locator('.composer-send-primary svg').first()).toHaveCSS('filter', 'none');
    const rect = (await scroller.boundingBox())!;
    // Pixels outside the scrollport catch an actual clipped halo even if CSS reports a filter.
    const clip = { x: Math.floor(rect.x - 5), y: Math.ceil(rect.y + 10), width: 5, height: 20 };
    const pixels = async () => sharp(await page.screenshot({ clip })).removeAlpha().raw().toBuffer();
    const withHalo = await pixels();
    await scroller.evaluate(node => { (node as HTMLElement).style.filter = 'none'; });
    const withoutHalo = await pixels();
    const difference = withHalo.reduce((sum, value, i) => sum + Math.abs(value - withoutHalo[i]), 0) / withHalo.length;
    expect(difference).toBeGreaterThan(2);
    await scroller.evaluate(node => { (node as HTMLElement).style.removeProperty('filter'); });
    await editor.fill(Array.from({ length: 40 }, (_, i) => `第 ${i + 1} 行 · Scrollable draft`).join('\n'));
    expect(await scroller.evaluate(node => node.scrollHeight > node.clientHeight)).toBe(true);
    await scroller.evaluate(node => { node.scrollTop = node.scrollHeight; });
    await expect.poll(() => scroller.evaluate(node => node.scrollTop)).toBeGreaterThan(0);
  });
}
