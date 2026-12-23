import { expect, test } from '@playwright/test';

for (const width of [390, 1440]) for (const theme of ['light', 'dark'] as const) {
  test(`glass text has a restrained ${theme} halo at ${width}px`, async ({ page, context, request }) => {
    const credentials = { username: 'codex-e2e', password: 'local-browser-fixture-password' };
    let account = await (await request.post('http://127.0.0.1:3088/api/auth/login', { data: credentials })).json();
    if (!account.success) account = await (await request.post('http://127.0.0.1:3088/api/auth/register', { data: credentials })).json();
    await request.post('http://127.0.0.1:3088/api/user/complete-onboarding', { headers: { Authorization: `Bearer ${account.token}` } });
    await context.addInitScript(token => localStorage.setItem('auth-token', token), account.token);
    await page.route('https://fonts.googleapis.com/**', route => route.fulfill({ contentType: 'text/css', body: '' }));
    await page.route('**/api/user/preferences', route => route.fulfill({ json: { preferences: { theme } } }));
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/session/e2e-main');
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
    const color = theme === 'dark' ? '23, 31, 48' : '255, 255, 255';
    const halo = `rgba(${color}, 0.65) 0px 0px 1px, rgba(${color}, 0.35) 0px 0px 4px`;
    const editor = page.locator('[data-slot="composer-text-input"]');
    await editor.clear();
    await expect(page.locator('[data-slot="prompt-input-placeholder"]')).toHaveCSS('text-shadow', halo);
    await expect(page.locator('.composer-controls-menu-trigger')).toHaveCSS('text-shadow', halo);
    await expect(page.locator('.composer-send-primary svg').first()).toHaveCSS('text-shadow', 'none');
    await expect(page.locator('.liquid-main')).toHaveCSS('text-shadow', 'none');
    if (width < 768) await page.getByRole('button', { name: 'Open menu', exact: true }).click();
    const search = page.locator('.sidebar-material .lg-input input');
    await expect(search).toHaveCSS('text-shadow', halo);
    expect(await search.evaluate(node => getComputedStyle(node, '::placeholder').textShadow)).toBe(halo);
    await expect(page.locator('.sidebar-mode-switch .lg-tab-text').first()).toHaveCSS('text-shadow', halo);
    if (width < 768) {
      await page.getByRole('button', { name: 'Close sidebar', exact: true }).click({ position: { x: width - 10, y: 200 } });
      await expect(page.locator('.sidebar-material')).toBeHidden();
    }
    await editor.fill('玻璃上的文字 · Glass text readability');
    await expect(editor.locator('.cm-line').first()).toHaveCSS('text-shadow', halo);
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
    await expect(menu.locator('.lg-menu-item').first()).toHaveCSS('text-shadow', halo);
    await expect(menu.locator('svg').first()).toHaveCSS('text-shadow', 'none');
    await page.screenshot({ path: `tmp/glass-text-halo-${width}-${theme}-menu.png` });
  });
}
