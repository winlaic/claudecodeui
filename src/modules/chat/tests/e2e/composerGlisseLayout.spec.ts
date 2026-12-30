import { expect, test } from '@playwright/test';

test('composer controls sit inside the input, text wraps above them, and Glisse menus work at phone and desktop widths', async ({ page, context, request }) => {
  test.setTimeout(120_000);
  const credentials = { username: 'codex-e2e', password: 'local-browser-fixture-password' };
  let account = await (await request.post('/api/auth/login', { data: credentials })).json();
  if (!account.success) account = await (await request.post('/api/auth/register', { data: credentials })).json();
  expect(account.success).toBe(true);
  await request.post('/api/user/complete-onboarding', { headers: { Authorization: `Bearer ${account.token}` } });
  await context.addInitScript(token => localStorage.setItem('auth-token', token), account.token);
  await page.route('https://fonts.googleapis.com/**', route => route.fulfill({ contentType: 'text/css', body: '' }));
  await page.routeWebSocket(/\/ws\?/, socket => {
    const server = socket.connectToServer();
    socket.onMessage(message => {
      const frame = JSON.parse(message.toString());
      if (frame.type === 'chat.send' || frame.type === 'chat.subscribe') {
        socket.send(JSON.stringify({ kind: 'chat_subscribed', sessionId: 'e2e-main', isProcessing: true,
          activeTurnId: 'glisse-layout-turn', pendingPermissions: [], asyncQuestions: [] }));
      } else server.send(message);
    });
    server.onMessage(message => socket.send(message));
  });

  for (const width of [360, 390, 820, 1280]) for (const theme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: theme });
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/session/e2e-main');
    const editor = page.locator('[data-slot="composer-text-input"]');
    const input = page.locator('.composer-input-layout');
    const surface = page.locator('.composer-editor-surface');
    const top = page.locator('.composer-top-toolbar-tools');
    const tokenSummary = top.locator('.composer-token-summary');
    await expect(editor).toBeVisible();
    await editor.clear();
    await top.getByRole('button', { name: 'Show all commands' }).focus();
    await expect(input).toHaveAttribute('data-expanded', 'false');
    await expect(surface.locator('[data-composer-glass]')).toHaveClass(/lg-glass/);
    await expect(top.getByRole('button', { name: 'Show all commands' })).toBeVisible();
    await expect(tokenSummary.locator('svg')).toHaveCount(0);
    await expect(tokenSummary.locator('.composer-token-content > span:not(.composer-token-label)').first()).toHaveText('0 / 200k');

    const layout = await page.evaluate(() => {
      const surface = document.querySelector('.composer-editor-surface')!.getBoundingClientRect();
      const input = document.querySelector('.composer-input-layout')!.getBoundingClientRect();
      const editor = document.querySelector('.composer-editor')!.getBoundingClientRect();
      const attachment = document.querySelector('[data-slot="composer-attachment-trigger"]')!.getBoundingClientRect();
      const picker = document.querySelector('.composer-controls-menu-trigger')!.getBoundingClientRect();
      const send = document.querySelector('.composer-send-primary')!.getBoundingClientRect();
      return { surface, input, editor, attachment, picker, send, font: getComputedStyle(document.querySelector('.cm-editor')!).fontSize };
    });
    expect(layout.surface.height).toBeGreaterThanOrEqual(56);
    expect(layout.font).toBe('16px');
    expect(layout.send.width).toBeCloseTo(40, 0);
    expect(layout.send.height).toBeCloseTo(40, 0);
    expect(layout.editor.width).toBeGreaterThan(0);
    if (width < 768 && await page.locator('.composer-controls-menu').getAttribute('data-crowded') === 'true') {
      await expect(page.locator('.composer-controls-menu')).toBeHidden();
    } else {
      expect(layout.picker.left).toBeGreaterThan(layout.attachment.right);
      expect(layout.send.left).toBeGreaterThan(layout.picker.right);
    }
    expect(layout.attachment.left).toBeGreaterThanOrEqual(layout.input.left);
    expect(layout.send.right).toBeLessThanOrEqual(layout.input.right);

    await editor.clear();
    await editor.fill('A long one-line draft that should wrap when the attachment and right-side controls reserve their space');
    await expect(input).toHaveAttribute('data-expanded', 'true');
    const expanded = await page.evaluate(() => {
      const input = document.querySelector('.composer-input-layout')!;
      const surface = document.querySelector('.composer-editor-surface')!.getBoundingClientRect();
      const editor = document.querySelector('.composer-editor')!.getBoundingClientRect();
      const attachment = document.querySelector('[data-slot="composer-attachment-trigger"]')!.getBoundingClientRect();
      const picker = document.querySelector('.composer-controls-menu-trigger')!.getBoundingClientRect();
      const send = document.querySelector('.composer-send-primary')!.getBoundingClientRect();
      return { height: input.getBoundingClientRect().height, surface, editor, attachment, picker, send };
    });
    expect(expanded.height).toBeGreaterThan(56);
    expect(expanded.send.bottom).toBeLessThanOrEqual(expanded.surface.bottom);
    expect(Math.abs(expanded.send.y - expanded.attachment.y)).toBeLessThanOrEqual(1);
    expect(expanded.editor.top).toBeLessThan(expanded.send.top);
    expect(expanded.editor.left - expanded.surface.left).toBeGreaterThanOrEqual(16);
    expect(expanded.surface.right - expanded.editor.right).toBeGreaterThanOrEqual(16);
    expect(expanded.editor.top - expanded.surface.top).toBeGreaterThanOrEqual(12);
    await expect.poll(() => page.evaluate(() => {
      const surface = document.querySelector('.composer-editor-surface')!.getBoundingClientRect();
      const toolbar = document.querySelector('.composer-top-toolbar-tools')!.getBoundingClientRect();
      return surface.top - toolbar.bottom;
    })).toBeGreaterThanOrEqual(12);
    expect(await tokenSummary.evaluate(element => parseFloat(getComputedStyle(element).paddingLeft))).toBeGreaterThanOrEqual(12);

    const sendButton = page.locator('.composer-send-primary');
    await sendButton.hover();
    await expect.poll(() => sendButton.evaluate(element => {
      const color = getComputedStyle(element).backgroundColor;
      const channels = color.match(/[\d.]+/g)!.map(Number);
      return (channels[2] - channels[0]) / (color.startsWith('rgb') ? 255 : 1);
    })).toBeGreaterThan(0.23);

    const model = page.getByRole('button', { name: 'Select model, approval policy and reasoning effort' });
    await model.click();
    const menu = page.getByRole('menu', { name: 'Select model, approval policy and reasoning effort' });
    await expect(menu).toBeVisible();
    await expect(menu.getByRole('menuitem')).not.toHaveCount(0);
    await expect(menu).not.toHaveAttribute('data-morphing');
    await expect(menu.locator('.lg-menu-content')).toHaveCSS('opacity', '1');
    await expect(menu.locator('.lg-menu-content')).toHaveCSS('filter', 'none');
    const iconSlots = await menu.locator('.lg-menu-icon:empty').evaluateAll(elements => elements.map(element => getComputedStyle(element).display));
    expect(iconSlots.every(display => display === 'none')).toBe(true);
    await expect(menu.getByRole('slider', { name: 'Reasoning effort' })).toBeVisible();
    await expect(menu.locator('.composer-controls-menu-option[title]').first()).toHaveAttribute('title', /.+/);
    const selected = menu.locator('.composer-controls-menu-option[data-selected="true"]');
    await expect(selected).not.toHaveCount(0);
    for (const option of await selected.all()) {
      await expect(option.locator('svg')).toHaveCount(0);
      await expect(option.locator('..')).toHaveCSS('background-color', /rgba?\(/);
    }
    const selectedRow = selected.first().locator('..');
    const selectionColor = await selectedRow.evaluate(element => getComputedStyle(element).backgroundColor);
    await selectedRow.hover();
    await expect(selectedRow).toHaveCSS('background-color', selectionColor);
    await menu.getByRole('slider', { name: 'Reasoning effort' }).hover();
    await expect(selectedRow).toHaveCSS('background-color', selectionColor);
    await page.screenshot({ path: `tmp/composer-input-menu-hover-${width}-${theme}.png` });
    const bounds = await menu.boundingBox();
    expect(bounds!.x).toBeGreaterThanOrEqual(0);
    expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(width);
    await page.screenshot({ path: `tmp/composer-input-menu-${width}-${theme}.png` });
    const modelEntry = menu.getByRole('menuitem', { name: /^Model settings/ });
    if (await modelEntry.count()) {
      await modelEntry.click();
      const modelSubmenu = page.getByRole('menu', { name: 'Select model, approval policy and reasoning effort' });
      await expect(modelSubmenu).toBeVisible();
      await expect(modelSubmenu.locator('.lg-menu-content')).toHaveCSS('opacity', '1');
      await expect(modelSubmenu.locator('.lg-menu-content')).toHaveCSS('filter', 'none');
      await page.screenshot({ path: `tmp/composer-model-submenu-${width}-${theme}.png` });
      await page.keyboard.press('Escape');
    } else await page.keyboard.press('Escape');
    await expect(page.locator('.lg-menu-card[data-phase="leaving"]')).toHaveCount(0);
    await page.screenshot({ path: `tmp/composer-input-${width}-${theme}.png` });

    const primary = page.locator('.composer-send-primary');
    await primary.click({ button: 'right' });
    const sendMenu = page.getByRole('menu', { name: 'Send options' });
    await expect(sendMenu).toBeVisible();
    await expect(sendMenu.getByRole('menuitem', { name: 'Queue' })).toBeVisible();
    await expect(sendMenu.locator('.lg-menu-content')).toHaveCSS('opacity', '1');
    await expect(sendMenu.locator('.lg-menu-content')).toHaveCSS('filter', 'none');
    await expect(sendMenu.getByRole('menuitem', { name: /Side question/ })).toBeVisible();
    await expect(sendMenu.getByRole('menuitem', { name: 'Stop' })).toBeVisible();
    await expect(sendMenu).not.toHaveAttribute('data-morphing');
    await page.screenshot({ path: `tmp/composer-send-context-${width}-${theme}.png` });
    await page.keyboard.press('Escape');
    await expect(page.locator('.lg-menu-card[data-phase="leaving"]')).toHaveCount(0);
    await primary.hover();
    await page.screenshot({ path: `tmp/composer-send-hover-${width}-${theme}.png` });
  }
});
