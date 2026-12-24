import { devices, expect, test } from '@playwright/test';
import sharp from 'sharp';

test.use({ ...devices['Pixel 7'] });

for (const width of [320, 390, 640, 767]) for (const theme of ['light', 'dark']) {
  test(`mobile header has balanced compact spacing at ${width}px in ${theme}`, async ({ page, request, context }) => {
    const credentials = { username: 'codex-e2e', password: 'local-browser-fixture-password' };
    let account = await (await request.post('http://127.0.0.1:3088/api/auth/login', { data: credentials })).json();
    if (!account.success) account = await (await request.post('http://127.0.0.1:3088/api/auth/register', { data: credentials })).json();
    await request.post('http://127.0.0.1:3088/api/user/complete-onboarding', { headers: { Authorization: `Bearer ${account.token}` } });
    await context.addInitScript(token => localStorage.setItem('auth-token', token), account.token);
    await page.route('https://fonts.googleapis.com/**', route => route.fulfill({ contentType: 'text/css', body: '' }));
    await page.route('**/api/user/preferences', route => route.fulfill({ json: { preferences: { theme } } }));
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/session/e2e-main');
    const header = page.locator('header.workspace-header');
    const left = header.getByRole('button', { name: 'Open menu', exact: true });
    const right = header.getByRole('button', { name: /Workspace views:/ });
    await expect(left).toBeVisible();
    await expect(right).toBeVisible();
    await expect(page.locator('[data-slot="composer-text-input"]')).toBeVisible();
    await expect.poll(() => header.evaluate(node => node.getAnimations({ subtree: true }).length)).toBe(0);
    await page.screenshot({ path: `tmp/mobile-header-${width}-${theme}.png` });
    const a = (await left.boundingBox())!;
    const b = (await right.boundingBox())!;
    expect(a.x).toBe(12);
    expect(width - b.x - b.width).toBe(12);
    expect(a.width).toBe(40);
    expect(b.width).toBe(40);
    expect(a.y).toBe(b.y);
    expect(a.y).toBe(12);
    expect((await header.boundingBox())!.height).toBe(0);
    expect(await header.evaluate(node => getComputedStyle(node).backgroundColor)).toBe('rgba(0, 0, 0, 0)');
    await expect(header.locator('h1, h2')).toHaveCount(0);
    expect(await page.evaluate(() => document.elementFromPoint(innerWidth / 2, 25)?.closest('header.workspace-header') === null)).toBe(true);
    const emptyLayout = await page.locator('.chat-messages-pane').evaluate(element => {
      const top = element.querySelector('.scroll-overlay-top-reserve')!.getBoundingClientRect().bottom;
      const bottom = element.querySelector('.scroll-overlay-reserve')!.getBoundingClientRect().top;
      const prompt = element.querySelector('.chat-content-width')!.getBoundingClientRect();
      return { expected: (top + bottom) / 2, actual: (prompt.top + prompt.bottom) / 2 };
    });
    expect(Math.abs(emptyLayout.actual - emptyLayout.expected)).toBeLessThan(2);
    await right.tap();
    const menu = page.getByRole('menu');
    await expect(menu).toHaveClass(/lg-menu-card/);
    await expect(menu).not.toHaveAttribute('data-morphing');
    await expect(menu.locator('.lg-menu-content')).toHaveCSS('transform', 'none');
    const selected = menu.getByRole('menuitem', { name: 'Chat', exact: true });
    await expect(selected.locator('.lucide-message-square')).toBeVisible();
    await expect(selected.locator('.lucide-check')).toHaveCount(0);
    await expect(selected.locator('[data-selected="true"]')).toBeVisible();
    expect(await selected.evaluate(node => getComputedStyle(node).backgroundColor)).not.toBe('rgba(0, 0, 0, 0)');
    const bounds = (await menu.boundingBox())!;
    expect(bounds.x).toBeGreaterThanOrEqual(0);
    expect(bounds.x + bounds.width).toBeLessThanOrEqual(width);
    expect(await menu.evaluate(node => {
      const rect = node.getBoundingClientRect();
      return node.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height - 20));
    })).toBe(true);
    await page.screenshot({ path: `tmp/mobile-views-menu-${width}-${theme}.png` });
    const clip = { x: Math.ceil(bounds.x + 50), y: Math.ceil(bounds.y + bounds.height - 14), width: 80, height: 6 };
    await page.evaluate(clip => {
      const stripes = document.createElement('div');
      stripes.dataset.frostReference = '';
      Object.assign(stripes.style, { position: 'fixed', left: `${clip.x - 8}px`, top: `${clip.y - 20}px`, width: '96px', height: '48px', background: 'repeating-linear-gradient(90deg,#000 0 4px,#fff 4px 8px)', pointerEvents: 'none' });
      document.querySelector('.liquid-main')!.append(stripes);
    }, clip);
    const surface = menu.locator('.lg-menu-surface');
    const contrast = async (blur: number) => {
      await surface.evaluate((node, blur) => (node as HTMLElement).style.setProperty('--lg-blur', `${blur}px`), blur);
      const pixels = await sharp(await page.screenshot({ clip })).removeAlpha().raw().toBuffer();
      const values = Array.from(pixels).filter((_, i) => i % 3 === 0);
      const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
      return Math.sqrt(values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / values.length);
    };
    const clear = await contrast(0);
    const frost = await contrast(12);
    expect(clear).toBeGreaterThan(30);
    expect(frost).toBeLessThan(clear / 3);
    await page.locator('[data-frost-reference]').evaluate(node => node.remove());
    await menu.getByRole('menuitem', { name: 'Files', exact: true }).tap();
    await expect(menu).toHaveCount(0);
    const files = header.getByRole('button', { name: 'Workspace views: Files', exact: true });
    await expect(files.locator('.lucide-folder')).toBeVisible();
    await files.tap();
    await expect(menu).not.toHaveAttribute('data-morphing');
    const selectedFiles = menu.getByRole('menuitem', { name: 'Files', exact: true });
    await expect(selectedFiles.locator('.lucide-folder')).toBeVisible();
    await expect(selectedFiles.locator('[data-selected="true"]')).toBeVisible();
    await page.keyboard.press('Escape');
    await left.tap();
    await expect.poll(() => page.locator('.sidebar-material').evaluate(node => node.getBoundingClientRect().left)).toBe(0);
  });
}
