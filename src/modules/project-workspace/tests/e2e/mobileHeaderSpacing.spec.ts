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
    expect(a.x).toBe(8);
    expect(width - b.x - b.width).toBe(8);
    expect(a.width).toBe(40);
    expect(b.width).toBe(40);
    expect(a.y).toBe(b.y);
    await right.tap();
    const menu = page.getByRole('menu');
    await expect(menu).not.toHaveAttribute('data-morphing');
    const bounds = (await menu.boundingBox())!;
    expect(bounds.x).toBeGreaterThanOrEqual(0);
    expect(bounds.x + bounds.width).toBeLessThanOrEqual(width);
    await page.keyboard.press('Escape');
    await left.tap();
    await expect.poll(() => page.locator('.sidebar-material').evaluate(node => node.getBoundingClientRect().left)).toBe(0);
  });
}
