import { expect, test } from '@playwright/test';

for (const width of [390, 1440]) test(`composer blur setting updates live and survives reload at ${width}px`, async ({ page, context, request }) => {
  const credentials = { username: 'codex-e2e', password: 'local-browser-fixture-password' };
  let account = await (await request.post('/api/auth/login', { data: credentials })).json();
  if (!account.success) account = await (await request.post('/api/auth/register', { data: credentials })).json();
  expect(account.success).toBe(true);
  const headers = { Authorization: `Bearer ${account.token}` };
  await request.post('/api/user/complete-onboarding', { headers });
  const original = (await (await request.get('/api/user/preferences', { headers })).json()).preferences.uiPreferences ?? {};
  await request.patch('/api/user/preferences', { headers, data: { uiPreferences: { ...original, composerGlassBlur: 2 } } });
  await context.addInitScript(token => localStorage.setItem('auth-token', token), account.token);
  await page.route('https://fonts.googleapis.com/**', route => route.fulfill({ contentType: 'text/css', body: '' }));
  await page.setViewportSize({ width, height: 1000 });
  try {
    await page.goto('/session/e2e-main');
    const warp = page.locator('[data-composer-glass] .glass__warp');
    await expect(warp).toHaveCSS('backdrop-filter', 'blur(2px) saturate(1)');
    const openSettings = async () => {
      const settings = page.getByRole('button', { name: 'Settings', exact: true });
      if (width < 768 && !await settings.isVisible()) await page.getByRole('button', { name: 'Open menu', exact: true }).click();
      await settings.click();
      await page.getByRole('dialog', { name: 'Settings', exact: true }).getByRole('button', { name: 'Appearance', exact: true }).click();
    };
    await openSettings();
    const dialog = page.getByRole('dialog', { name: 'Settings', exact: true });
    const slider = dialog.getByRole('slider', { name: 'Background blur', exact: true });
    await expect(slider).toHaveValue('2');
    await slider.focus(); await slider.press('End');
    await expect(slider).toHaveValue('12');
    await expect(warp).toHaveCSS('backdrop-filter', 'blur(12px) saturate(1)');
    // A boolean UI preference must not overwrite the numeric appearance setting.
    await dialog.getByRole('switch', { name: 'Keep projects expanded', exact: true }).click();
    await expect.poll(async () => (await (await request.get('/api/user/preferences', { headers })).json()).preferences.uiPreferences.composerGlassBlur).toBe(12);
    const bounds = (await slider.boundingBox())!;
    expect(bounds.x).toBeGreaterThanOrEqual(0);
    expect(bounds.x + bounds.width).toBeLessThanOrEqual(width);
    await page.screenshot({ path: `tmp/composer-glass-settings-${width}.png` });
    await page.keyboard.press('Escape');
    await page.reload();
    await expect(warp).toHaveCSS('backdrop-filter', 'blur(12px) saturate(1)');
    await openSettings();
    await expect(slider).toHaveValue('12');
    await slider.focus(); await slider.press('Home');
    await expect(warp).toHaveCSS('backdrop-filter', 'blur(0px) saturate(1)');
    await expect.poll(async () => (await (await request.get('/api/user/preferences', { headers })).json()).preferences.uiPreferences.composerGlassBlur).toBe(0);
  } finally {
    await request.patch('/api/user/preferences', { headers, data: { uiPreferences: original } });
  }
});
