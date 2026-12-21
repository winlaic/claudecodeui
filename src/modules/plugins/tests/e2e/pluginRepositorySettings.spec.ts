import { expect, test } from '@playwright/test';

for (const width of [390, 1440]) test(`plugin repositories persist through the real server at ${width}px`, async ({ page, context, request }) => {
  const credentials = { username: 'codex-e2e', password: 'local-browser-fixture-password' };
  let account = await (await request.post('http://127.0.0.1:3088/api/auth/login', { data: credentials })).json();
  if (!account.success) account = await (await request.post('http://127.0.0.1:3088/api/auth/register', { data: credentials })).json();
  expect(account.success).toBe(true);
  const headers = { Authorization: `Bearer ${account.token}` };
  await request.post('http://127.0.0.1:3088/api/user/complete-onboarding', { headers });
  await context.addInitScript(token => localStorage.setItem('auth-token', token), account.token);
  await page.route('https://fonts.googleapis.com/**', route => route.fulfill({ contentType: 'text/css', body: '' }));
  await page.setViewportSize({ width, height: 900 });
  const original = { url: 'https://github.com/winlaic/cloudcli-plugin-terminal', branch: 'fix/host-transport-terminal-rendering' };
  const url = 'http://127.0.0.1:3088/api/plugins/web-terminal/source';
  expect((await request.put(url, { headers, data: original })).ok()).toBe(true);
  const openPlugins = async () => {
    const settings = page.getByRole('button', { name: 'Settings', exact: true });
    if (width < 768 && !await settings.isVisible()) await page.getByRole('button', { name: 'Open menu', exact: true }).click();
    await settings.click();
    await page.getByRole('dialog', { name: 'Settings', exact: true }).getByRole('button', { name: 'Plugins', exact: true }).click();
  };
  try {
    await page.goto('/session/e2e-main');
    await expect(page.locator('[data-slot="composer-text-input"]')).toBeVisible();
    await openPlugins();
    const link = page.getByRole('link', { name: /winlaic\/cloudcli-plugin-terminal/ });
    const card = link.locator('xpath=ancestor::div[contains(@class,"relative")][1]');
    const configure = card.getByRole('button', { name: 'Configure repository' });
    await expect(configure).toBeVisible();
    const installBounds = (await card.getByRole('button', { name: 'Install', exact: true }).boundingBox())!;
    expect((await configure.boundingBox())!.y).toBeGreaterThan(installBounds.y);
    await configure.click();
    const editor = page.getByRole('dialog', { name: 'Repository source', exact: true });
    await expect(editor.getByLabel('Branch', { exact: true })).toHaveValue(original.branch);
    const bounds = (await editor.boundingBox())!;
    expect(bounds.x).toBeGreaterThanOrEqual(8);
    expect(bounds.x + bounds.width).toBeLessThanOrEqual(width - 8);
    expect(bounds.y).toBeGreaterThanOrEqual(8);
    expect(bounds.y + bounds.height).toBeLessThanOrEqual(892);
    await editor.getByLabel('Repository URL').fill('https://github.com/example/custom-terminal');
    await editor.getByLabel('Branch', { exact: true }).fill('fix/persisted-source');
    await expect.poll(() => editor.evaluate(element => element.getAnimations().filter(animation => animation.playState === 'running').length)).toBe(0);
    await page.screenshot({ path: `tmp/plugin-repository-dialog-${width}.png` });
    await editor.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(editor).toHaveCount(0);
    const source = (await (await request.get('http://127.0.0.1:3088/api/plugins', { headers })).json()).sources['web-terminal'];
    expect(source).toEqual({ url: 'https://github.com/example/custom-terminal', branch: 'fix/persisted-source' });
    await page.reload();
    await openPlugins();
    await expect(page.getByRole('link', { name: 'example/custom-terminal · fix/persisted-source' })).toBeVisible();
  } finally {
    await request.put(url, { headers, data: original });
  }
});
