import { expect, test } from '@playwright/test';

test('composer glass surfaces and send options keep their intended shapes', async ({ page, context, request }) => {
  test.setTimeout(120_000);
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

  for (const width of [320, 390, 1280]) for (const theme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: theme });
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/session/e2e-main');
    const editor = page.locator('[data-slot="composer-text-input"]');
    const surface = page.locator('.composer-editor-surface');
    await expect(editor).toBeVisible();
    await editor.clear();
    const sendWidth = Number.parseFloat(await page.locator('.composer-send-primary').first().evaluate(element => getComputedStyle(element).width));
    expect(sendWidth).toBeGreaterThan(130);
    expect(sendWidth).toBeLessThan(145);
    await expect(surface).toBeVisible();
    await expect(surface.locator('[data-composer-glass]')).toHaveClass(/lg-glass/);
    const geometry = await surface.evaluate(element => ({
      surface: element.getBoundingClientRect().toJSON(),
      glass: element.querySelector('[data-composer-glass]')!.getBoundingClientRect().toJSON(),
      background: getComputedStyle(element.querySelector('[data-composer-glass]')!).backgroundColor,
    }));
    expect(Math.abs(geometry.surface.width - geometry.glass.width)).toBeLessThan(1);
    expect(geometry.surface.height).toBeGreaterThanOrEqual(40);
    expect(Math.abs(geometry.surface.height - geometry.glass.height)).toBeLessThan(1);
    expect(Math.abs(geometry.surface.top - geometry.glass.top)).toBeLessThan(1);
    expect(geometry.background).not.toBe('rgba(0, 0, 0, 0)');
    const emptyEditorHeight = await editor.evaluate(element => element.closest('.composer-editor')!.querySelector('.cm-scroller')!.getBoundingClientRect().height);
    expect(emptyEditorHeight).toBeLessThanOrEqual(42);

    const pickerButtons = page.locator('.composer-picker > button');
    for (let pickerIndex = 0; pickerIndex < await pickerButtons.count(); pickerIndex++) {
      const menu = pickerButtons.nth(pickerIndex);
      await expect(menu).toBeVisible();
      const box = await menu.boundingBox();
      const radii = await menu.evaluate(element => [getComputedStyle(element).borderTopLeftRadius, getComputedStyle(element).borderTopRightRadius]);
      if (width < 768) expect(box!.width).toBeCloseTo(40, 0);
      else expect(box!.width).toBeGreaterThan(40);
      expect(radii[0]).toBe(radii[1]);
      await menu.click();
      const menuCard = page.locator('.composer-picker').nth(pickerIndex).locator('.lg-menu-card');
      await expect(menuCard).toBeVisible();
      await expect(menuCard).toHaveAttribute('data-phase', 'open');
      await expect(menuCard.locator('.lg-menu-content')).toHaveCSS('opacity', '1');
      await expect(menuCard).not.toHaveAttribute('data-morphing');
      await page.screenshot({ path: `tmp/glisse-menu-${pickerIndex}-${width}-${theme}.png` });
      const overflow = await menuCard.evaluate(card => ({
        content: card.querySelector('.lg-menu-content')!.scrollWidth - card.querySelector('.lg-menu-content')!.clientWidth,
        top: card.getBoundingClientRect().top,
        bottom: card.getBoundingClientRect().bottom,
        left: card.getBoundingClientRect().left,
        right: card.getBoundingClientRect().right,
        options: [...card.querySelectorAll('.composer-picker-option')].map(option => {
          const row = option.closest('.lg-menu-item')!;
          const bounds = option.getBoundingClientRect();
          const rowBounds = row.getBoundingClientRect();
          return Math.max(option.scrollWidth - option.clientWidth, rowBounds.left - bounds.left, bounds.right - rowBounds.right);
        }),
      }));
      expect(overflow.content).toBeLessThanOrEqual(1);
      expect(overflow.top).toBeGreaterThanOrEqual(0);
      expect(overflow.bottom).toBeLessThanOrEqual(900);
      expect(overflow.left).toBeGreaterThanOrEqual(0);
      expect(overflow.right).toBeLessThanOrEqual(width);
      for (const amount of overflow.options) expect(amount).toBeLessThanOrEqual(1);
      await expect(menuCard.locator('.composer-picker-option[title]').first()).toBeVisible();
      expect(await menuCard.locator('.composer-picker-option[title]').count()).toBeGreaterThan(0);
      const alignment = await menuCard.locator('.lg-menu-item').evaluateAll(rows => rows.flatMap(row => {
        const icon = row.querySelector('.lg-menu-icon');
        const option = row.querySelector('.composer-picker-option');
        if (option && icon?.hasChildNodes()) return [Math.abs(icon.getBoundingClientRect().top - option.querySelector(':scope > span')!.getBoundingClientRect().top)];
        if (option) return [Math.abs(option.getBoundingClientRect().left - row.getBoundingClientRect().left - parseFloat(getComputedStyle(row).paddingLeft))];
        return [];
      }));
      for (const amount of alignment) expect(amount).toBeLessThanOrEqual(2);
      await page.keyboard.press('Escape');
      await expect(menu).toHaveAttribute('aria-expanded', 'false');
      await expect(menuCard).toHaveCount(0);
    }
    const group = page.locator('.composer-send-controls');
    const before = (await group.boundingBox())!;
    const pickerBounds = await pickerButtons.evaluateAll(buttons => buttons.map(button => button.getBoundingClientRect().toJSON()));
    const [frames] = await Promise.all([
      group.evaluate(async element => {
        const frames = [];
        for (let i = 0; i < 40; i++) {
          const primary = element.querySelector(':scope > .composer-send-primary')!;
          frames.push({ width: primary.getBoundingClientRect().width,
            stop: Number(getComputedStyle(primary.querySelector('[data-action="stop"]')!).opacity),
            steer: Number(getComputedStyle(primary.querySelector('[data-action="steer"]')!).opacity),
            menu: Number(getComputedStyle(element.querySelector('.composer-send-menu-trigger')!).opacity) });
          await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
        }
        return frames;
      }),
      editor.fill('A follow-up while the turn runs').then(() => page.screenshot({ path: `tmp/glisse-steer-enter-${width}-${theme}.png` })),
    ]);
    expect(frames.filter(frame => frame.width > before.width - 47 && frame.width < before.width - 1).length, JSON.stringify({ width, theme, before, frames })).toBeGreaterThanOrEqual(3);
    expect(frames.some(frame => frame.stop > 0 && frame.stop < 1 && frame.steer > 0 && frame.steer < 1)).toBe(true);
    expect(frames.some(frame => frame.menu > 0 && frame.menu < 1)).toBe(true);
    const after = (await group.boundingBox())!;
    expect(after.x).toBeCloseTo(before.x, 1);
    expect(after.width).toBeCloseTo(before.width, 1);
    expect(await pickerButtons.evaluateAll(buttons => buttons.map(button => button.getBoundingClientRect().toJSON()))).toEqual(pickerBounds);
    const send = page.getByRole('button', { name: /^(Send|Steer)$/, exact: true });
    const options = page.getByRole('button', { name: 'Send options', exact: true });
    await expect(options).toBeVisible();
    await expect.poll(async () => {
      const sendBox = (await send.boundingBox())!;
      const optionBox = (await options.boundingBox())!;
      return optionBox.x - sendBox.x - sendBox.width;
    }).toBeGreaterThanOrEqual(7);
    const optionBox = (await options.boundingBox())!;
    const sendBox = (await send.boundingBox())!;
    expect(Math.abs(after.width - sendBox.width - optionBox.width - 8)).toBeLessThanOrEqual(1);
    expect(optionBox.width).toBeCloseTo(optionBox.height, 0);
    expect(optionBox.height).toBeGreaterThanOrEqual(39);
    expect(optionBox.height).toBeLessThanOrEqual(41);
    await expect(options).toHaveAttribute('data-icon', 'only');
    await expect(options).toHaveClass(/lg-glass/);
    const footer = page.locator('[data-slot="prompt-input-footer"]');
    const controlBounds = await footer.locator('button.lg-button').evaluateAll(buttons => buttons
      .filter(button => button.getAttribute('aria-hidden') !== 'true')
      .map(button => { const r = button.getBoundingClientRect(); return { left: r.left, right: r.right, height: r.height }; }));
    for (const control of controlBounds) {
      expect(control.left).toBeGreaterThanOrEqual(0);
      expect(control.right).toBeLessThanOrEqual(width);
      expect(control.height).toBeGreaterThanOrEqual(39);
      expect(control.height).toBeLessThanOrEqual(41);
    }
    if (width < 768) {
      const rows = await footer.locator('button.lg-button:not([aria-hidden="true"])').evaluateAll(buttons =>
        new Set(buttons.map(button => Math.round(button.getBoundingClientRect().top))).size);
      expect(rows).toBe(2);
      await expect(page.locator('.composer-picker-name').first()).toBeHidden();
    }
    await page.screenshot({ path: `tmp/glisse-composer-${width}-${theme}.png` });
    const [reverseFrames] = await Promise.all([
      group.evaluate(async element => {
        const frames = [];
        for (let i = 0; i < 40; i++) {
          const primary = element.querySelector(':scope > .composer-send-primary')!;
          frames.push({ width: primary.getBoundingClientRect().width,
            stop: Number(getComputedStyle(primary.querySelector('[data-action="stop"]')!).opacity),
            steer: Number(getComputedStyle(primary.querySelector('[data-action="steer"]')!).opacity),
            menu: Number(getComputedStyle(element.querySelector('.composer-send-menu-trigger')!).opacity) });
          await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
        }
        return frames;
      }),
      editor.clear().then(() => page.screenshot({ path: `tmp/glisse-steer-leave-${width}-${theme}.png` })),
    ]);
    expect(reverseFrames.filter(frame => frame.width > before.width - 47 && frame.width < before.width - 1).length, JSON.stringify({ width, theme, before, reverseFrames })).toBeGreaterThanOrEqual(3);
    expect(reverseFrames.some(frame => frame.stop > 0 && frame.stop < 1 && frame.steer > 0 && frame.steer < 1)).toBe(true);
    expect(reverseFrames.some(frame => frame.menu > 0 && frame.menu < 1)).toBe(true);
    await expect.poll(async () => (await group.getByRole('button', { name: 'Stop', exact: true }).boundingBox())!.width).toBeCloseTo(before.width, 1);
    expect(await pickerButtons.evaluateAll(buttons => buttons.map(button => button.getBoundingClientRect().toJSON()))).toEqual(pickerBounds);
    if (width === 320 && theme === 'light') {
      for (let i = 0; i < 3; i++) { await editor.fill('Quick follow-up'); await editor.clear(); }
      await expect.poll(() => group.locator(':scope > .composer-send-primary').evaluate(element => element.getBoundingClientRect().width)).toBeCloseTo(before.width, 1);
      await expect(options).toBeHidden();
      expect(await pickerButtons.evaluateAll(buttons => buttons.map(button => button.getBoundingClientRect().toJSON()))).toEqual(pickerBounds);
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await editor.fill('Reduced motion');
      await expect(send.locator('[data-action="steer"]')).toHaveCSS('opacity', '1');
      await expect(send.locator('[data-action="steer"]')).toHaveCSS('transition-property', 'none');
      await editor.clear();
      await expect(group.locator(':scope > .composer-send-menu-trigger')).toHaveCSS('opacity', '0');
      await page.emulateMedia({ reducedMotion: 'no-preference' });
    }
  }
});
