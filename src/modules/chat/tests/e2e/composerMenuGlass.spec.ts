import { expect, test } from '@playwright/test';
import type { Locator } from '@playwright/test';

test.use({ hasTouch: true, isMobile: true });

async function readMaterial(menu: Locator) {
  return menu.evaluate(element => {
    const style = getComputedStyle(element);
    const rect = element.getBoundingClientRect();
    return { background: style.backgroundColor, blur: style.backdropFilter, opacity: style.opacity,
      width: rect.width, height: rect.height, left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom,
      viewportWidth: innerWidth, viewportHeight: innerHeight };
  });
}

for (const width of [360, 820, 1440]) for (const theme of ['light', 'dark'] as const) {
  test(`composer popovers use translucent glass at ${width}px in ${theme}`, async ({ page, context, request }) => {
    const credentials = { username: 'codex-e2e', password: 'local-browser-fixture-password' };
    let account = await (await request.post('http://127.0.0.1:3088/api/auth/login', { data: credentials })).json();
    if (!account.success) account = await (await request.post('http://127.0.0.1:3088/api/auth/register', { data: credentials })).json();
    expect(account.success).toBe(true);
    await request.post('http://127.0.0.1:3088/api/user/complete-onboarding', { headers: { Authorization: `Bearer ${account.token}` } });
    await context.addInitScript(token => localStorage.setItem('auth-token', token), account.token);
    await page.setViewportSize({ width, height: 900 });
    await page.emulateMedia({ colorScheme: theme });
    await page.route('https://fonts.googleapis.com/**', route => route.fulfill({ contentType: 'text/css', body: '' }));
    await page.route('**/api/commands/list', route => route.fulfill({ json: { builtIn: [{ name: 'help', description: 'Show available commands' }], custom: [] } }));
    await page.route('**/api/providers/sessions/e2e-main/activities', route => route.fulfill({ json: { success: true, data: [
      { id: 'process:glass-task', kind: 'terminal', status: 'running', label: 'Glass task', processId: 'glass-task', cwd: '/fixture' },
    ] } }));
    let running = false;
    await page.route('**/api/providers/sessions/running', route => route.fulfill({ json: { success: true, data: {
      sessions: running ? [{ sessionId: 'e2e-main', startedAt: Date.now(), canInterrupt: true }] : [],
    } } }));
    // Keep the real submit and subscription path while preventing a UI material test from starting a model turn.
    await page.routeWebSocket(/\/ws\?/, socket => {
      const server = socket.connectToServer();
      socket.onMessage(message => {
        const frame = JSON.parse(message.toString());
        if (frame.type === 'chat.send' || frame.type === 'chat.subscribe') {
          if (frame.type === 'chat.send') running = true;
          socket.send(JSON.stringify({ kind: 'chat_subscribed', sessionId: 'e2e-main', isProcessing: running,
            activeTurnId: running ? 'glass-menu-turn' : null, pendingPermissions: [], asyncQuestions: [] }));
        } else server.send(message);
      });
      server.onMessage(message => socket.send(message));
    });
    await page.goto('/session/e2e-main');
    const composer = page.locator('[data-slot="composer-text-input"]');
    await expect(composer).toBeVisible();
    await expect.poll(() => page.evaluate(() => document.documentElement.classList.contains('dark'))).toBe(theme === 'dark');
    await composer.fill('Keep this draft while inspecting the glass menus');
    const materials = [];
    for (const control of [
      { name: /^Select model/, role: 'menu' as const, menu: /^Select model/ },
      { name: /^Conversation mode:/, role: 'menu' as const, menu: 'Conversation mode' },
      { name: /How should Codex actions be approved/, role: 'menu' as const, menu: /How should Codex actions be approved/ },
      { name: 'Schedule this message', role: 'menu' as const, menu: 'Schedule this message' },
      { name: 'Background activity', role: 'dialog' as const, menu: 'Background activity' },
    ]) {
      await page.getByRole('button', { name: control.name }).click();
      const menu = page.getByRole(control.role, { name: control.menu });
      await expect(menu).toBeVisible();
      materials.push({ name: String(control.menu), ...await readMaterial(menu) });
      await page.keyboard.press('Escape');
      await expect(menu).toHaveCount(0);
      await expect(composer).toHaveText('Keep this draft while inspecting the glass menus');
    }
    await page.locator('.liquid-input button.relative:has(svg.lucide-message-square)').click();
    const commands = page.locator('.command-menu');
    await expect(commands).toBeVisible();
    materials.push({ name: 'Commands', ...await readMaterial(commands) });
    await page.keyboard.press('Escape');
    await expect(commands).toHaveCount(0);
    await expect(composer).toHaveText('Keep this draft while inspecting the glass menus');

    await page.getByRole('button', { name: 'Send', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Stop', exact: true })).toBeVisible();
    await composer.fill('Keep this running draft');
    await page.getByRole('button', { name: 'Send options', exact: true }).click();
    const sendMenu = page.getByRole('menu', { name: 'Send options', exact: true });
    await expect(sendMenu).toBeVisible();
    materials.push({ name: 'Send options', ...await readMaterial(sendMenu) });
    await page.keyboard.press('Escape');
    await expect(sendMenu).toHaveCount(0);
    await expect(composer).toHaveText('Keep this running draft');

    console.log(JSON.stringify({ event: 'composer-menu-materials', width, theme, materials }));
    expect(materials).toHaveLength(7);
    for (const material of materials) {
      expect(Number(material.background.match(/,\s*([\d.]+)\)$/)?.[1] ?? 1)).toBeLessThanOrEqual(0.25);
      expect(material.blur).toContain('blur(12px)');
      expect(material.opacity).toBe('1');
      expect(material.left).toBeGreaterThanOrEqual(7.5);
      expect(material.right).toBeLessThanOrEqual(material.viewportWidth - 7.5);
      expect(material.top).toBeGreaterThanOrEqual(7.5);
      expect(material.bottom).toBeLessThanOrEqual(material.viewportHeight - 7.5);
    }
    if (width === 1440) {
      const client = await context.newCDPSession(page);
      await client.send('Emulation.setEmulatedMedia', { features: [
        { name: 'color-scheme', value: theme }, { name: 'prefers-reduced-transparency', value: 'reduce' },
      ] });
      await page.getByRole('button', { name: /^Select model/ }).click();
      const menu = page.getByRole('menu', { name: /^Select model/ });
      const reduced = await readMaterial(menu);
      expect(reduced.background).toMatch(/^rgb\(/);
      expect(reduced.blur).toBe('none');
      await page.keyboard.press('Escape');
      await page.locator('.liquid-input button.relative:has(svg.lucide-message-square)').click();
      const reducedCommands = await readMaterial(page.locator('.command-menu'));
      expect(reducedCommands.background).toMatch(/^rgb\(/);
      expect(reducedCommands.blur).toBe('none');
      await page.keyboard.press('Escape');
      await client.detach();
    }
  });
}
