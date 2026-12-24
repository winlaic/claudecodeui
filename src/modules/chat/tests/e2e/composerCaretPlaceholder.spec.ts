import { expect, test } from '@playwright/test';

for (const width of [390, 1440]) for (const theme of ['light', 'dark']) test(`empty composer caret paints above the ${theme} placeholder halo at ${width}px`, async ({ page, context, request }) => {
  const credentials = { username: 'codex-e2e', password: 'local-browser-fixture-password' };
  let account = await (await request.post('http://127.0.0.1:3088/api/auth/login', { data: credentials })).json();
  if (!account.success) account = await (await request.post('http://127.0.0.1:3088/api/auth/register', { data: credentials })).json();
  expect(account.success).toBe(true);
  await request.post('http://127.0.0.1:3088/api/user/complete-onboarding', { headers: { Authorization: `Bearer ${account.token}` } });
  await context.addInitScript(token => localStorage.setItem('auth-token', token), account.token);
  await page.route('https://fonts.googleapis.com/**', route => route.fulfill({ contentType: 'text/css', body: '' }));
  await page.route('**/api/user/preferences', route => route.fulfill({ json: { preferences: { theme,
    liquidGlassDesktop: { preset: 'custom', textHalo: 10 }, liquidGlassMobile: { preset: 'custom', textHalo: 10 } } } }));
  await page.setViewportSize({ width, height: 900 });
  await page.goto('/session/e2e-main');
  const client = await context.newCDPSession(page);
  await client.send('Emulation.setFocusEmulationEnabled', { enabled: true });
  await page.addStyleTag({ content: '.composer-editor .cm-content { caret-animation: manual; }' });
  const editor = page.locator('[data-slot="composer-text-input"]');
  const hint = page.locator('[data-slot="prompt-input-placeholder"]');
  await editor.fill('');
  await expect(editor).toBeFocused();
  await expect(hint).toBeVisible();
  await expect(hint).toHaveCSS('filter', /drop-shadow/);
  await expect.poll(() => page.locator('[data-slot="prompt-input"]').evaluate(node => node.getAnimations().filter(animation => animation.playState === 'running').length)).toBe(0);
  // Both layers overlap the same empty line. Hit testing the normally non-interactive hint reveals paint order.
  const paintOrder = await hint.evaluate(node => {
    const editor = node.parentElement!.querySelector('.cm-content')!;
    const line = editor.querySelector('.cm-line')!.getBoundingClientRect();
    const hint = node.getBoundingClientRect();
    const previous = (node as HTMLElement).style.pointerEvents;
    (node as HTMLElement).style.pointerEvents = 'auto';
    const layers = document.elementsFromPoint(Math.max(line.left, hint.left) + 2, line.top + line.height / 2);
    const result = { editor: layers.indexOf(editor), hint: layers.indexOf(node) };
    (node as HTMLElement).style.pointerEvents = previous;
    return result;
  });
  await page.locator('.composer-editor-surface').screenshot({ path: `tmp/composer-empty-caret-${width}-${theme}.png`, caret: 'initial' });
  expect(paintOrder.editor).toBeGreaterThanOrEqual(0);
  expect(paintOrder.hint).toBeGreaterThanOrEqual(0);
  expect(paintOrder.editor).toBeLessThan(paintOrder.hint);
});
