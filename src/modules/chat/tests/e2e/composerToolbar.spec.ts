import { expect, test } from '@playwright/test';

for (const theme of ['light', 'dark'] as const) test(`composer toolbar uses one unfiltered material and concentric corners in ${theme}`, async ({ page, context, request }) => {
  const credentials = { username: 'codex-e2e', password: 'local-browser-fixture-password' };
  let account = await (await request.post('/api/auth/login', { data: credentials })).json();
  if (!account.success) account = await (await request.post('/api/auth/register', { data: credentials })).json();
  expect(account.success).toBe(true);
  await request.post('/api/user/complete-onboarding', { headers: { Authorization: `Bearer ${account.token}` } });
  await context.addInitScript(token => localStorage.setItem('auth-token', token), account.token);
  await page.route('https://fonts.googleapis.com/**', route => route.fulfill({ contentType: 'text/css', body: '' }));
  await page.emulateMedia({ colorScheme: theme });
  let running = false;
  await page.routeWebSocket(/\/ws\?/, socket => {
    const server = socket.connectToServer();
    socket.onMessage(message => {
      const frame = JSON.parse(message.toString());
      if (frame.type === 'chat.send' || frame.type === 'chat.subscribe') {
        if (frame.type === 'chat.send') running = true;
        socket.send(JSON.stringify({ kind: 'chat_subscribed', sessionId: 'e2e-main', isProcessing: running,
          activeTurnId: running ? 'toolbar-turn' : null, pendingPermissions: [], asyncQuestions: [] }));
      } else server.send(message);
    });
    server.onMessage(message => socket.send(message));
  });
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('/session/e2e-main');
  const form = page.locator('[data-slot="prompt-input"]');
  const footer = form.locator('[data-slot="prompt-input-footer"]');
  const editor = page.locator('[data-slot="composer-text-input"]');
  await expect(editor).toBeVisible();
  await editor.fill('A clear, consistent toolbar');

  for (const width of [1440, 820, 390, 320, 1440]) {
    await page.setViewportSize({ width, height: 950 });
    // The sidebar animates when crossing its mobile breakpoint; inspect the settled layout.
    await expect.poll(() => footer.locator('button').evaluateAll((buttons, width) => buttons.every(button => {
      const box = button.getBoundingClientRect(); return box.left >= 0 && box.right <= width;
    }), width)).toBe(true);
    await expect.poll(() => footer.evaluate(element => {
      const form = element.closest('[data-slot="prompt-input"]')!;
      const outer = form.getBoundingClientRect();
      const radius = parseFloat(getComputedStyle(form).borderBottomLeftRadius);
      const errors: unknown[] = [];
      for (const control of element.querySelectorAll<HTMLElement>('.composer-toolbar-button, .composer-send-controls')) {
        const box = control.getBoundingClientRect();
        const visual = control.matches('.composer-send-controls') ? control.querySelector('button')! : control;
        const style = getComputedStyle(visual);
        for (const side of ['left', 'right'] as const) {
          const dx = side === 'left' ? box.left - outer.left : outer.right - box.right;
          const dy = outer.bottom - box.bottom;
          const value = side === 'left' ? style.borderBottomLeftRadius : style.borderBottomRightRadius;
          const [rx, ry = rx] = value.split(' ').map(parseFloat);
          const near = dx < radius && dy < radius;
          if (Math.abs(rx - (near ? radius - dx : 10)) > 0.1 || Math.abs(ry - (near ? radius - dy : 10)) > 0.1) {
            errors.push({ label: visual.getAttribute('aria-label'), side, radius, dx, dy, value,
              measured: control.style.cssText });
          }
        }
      }
      return errors;
    })).toEqual([]);
    const controls = await footer.locator('button').evaluateAll(buttons => buttons.map(button => {
      const style = getComputedStyle(button); const box = button.getBoundingClientRect();
      return { x: box.x, right: box.right, height: box.height, blur: style.backdropFilter, filter: style.filter,
        glass: button.classList.contains('liquid-control'), background: style.backgroundColor,
        topLeft: style.borderTopLeftRadius, topRight: style.borderTopRightRadius,
        alpha: Number(style.backgroundColor.match(/rgba\([^,]+,[^,]+,[^,]+,\s*([\d.]+)\)/)?.[1] ?? 1),
        neutral: button.classList.contains('composer-toolbar-button') };
    }));
    for (const button of controls) {
      expect(button.glass).toBe(false);
      expect(button.blur).toBe('none'); expect(button.filter).toBe('none');
      expect(button.height).toBe(32); expect(button.x).toBeGreaterThanOrEqual(0); expect(button.right).toBeLessThanOrEqual(width);
      if (button.neutral) expect(button.alpha).toBeLessThan(1);
      if (button.neutral) { expect(button.topLeft).toBe('10px'); expect(button.topRight).toBe('10px'); }
    }
    expect(new Set(controls.filter(button => button.neutral).map(button => button.background)).size).toBe(1);
    await page.mouse.move(0, 0);
    await page.screenshot({ path: `tmp/composer-toolbar-${width}-${theme}.png` });
  }
  // A taller editor moves the toolbar without losing its concentric lower corners or native editor.
  await editor.fill(Array.from({ length: 8 }, (_, i) => `Line ${i + 1}`).join('\n'));
  await expect(footer.locator('.composer-send-primary')).toHaveCSS('border-bottom-right-radius', '19px');
  await expect(editor).toContainText('Line 8');
  await footer.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(footer.getByRole('button', { name: 'Stop', exact: true })).toBeVisible();
  await editor.fill('A follow-up');
  const primary = footer.locator('.composer-send-primary');
  const menu = footer.getByRole('button', { name: 'Send options', exact: true });
  await expect(menu).toBeVisible();
  await expect(primary).toHaveCSS('border-bottom-right-radius', '0px');
  await expect(menu).toHaveCSS('border-bottom-right-radius', '19px');
  await expect(menu).toHaveCSS('backdrop-filter', 'none');
  await expect(menu).toHaveCSS('filter', 'none');
  await menu.click();
  await expect(page.getByRole('menu', { name: 'Send options', exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await editor.clear();
  await expect(primary).toHaveCSS('border-bottom-right-radius', '19px');
  expect(errors).toEqual([]);
});
