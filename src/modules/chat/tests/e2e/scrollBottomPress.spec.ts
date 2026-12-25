import { expect, test } from '@playwright/test';

for (const width of [390, 1280]) test(`scroll-to-bottom glass expands around its center at ${width}px`, async ({ page, context, request }) => {
  const credentials = { username: 'codex-e2e', password: 'local-browser-fixture-password' };
  let account = await (await request.post('http://127.0.0.1:3088/api/auth/login', { data: credentials })).json();
  if (!account.success) account = await (await request.post('http://127.0.0.1:3088/api/auth/register', { data: credentials })).json();
  await request.post('http://127.0.0.1:3088/api/user/complete-onboarding', { headers: { Authorization: `Bearer ${account.token}` } });
  await context.addInitScript(token => localStorage.setItem('auth-token', token), account.token);
  await page.route('https://fonts.googleapis.com/**', route => route.fulfill({ contentType: 'text/css', body: '' }));
  const messages = Array.from({ length: 20 }, (_, i) => ({ id: `press-${i}`, sessionId: 'e2e-main', provider: 'codex',
    role: 'assistant', kind: 'text', content: `Message ${i}: ${'Scroll button animation reference. '.repeat(12)}`, timestamp: '2026-12-20T00:00:00Z' }));
  await page.route('**/api/providers/sessions/e2e-main/messages*', route => route.fulfill({ json: { success: true, data: { messages, total: 20, hasMore: false } } }));
  await page.setViewportSize({ width, height: 900 });
  await page.goto('/session/e2e-main');
  const pane = page.locator('.chat-messages-pane');
  await expect(pane.getByText(/^Message 19:/)).toBeVisible();
  await pane.evaluate(element => { element.scrollTop = 0; element.dispatchEvent(new Event('scroll')); });
  const button = page.getByRole('button', { name: 'Scroll to bottom', exact: true });
  await expect(button).toBeVisible();
  await page.waitForTimeout(1000);
  const samples: { x: number; y: number }[] = [];
  for (const [x, y] of [[0.5, 0.5], [0.25, 0.25], [0.75, 0.75]]) {
    const before = (await button.boundingBox())!;
    await page.mouse.move(before.x + before.width * x, before.y + before.height * y);
    await page.mouse.down();
    await expect(button).toHaveAttribute('data-pressed', '');
    // Let Glisse's spring reach its held size before comparing the glass center.
    await page.waitForTimeout(700);
    const held = (await button.boundingBox())!;
    const drift = { x: held.x + held.width / 2 - before.x - before.width / 2,
      y: held.y + held.height / 2 - before.y - before.height / 2 };
    console.log(JSON.stringify({ width, point: [x, y], before, held, drift,
      css: await button.evaluate(node => { const css = getComputedStyle(node); return { transform: css.transform, translate: css.translate, scale: css.scale, origin: css.transformOrigin }; }) }));
    await page.screenshot({ path: `tmp/scroll-bottom-press-${width}-${x}.png` });
    expect(held.width).toBeGreaterThan(before.width + 1);
    samples.push(drift);
    await page.mouse.move(before.x + before.width + 80, before.y - 80);
    await page.mouse.up();
    await expect(button).not.toHaveAttribute('data-pressed');
    await page.waitForTimeout(700);
  }
  for (const drift of samples) {
    expect(Math.abs(drift.x)).toBeLessThan(0.25);
    expect(Math.abs(drift.y)).toBeLessThan(0.25);
  }
});
