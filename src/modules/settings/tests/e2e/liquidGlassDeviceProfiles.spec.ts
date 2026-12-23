import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

test('one account stores independent desktop and mobile glass profiles, with low effects on new tablets', async ({ browser, request }) => {
  test.setTimeout(120_000);
  const credentials = { username: 'codex-e2e', password: 'local-browser-fixture-password' };
  let account = await (await request.post('/api/auth/login', { data: credentials })).json();
  if (!account.success) account = await (await request.post('/api/auth/register', { data: credentials })).json();
  expect(account.success).toBe(true);
  const headers = { Authorization: `Bearer ${account.token}` };
  await request.post('/api/user/complete-onboarding', { headers });
  const url = 'http://127.0.0.1:3088/api/user/preferences';
  const original = (await (await request.get(url, { headers })).json()).preferences;
  const devices = [
    { userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36', width: 1440, hasTouch: false },
    { userAgent: 'Mozilla/5.0 (Linux; Android 14; SM-X910) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36', width: 820, hasTouch: true },
    { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1', width: 390, hasTouch: true },
    { userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/18.0 Safari/605.1.15', width: 1024, hasTouch: true },
  ];
  const contexts = await Promise.all(devices.map(({ width, ...options }) => browser.newContext({ ...options, baseURL: 'http://127.0.0.1:5188', viewport: { width, height: 1100 }, locale: 'en-US' })));
  const openAppearance = async (page: Page) => {
    await expect(page.locator('[data-slot="composer-text-input"]')).toBeVisible();
    const settings = page.getByRole('button', { name: 'Settings', exact: true });
    if (!await settings.isVisible()) await page.getByRole('button', { name: 'Open menu', exact: true }).click();
    await settings.click();
    const dialog = page.getByRole('dialog', { name: 'Settings', exact: true });
    await dialog.getByRole('button', { name: 'Appearance', exact: true }).click();
    return dialog;
  };
  try {
    await request.patch(url, { headers, data: { theme: 'light', uiPreferences: { ...original?.uiPreferences, liquidGlass: { blur: 2 } }, liquidGlassDesktop: null, liquidGlassMobile: null } });
    for (const context of contexts) {
      await context.addInitScript(token => {
        localStorage.setItem('auth-token', token);
        if (navigator.maxTouchPoints) Object.defineProperty(navigator, 'maxTouchPoints', { value: 5 });
      }, account.token);
      await context.route('https://fonts.googleapis.com/**', route => route.fulfill({ contentType: 'text/css', body: '' }));
    }
    const desktop = await contexts[0].newPage();
    const tablet = await contexts[1].newPage();
    await desktop.goto('/session/e2e-main');
    await expect(desktop.locator('[data-composer-glass]')).toHaveCSS('--lg-blur', '2px');
    await tablet.goto('/session/e2e-main');
    await expect(tablet.locator('html')).toHaveAttribute('data-glisse-refraction', 'off');
    await expect(tablet.locator('[data-composer-glass]')).toHaveCSS('--lg-blur', '1.5px');
    let dialog = await openAppearance(tablet);
    await expect(dialog.getByText('Saved for phones and tablets on this account.', { exact: false })).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Restore defaults' })).toBeDisabled();
    await dialog.getByRole('button', { name: /Effects preset/ }).click();
    await dialog.getByRole('menuitem', { name: 'Full effects', exact: true }).click();
    await expect.poll(async () => (await (await request.get(url, { headers })).json()).preferences.liquidGlassMobile?.preset).toBe('full');
    dialog = await openAppearance(desktop);
    await dialog.getByRole('button', { name: /Effects preset/ }).click();
    await dialog.getByRole('menuitem', { name: 'Low effects', exact: true }).click();
    await expect.poll(async () => (await (await request.get(url, { headers })).json()).preferences.liquidGlassDesktop?.preset).toBe('low');
    for (const context of contexts.slice(1)) {
      const page = await context.newPage();
      await page.goto('/session/e2e-main');
      await expect(page.locator('[data-slot="composer-text-input"]')).toBeVisible();
      dialog = await openAppearance(page);
      await expect(dialog.getByRole('button', { name: /Effects preset/ })).toContainText('Full effects');
      await expect(page.locator('html')).not.toHaveAttribute('data-glisse-refraction');
      await page.screenshot({ path: `tmp/glass-device-${devices[contexts.indexOf(context)].width}.png` });
    }
    await tablet.reload();
    dialog = await openAppearance(tablet);
    await dialog.getByRole('button', { name: 'Restore defaults' }).click();
    await expect(tablet.locator('html')).toHaveAttribute('data-glisse-refraction', 'off');
    await expect.poll(async () => (await (await request.get(url, { headers })).json()).preferences.liquidGlassMobile?.preset).toBe('low');
    const saved = (await (await request.get(url, { headers })).json()).preferences;
    expect(saved.liquidGlassDesktop.preset).toBe('low');
    expect(saved.uiPreferences.liquidGlass).toEqual({ blur: 2 });
  } finally {
    await Promise.all(contexts.map(context => context.close()));
    await request.patch(url, { headers, data: { theme: original?.theme ?? 'light', uiPreferences: original?.uiPreferences ?? {}, liquidGlassDesktop: original?.liquidGlassDesktop ?? null, liquidGlassMobile: original?.liquidGlassMobile ?? null } });
  }
});
