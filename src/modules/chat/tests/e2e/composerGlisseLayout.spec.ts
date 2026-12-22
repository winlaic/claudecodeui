import { expect, test } from '@playwright/test';

test('composer glass surfaces and send options keep their intended shapes', async ({ page, context, request }) => {
  const credentials = { username: 'codex-e2e', password: 'local-browser-fixture-password' };
  let account = await (await request.post('/api/auth/login', { data: credentials })).json();
  if (!account.success) account = await (await request.post('/api/auth/register', { data: credentials })).json();
  expect(account.success).toBe(true);
  await request.post('/api/user/complete-onboarding', { headers: { Authorization: `Bearer ${account.token}` } });
  await context.addInitScript(token => localStorage.setItem('auth-token', token), account.token);
  await page.route('https://fonts.googleapis.com/**', route => route.fulfill({ contentType: 'text/css', body: '' }));
  const running = true;
  await page.routeWebSocket(/\/ws\?/, socket => {
    const server = socket.connectToServer();
    socket.onMessage(message => {
      const frame = JSON.parse(message.toString());
      if (frame.type === 'chat.send' || frame.type === 'chat.subscribe') {
        socket.send(JSON.stringify({ kind: 'chat_subscribed', sessionId: 'e2e-main', isProcessing: running,
          activeTurnId: running ? 'glisse-layout-turn' : null, pendingPermissions: [], asyncQuestions: [] }));
      } else server.send(message);
    });
    server.onMessage(message => socket.send(message));
  });

  for (const width of [390, 1280]) for (const theme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: theme });
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/session/e2e-main');
    const editor = page.locator('[data-slot="composer-text-input"]');
    const surface = page.locator('.composer-editor-surface');
    await expect(editor).toBeVisible();
    await expect(surface).toBeVisible();
    await expect(surface.locator('[data-composer-glass]')).toHaveClass(/lg-glass/);
    const geometry = await surface.evaluate(element => ({
      surface: element.getBoundingClientRect().toJSON(),
      glass: element.querySelector('[data-composer-glass]')!.getBoundingClientRect().toJSON(),
      background: getComputedStyle(element.querySelector('[data-composer-glass]')!).backgroundColor,
    }));
    expect(Math.abs(geometry.surface.width - geometry.glass.width)).toBeLessThan(1);
    expect(geometry.surface.height).toBeGreaterThanOrEqual(64);
    expect(Math.abs(geometry.surface.height - geometry.glass.height)).toBeLessThan(1);
    expect(Math.abs(geometry.surface.top - geometry.glass.top)).toBeLessThan(1);
    expect(geometry.background).not.toBe('rgba(0, 0, 0, 0)');

    const pickerButtons = page.locator('.composer-picker > button');
    for (let pickerIndex = 0; pickerIndex < await pickerButtons.count(); pickerIndex++) {
      const menu = pickerButtons.nth(pickerIndex);
      await expect(menu).toBeVisible();
      const box = await menu.boundingBox();
      const radii = await menu.evaluate(element => [getComputedStyle(element).borderTopLeftRadius, getComputedStyle(element).borderTopRightRadius]);
      expect(box!.width).toBeGreaterThan(40);
      expect(radii[0]).toBe(radii[1]);
      await menu.click();
      const menuCard = page.locator('.composer-picker').nth(pickerIndex).locator('.lg-menu-card');
      await expect(menuCard).toBeVisible();
      const overflow = await menuCard.evaluate(card => ({
        card: card.scrollWidth - card.clientWidth,
        options: [...card.querySelectorAll('.composer-picker-option')].map(option => {
          const row = option.closest('.lg-menu-item')!;
          const bounds = option.getBoundingClientRect();
          const rowBounds = row.getBoundingClientRect();
          return Math.max(option.scrollWidth - option.clientWidth, rowBounds.left - bounds.left, bounds.right - rowBounds.right);
        }),
      }));
      expect(overflow.card).toBeLessThanOrEqual(1);
      for (const amount of overflow.options) expect(amount).toBeLessThanOrEqual(1);
      await page.keyboard.press('Escape');
      await expect(menu).toHaveAttribute('aria-expanded', 'false');
    }
    await editor.fill('A follow-up while the turn runs');
    const send = page.getByRole('button', { name: /^(Send|Steer)$/, exact: true });
    const options = page.getByRole('button', { name: 'Send options', exact: true });
    await expect(options).toBeVisible();
    await expect.poll(async () => {
      const sendBox = (await send.boundingBox())!;
      const optionBox = (await options.boundingBox())!;
      return optionBox.x - sendBox.x - sendBox.width;
    }).toBeGreaterThanOrEqual(7);
    const optionBox = (await options.boundingBox())!;
    expect(optionBox.width).toBeCloseTo(optionBox.height, 0);
    expect(optionBox.height).toBeGreaterThanOrEqual(39);
    expect(optionBox.height).toBeLessThanOrEqual(41);
    await expect(options).toHaveAttribute('data-icon', 'only');
    await expect(options).toHaveClass(/lg-glass/);
    const footer = page.locator('[data-slot="prompt-input-footer"]');
    const controlBounds = await footer.locator(':scope button').evaluateAll(buttons => buttons
      .filter(button => button.getAttribute('aria-hidden') !== 'true')
      .map(button => { const r = button.getBoundingClientRect(); return { left: r.left, right: r.right, height: r.height }; }));
    for (const control of controlBounds) {
      expect(control.left).toBeGreaterThanOrEqual(0);
      expect(control.right).toBeLessThanOrEqual(width);
      expect(control.height).toBeGreaterThanOrEqual(39);
      expect(control.height).toBeLessThanOrEqual(41);
    }
    await page.screenshot({ path: `tmp/glisse-composer-${width}-${theme}.png` });
  }
});
