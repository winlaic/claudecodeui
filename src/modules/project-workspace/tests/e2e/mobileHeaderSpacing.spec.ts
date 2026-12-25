import { devices, expect, test } from '@playwright/test';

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
    const picker = header.getByRole('radiogroup', { name: 'Workspace views' });
    await expect(picker).toHaveClass(/lg-segmented/);
    await expect.poll(() => picker.evaluate(node => node.getAnimations().filter(animation => animation.playState === 'running').length)).toBe(0);
    const bounds = (await picker.boundingBox())!;
    expect(bounds.x).toBeGreaterThanOrEqual(a.x + a.width + 12);
    expect(bounds.x + bounds.width).toBeLessThanOrEqual(width - 12);
    await expect(picker.getByRole('radio', { name: 'Chat', exact: true })).toHaveAttribute('aria-checked', 'true');
    await page.screenshot({ path: `tmp/mobile-views-expanded-${width}-${theme}.png` });
    await picker.getByRole('radio', { name: 'Files', exact: true }).tap();
    await expect(picker).toHaveCount(0);
    const files = header.getByRole('button', { name: 'Workspace views: Files', exact: true });
    await expect(files.locator('.lucide-folder')).toBeVisible();
    await files.tap();
    await expect(picker).toBeVisible();
    await expect(picker.getByRole('radio', { name: 'Files', exact: true })).toHaveAttribute('aria-checked', 'true');
    await page.keyboard.press('Escape');
    await expect(picker).toHaveCount(0);
    await left.tap();
    await expect.poll(() => page.locator('.sidebar-material').evaluate(node => node.getBoundingClientRect().left)).toBe(0);
  });
}
