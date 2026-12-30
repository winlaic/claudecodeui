import { expect, test } from '@playwright/test';

for (const touch of [false, true]) test(`outside menu dismissal consumes the first ${touch ? 'tap' : 'click'}`, async ({ browser, request }) => {
  test.setTimeout(120_000);
  const credentials = { username: 'codex-e2e', password: 'local-browser-fixture-password' };
  let account = await (await request.post('http://127.0.0.1:3088/api/auth/login', { data: credentials })).json();
  if (!account.success) account = await (await request.post('http://127.0.0.1:3088/api/auth/register', { data: credentials })).json();
  await request.post('http://127.0.0.1:3088/api/user/complete-onboarding', { headers: { Authorization: `Bearer ${account.token}` } });
  const context = await browser.newContext({ hasTouch: touch, viewport: { width: touch ? 390 : 1440, height: 1000 }, baseURL: 'http://127.0.0.1:5188' });
  await context.addInitScript(token => localStorage.setItem('auth-token', token), account.token);
  const page = await context.newPage();
  await page.route('https://fonts.googleapis.com/**', route => route.fulfill({ contentType: 'text/css', body: '' }));
  await page.route('**/api/commands/list', route => route.fulfill({ json: { builtIn: [{ name: 'help', description: 'Help' }], custom: [] } }));
  await page.route('**/api/providers/sessions/e2e-main/activities', route => route.fulfill({ json: { success: true, data: [
    { id: 'process:menu-test', kind: 'terminal', status: 'running', label: 'Menu test', processId: 'menu-test', cwd: '/fixture' },
  ] } }));
  let running = false;
  await page.route('**/api/providers/sessions/running', route => route.fulfill({ json: { success: true, data: {
    sessions: running ? [{ sessionId: 'e2e-main', startedAt: Date.now(), canInterrupt: true }] : [],
  } } }));
  await page.routeWebSocket(/\/ws\?/, socket => {
    const server = socket.connectToServer();
    socket.onMessage(message => {
      const frame = JSON.parse(message.toString());
      if (frame.type === 'chat.subscribe' || frame.type === 'chat.send') {
        if (frame.type === 'chat.send') running = true;
        socket.send(JSON.stringify({ kind: 'chat_subscribed', sessionId: 'e2e-main', isProcessing: running,
          activeTurnId: running ? 'menu-dismiss-turn' : null, pendingPermissions: [], asyncQuestions: [] }));
      }
      else server.send(message);
    });
    server.onMessage(message => socket.send(message));
  });
  await page.goto('/session/e2e-main');
  const editor = page.locator('[data-slot="composer-text-input"]');
  await editor.fill('Start a mocked run');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Stop', exact: true })).toBeVisible();
  await editor.fill('Keep this draft\nA second line avoids the inline layout threshold');
  await page.evaluate(() => {
    const button = document.createElement('button');
    button.id = 'outside-action'; button.textContent = 'Outside action'; button.dataset.presses = '0';
    Object.assign(button.style, { position: 'fixed', top: '85px', left: '10px', zIndex: '50000' });
    for (const type of ['pointerdown', 'mousedown', 'touchstart', 'click']) button.addEventListener(type, () => {
      button.dataset[type] = String(Number(button.dataset[type] ?? 0) + 1);
      if (type === 'click') button.dataset.presses = String(Number(button.dataset.presses) + 1);
    });
    document.body.append(button);
  });
  const target = page.locator('#outside-action');
  const press = async () => touch ? target.tap() : target.click();
  for (const name of ['Select model, approval policy and reasoning effort', 'Schedule this message', 'Background activity', 'Show all commands', 'Send options']) {
    await test.step(name, async () => {
      const trigger = name === 'Send options' ? page.locator('.composer-send-primary') : page.getByRole('button', { name, exact: true });
      const open = async () => {
        if (name === 'Send options') {
          if (touch) {
            const box = (await trigger.boundingBox())!;
            // Hold a touch pointer past Glisse's long-press threshold without clicking Send.
            await trigger.dispatchEvent('pointerdown', { pointerType: 'touch', isPrimary: true, pointerId: 7,
              clientX: box.x + box.width / 2, clientY: box.y + box.height / 2 });
          } else await trigger.click({ button: 'right' });
        } else await trigger.click();
      };
      await open();
      const menu = name === 'Background activity' ? page.getByRole('dialog', { name })
        : name === 'Show all commands' ? page.getByRole('listbox', { name: 'Available commands' }) : page.getByRole('menu');
      await expect(menu).toBeVisible();
      await expect(menu).not.toHaveAttribute('data-morphing');
      await target.evaluate(node => { for (const name of ['presses', 'pointerdown', 'mousedown', 'touchstart', 'click']) (node as HTMLElement).dataset[name] = '0'; });
      await press();
      await expect(menu).toHaveCount(0);
      await expect(target).toHaveAttribute('data-presses', '0');
      await expect(target).toHaveAttribute('data-pointerdown', '0');
      await expect(target).toHaveAttribute('data-mousedown', '0');
      await expect(target).toHaveAttribute('data-touchstart', '0');
      await press();
      await expect(target).toHaveAttribute('data-presses', '1');
      await expect(editor).toContainText('Keep this draft');
      if (name !== 'Send options') {
        await open();
        await expect(menu).toBeVisible();
        await expect(menu).not.toHaveAttribute('data-morphing');
        await page.keyboard.press('Escape');
        await expect(menu).toHaveCount(0);
        await open();
        await expect(menu).toBeVisible();
        await expect(menu).not.toHaveAttribute('data-morphing');
        if (name === 'Select model, approval policy and reasoning effort') {
          await menu.getByRole('menuitem', { name: /^Model settings/ }).click({ timeout: 10_000 });
          await expect(menu.getByRole('menuitem', { name: 'Back to settings', exact: true })).toBeVisible();
          await menu.getByRole('menuitem', { name: 'Back to settings', exact: true }).click();
          await expect(menu.getByRole('menuitem', { name: /^Model settings/ })).toBeVisible();
          await press();
          await expect(menu).toHaveCount(0);
          await expect(target).toHaveAttribute('data-presses', '1');
        } else if (name !== 'Show all commands') {
          // These popovers leave their trigger exposed and must still toggle on a second press.
          await trigger.click();
          await expect(menu).toHaveCount(0);
        } else {
          // The command list can cover its trigger on a short viewport; outside dismissal remains available.
          await press();
          await expect(menu).toHaveCount(0);
          await expect(target).toHaveAttribute('data-presses', '1');
        }
      }
    });
  }
  const commandsBadge = page.getByRole('button', { name: 'Show all commands', exact: true }).locator('.composer-count-badge');
  const activity = page.getByRole('button', { name: 'Background activity', exact: true });
  const activityBadge = activity.locator('.composer-count-badge');
  await expect(activityBadge).toBeVisible();
  await expect(activity).toHaveAttribute('data-icon', 'only');
  await expect(activity).toHaveCSS('width', '40px');
  await expect(activity).toHaveCSS('height', '40px');
  for (const theme of ['light', 'dark']) {
    await page.evaluate(theme => {
      document.documentElement.dataset.theme = theme;
      document.documentElement.classList.toggle('dark', theme === 'dark');
    }, theme);
    for (const badge of [commandsBadge, activityBadge]) {
      await expect(badge).toHaveCSS('text-shadow', 'none');
      await expect(badge).toHaveCSS('filter', 'none');
    }
    expect(await commandsBadge.evaluate(node => getComputedStyle(node).backgroundColor))
      .toBe(await activityBadge.evaluate(node => getComputedStyle(node).backgroundColor));
  }
  await page.screenshot({ path: `tmp/menu-dismiss-${touch ? 'touch' : 'mouse'}.png` });
  await context.close();
});
