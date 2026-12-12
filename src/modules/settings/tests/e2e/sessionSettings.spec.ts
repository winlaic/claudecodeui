import { expect, test } from '@playwright/test';

for (const width of [1280, 390]) test(`conversation settings preserve automatic titles outside permissions at ${width}px`, async ({ page, context, request }) => {
  const credentials = { username: 'codex-e2e', password: 'local-browser-fixture-password' };
  let account = await (await request.post('http://127.0.0.1:3088/api/auth/login', { data: credentials })).json();
  if (!account.success) account = await (await request.post('http://127.0.0.1:3088/api/auth/register', { data: credentials })).json();
  expect(account.success).toBe(true);
  const headers = { Authorization: `Bearer ${account.token}` };
  await request.post('http://127.0.0.1:3088/api/user/complete-onboarding', { headers });
  const preferencesUrl = 'http://127.0.0.1:3088/api/user/preferences';
  const original = (await (await request.get(preferencesUrl, { headers })).json()).preferences;
  expect((await request.patch(preferencesUrl, { headers, data: { codexAutoTitles: false } })).ok()).toBe(true);
  await context.addInitScript(token => localStorage.setItem('auth-token', token), account.token);
  await page.setViewportSize({ width, height: 900 });

  try {
    await page.goto('/session/e2e-main');
    await expect(page.locator('textarea').last()).toBeVisible();
    const openSettings = async () => {
      const settings = page.getByRole('button', { name: 'Settings', exact: true });
      // Closing the settings dialog preserves the mobile drawer's open state.
      if (width < 768 && !await settings.isVisible()) await page.getByRole('button', { name: 'Open menu', exact: true }).click();
      await settings.click();
    };
    await openSettings();
    const dialog = page.getByRole('dialog', { name: 'Settings', exact: true });
    await dialog.getByRole('button', { name: 'Conversations', exact: true }).click();
    const automaticTitles = dialog.getByRole('switch', { name: 'Generate Codex conversation titles', exact: true });
    await expect(automaticTitles).toHaveAttribute('aria-checked', 'false');
    await automaticTitles.click();
    await expect.poll(async () => (await (await request.get(preferencesUrl, { headers })).json()).preferences.codexAutoTitles).toBe(true);
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);

    await openSettings();
    await dialog.getByRole('button', { name: 'Conversations', exact: true }).click();
    await expect(automaticTitles).toHaveAttribute('aria-checked', 'true');
    await dialog.getByRole('button', { name: 'Agents', exact: true }).click();
    await dialog.getByRole('button', { name: /Codex/ }).first().click();
    await dialog.getByRole('tab', { name: 'Permissions', exact: true }).click();
    await expect(dialog.getByText('Generate Codex conversation titles', { exact: true })).toHaveCount(0);
    await expect(dialog.getByRole('radio')).toHaveCount(3);
    console.log(JSON.stringify({ width, initialAutoTitles: false, persistedAutoTitles: true, permissionControls: 3 }));
  } finally {
    await request.patch(preferencesUrl, { headers, data: { codexAutoTitles: original?.codexAutoTitles ?? true } });
  }
});
