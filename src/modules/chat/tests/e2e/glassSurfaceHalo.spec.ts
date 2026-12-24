import { expect, test } from '@playwright/test';
import type { Locator } from '@playwright/test';

for (const width of [390, 1440]) for (const theme of ['light', 'dark'] as const) {
  test(`glass halos track nested tint and selection at ${width}px in ${theme}`, async ({ page, context, request }) => {
    const credentials = { username: 'codex-e2e', password: 'local-browser-fixture-password' };
    let account = await (await request.post('/api/auth/login', { data: credentials })).json();
    if (!account.success) account = await (await request.post('/api/auth/register', { data: credentials })).json();
    expect(account.success).toBe(true);
    await request.post('/api/user/complete-onboarding', { headers: { Authorization: `Bearer ${account.token}` } });
    await context.addInitScript(token => localStorage.setItem('auth-token', token), account.token);
    await page.route('https://fonts.googleapis.com/**', route => route.fulfill({ contentType: 'text/css', body: '' }));
    let strength = 1;
    await page.route('**/api/user/preferences', route => route.fulfill({ json: { preferences: {
      theme, liquidGlassDesktop: { textHalo: strength }, liquidGlassMobile: { textHalo: strength },
    } } }));
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/session/e2e-main');
    await expect(page.locator('[data-slot="composer-text-input"]')).toBeVisible();
    // Compare against independent source-over painting of CSS colours, without sampling page pixels.
    const check = async (target: Locator, colors: string[]) => {
      const expected = await page.evaluate(colors => {
        const canvas = document.createElement('canvas');
        const ctx = canvas.getContext('2d')!;
        for (const color of colors) { ctx.fillStyle = color; ctx.fillRect(0, 0, 1, 1); }
        const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
        return [r, g, b];
      }, colors);
      await expect.poll(() => target.evaluate((node, expected) => {
        const color = getComputedStyle(node).getPropertyValue('--glass-text-halo-color');
        const canvas = document.createElement('canvas');
        const ctx = canvas.getContext('2d')!;
        ctx.fillStyle = color; ctx.fillRect(0, 0, 1, 1);
        const actual = ctx.getImageData(0, 0, 1, 1).data;
        return Math.max(...expected.map((value, index) => Math.abs(value - actual[index])));
      }, expected)).toBeLessThanOrEqual(1);
    };
    if (width < 768) await page.getByRole('button', { name: 'Open menu', exact: true }).click();
    const panel = page.locator('.lg-sidebar-panel');
    const sidebarColor = await panel.evaluate(node => {
      const color = getComputedStyle(node).getPropertyValue('--lg-sidebar-glass');
      return `rgb(from ${color} r g b / 1)`;
    });
    const search = page.locator('.sidebar-material .lg-input');
    const searchColor = await search.evaluate(node => getComputedStyle(node).backgroundColor);
    await check(search.locator('input'), [sidebarColor, searchColor]);
    await search.evaluate(node => (node as HTMLElement).style.backgroundColor = 'rgb(80 130 170 / .5)');
    await check(search.locator('input'), [sidebarColor, 'rgb(80 130 170 / .5)']);
    await search.evaluate(node => (node as HTMLElement).style.removeProperty('background-color'));
    const picker = page.getByRole('radiogroup', { name: 'Sidebar view', exact: true });
    const selected = picker.getByRole('radio', { checked: true }).locator('.lg-tab-text');
    const trackColors = await picker.evaluate(node => {
      const glass = getComputedStyle(node.querySelector('.lg-tab-bar-glass')!);
      const thumb = getComputedStyle(node.querySelector('.lg-segmented-thumb')!);
      return [glass.backgroundColor, ...(node.querySelector('.lg-tab-bar-glass')!.hasAttribute('data-within') ? [] : [glass.getPropertyValue('--lg-segment-track')]), thumb.backgroundColor];
    });
    await check(selected, [sidebarColor, ...trackColors]);
    if (width < 768) await page.getByRole('button', { name: 'Close sidebar', exact: true }).click({ position: { x: width - 10, y: 200 } });
    if (width < 768) await page.locator('[data-slot="composer-text-input"]').focus();
    await page.getByRole('button', { name: 'Select model, approval policy and reasoning effort', exact: true }).click();
    const menu = page.getByRole('menu');
    await expect(menu).not.toHaveAttribute('data-morphing');
    await expect(menu.locator('.lg-menu-content')).toHaveCSS('transform', 'none');
    const item = menu.locator('.lg-menu-item:has([data-selected="true"])').first();
    const menuColors = await item.evaluate(node => {
      const card = node.closest('.lg-menu-card')!;
      return [getComputedStyle(card.querySelector('.lg-menu-surface')!).backgroundColor, getComputedStyle(node).backgroundColor];
    });
    const base = theme === 'dark' ? '#26384f' : '#fff';
    await check(item, [base, ...menuColors]);
    const actualHalo = await item.evaluate(node => ({ color: getComputedStyle(node).getPropertyValue('--glass-text-halo-color'), shadow: getComputedStyle(node).textShadow }));
    const expectedShadow = await page.evaluate(color => {
      const probe = document.createElement('span');
      probe.style.textShadow = `0 0 1.5px rgb(from ${color} r g b / .8), 0 0 5px rgb(from ${color} r g b / .5)`;
      document.body.append(probe);
      const shadow = getComputedStyle(probe).textShadow;
      probe.remove(); return shadow;
    }, actualHalo.color);
    expect(actualHalo.shadow).toBe(expectedShadow);
    const hover = menu.locator('.lg-menu-item').filter({ hasNot: page.locator('[data-selected="true"]') }).first();
    await hover.hover();
    const hoverColors = await hover.evaluate(node => {
      const card = node.closest('.lg-menu-card')!;
      const style = getComputedStyle(node);
      return [getComputedStyle(card.querySelector('.lg-menu-surface')!).backgroundColor, style.backgroundColor,
        ...(card.hasAttribute('data-scrubbing') ? [style.getPropertyValue('--lg-highlight')] : [])];
    });
    await check(hover, [base, ...hoverColors]);
    await expect(page.locator('.composer-send-primary')).toHaveCSS('text-shadow', 'none');
    await page.screenshot({ path: `tmp/glass-surface-halo-${width}-${theme}.png` });
    await page.keyboard.press('Escape');
    await expect(menu).toHaveCount(0);
    await expect.poll(() => page.evaluate(() => document.getAnimations().filter(animation => animation.playState === 'running' && animation.effect?.getTiming().iterations !== Infinity).length)).toBe(0);
    expect(await page.evaluate(async () => {
      let changes = 0;
      const observer = new MutationObserver(records => {
        changes += records.filter(record => {
          const node = record.target as HTMLElement;
          if (!node.hasAttribute('data-glass-halo-surface')) return false;
          const before = record.oldValue?.match(/--glass-text-halo-color:\s*([^;]+)/)?.[1];
          return before !== node.style.getPropertyValue('--glass-text-halo-color');
        }).length;
      });
      observer.observe(document.documentElement, { subtree: true, attributes: true, attributeOldValue: true, attributeFilter: ['style'] });
      await new Promise(resolve => setTimeout(resolve, 250));
      observer.disconnect();
      return changes;
    })).toBe(0);
    strength = 0;
    await page.reload();
    await expect(page.locator('[data-slot="composer-text-input"]')).toBeVisible();
    await expect(page.locator('[data-glass-halo-surface]')).toHaveCount(0);
    await expect(page.locator('.composer-controls-menu-trigger')).toHaveCSS('text-shadow', 'none');
  });
}
