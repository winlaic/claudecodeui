import { expect, test } from '@playwright/test';

for (const theme of ['light', 'dark'] as const) test(`composer utility controls sit above the glass input in ${theme} mode`, async ({ page, context, request }) => {
  const credentials = { username: 'codex-e2e', password: 'local-browser-fixture-password' };
  let account = await (await request.post('/api/auth/login', { data: credentials })).json();
  if (!account.success) account = await (await request.post('/api/auth/register', { data: credentials })).json();
  await request.post('/api/user/complete-onboarding', { headers: { Authorization: `Bearer ${account.token}` } });
  await context.addInitScript(token => localStorage.setItem('auth-token', token), account.token);
  await page.route('https://fonts.googleapis.com/**', route => route.fulfill({ contentType: 'text/css', body: '' }));
  await page.emulateMedia({ colorScheme: theme });
  await page.setViewportSize({ width: 390, height: 950 });
  await page.goto('/session/e2e-main');
  const editor = page.locator('[data-slot="composer-text-input"]');
  const input = page.locator('.composer-editor-surface');
  const toolbar = page.locator('.composer-top-toolbar-tools');
  await expect(editor).toBeVisible();
  await page.waitForFunction(() => [...(document.querySelector('[data-slot="prompt-input"]')?.getAnimations() ?? [])]
    .every(animation => animation.playState !== 'running'));
  await expect(input.locator('[data-composer-glass]')).toHaveClass(/lg-glass/);
  await expect(toolbar.getByRole('button', { name: 'Show all commands' })).toBeVisible();
  const surface = (await input.boundingBox())!;
  expect(await toolbar.evaluate(element => Boolean(element.compareDocumentPosition(element.parentElement!.parentElement!.querySelector('.composer-editor-surface')!) & Node.DOCUMENT_POSITION_FOLLOWING))).toBe(true);
  for (const action of await toolbar.locator('button.lg-button').all()) {
    const box = (await action.boundingBox())!;
    expect(box.width).toBe(40);
    expect(box.height).toBe(40);
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(390);
  }
  await editor.fill(Array.from({ length: 8 }, (_, i) => `Line ${i + 1}`).join('\n'));
  await page.waitForFunction(() => [...(document.querySelector('[data-slot="prompt-input"]')?.getAnimations() ?? [])]
    .every(animation => animation.playState !== 'running'));
  await expect(input.locator('.composer-input-layout')).toHaveAttribute('data-expanded', 'true');
  const send = (await input.locator('.composer-send-primary').boundingBox())!;
  expect(send.x + send.width).toBeLessThanOrEqual(surface.x + surface.width);
});
