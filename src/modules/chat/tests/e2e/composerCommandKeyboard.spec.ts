import { expect, test } from '@playwright/test';

type KeyboardWindow = Window & { keyboardProbe: { visible: boolean; hides: number; shows: number; setVisible(value: boolean): void } };

test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 700 } });

test('command menu suspends the keyboard without blurring and restores only an open keyboard', async ({ page, context, request }) => {
  const credentials = { username: 'codex-e2e', password: 'local-browser-fixture-password' };
  let account = await (await request.post('http://127.0.0.1:3088/api/auth/login', { data: credentials })).json();
  if (!account.success) account = await (await request.post('http://127.0.0.1:3088/api/auth/register', { data: credentials })).json();
  expect(account.success).toBe(true);
  await request.post('http://127.0.0.1:3088/api/user/complete-onboarding', { headers: { Authorization: `Bearer ${account.token}` } });
  await context.addInitScript(token => {
    localStorage.setItem('auth-token', token);
    // Headless Chrome has no IME; drive the same keyboard and viewport APIs as Android.
    const viewport = new EventTarget();
    Object.assign(viewport, { height: innerHeight, width: innerWidth, offsetTop: 0, offsetLeft: 0, scale: 1 });
    Object.defineProperty(window, 'visualViewport', { configurable: true, value: viewport });
    const probe = { visible: false, hides: 0, shows: 0, setVisible(value: boolean) {
      probe.visible = value;
      Object.assign(viewport, { height: innerHeight - (value ? 350 : 0) });
      viewport.dispatchEvent(new Event('resize'));
    } };
    Object.defineProperty(navigator, 'virtualKeyboard', { configurable: true, value: {
      get boundingRect() { return { height: probe.visible ? 350 : 0 }; },
      hide() { probe.hides++; probe.setVisible(false); },
      show() { probe.shows++; probe.setVisible(true); },
    } });
    (window as unknown as KeyboardWindow).keyboardProbe = probe;
  }, account.token);
  await page.route('https://fonts.googleapis.com/**', route => route.fulfill({ contentType: 'text/css', body: '' }));
  await page.route('**/api/commands/list', route => route.fulfill({ json: { builtIn: [], custom: [] } }));
  await page.route('**/api/providers/codex/skills?**', route => route.fulfill({ json: { success: true, data: { skills: [{ name: 'skill-creator', command: '$skill-creator', description: 'Create a skill' }] } } }));
  await page.goto('/session/e2e-main');
  const editor = page.locator('[data-slot="composer-text-input"]');
  const trigger = page.getByRole('button', { name: 'Show all commands', exact: true });
  const menu = page.getByRole('listbox', { name: 'Available commands' });
  for (const prefix of ['¥', '￥']) {
    await editor.fill('请使用 ');
    await page.keyboard.insertText(prefix);
    await expect(menu).toBeVisible();
    await page.keyboard.insertText('skc');
    await menu.getByRole('option').filter({ hasText: '$skill-creator' }).tap();
    await expect(editor).toContainText('请使用 $skill-creator');
    await expect(menu).toHaveCount(0);
  }
  await editor.fill('Draft stays here');
  await editor.evaluate(element => {
    element.dataset.blurs = '0';
    element.addEventListener('blur', () => { element.dataset.blurs = String(Number(element.dataset.blurs) + 1); });
  });
  await page.evaluate(() => (window as unknown as KeyboardWindow).keyboardProbe.setVisible(true));
  await trigger.tap();
  await expect(menu).toBeVisible();
  await expect(editor).toBeFocused();
  expect(await page.evaluate(() => (window as unknown as KeyboardWindow).keyboardProbe.visible)).toBe(false);
  await expect.poll(() => page.locator('[data-slot="prompt-input"]').evaluate(node => node.getAnimations().filter(animation => animation.playState === 'running').length)).toBe(0);
  await page.screenshot({ path: 'tmp/command-keyboard-menu-mobile.png' });
  await trigger.tap();
  await expect(menu).toHaveCount(0);
  expect(await page.evaluate(() => (window as unknown as KeyboardWindow).keyboardProbe.visible)).toBe(true);
  await expect(editor).toBeFocused();
  await expect(editor).toHaveAttribute('data-blurs', '0');
  await trigger.tap();
  await menu.getByRole('option').filter({ hasText: '$skill-creator' }).tap();
  await expect(menu).toHaveCount(0);
  await expect(editor).toContainText('$skill-creator');
  expect(await page.evaluate(() => (window as unknown as KeyboardWindow).keyboardProbe.visible)).toBe(true);
  await expect(editor).toHaveAttribute('data-blurs', '0');
  await trigger.tap();
  await page.touchscreen.tap(180, 20);
  await expect(menu).toHaveCount(0);
  expect(await page.evaluate(() => (window as unknown as KeyboardWindow).keyboardProbe.visible)).toBe(true);
  await trigger.tap();
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  expect(await page.evaluate(() => (window as unknown as KeyboardWindow).keyboardProbe.visible)).toBe(true);
  await page.evaluate(() => (window as unknown as KeyboardWindow).keyboardProbe.setVisible(false));
  const shows = await page.evaluate(() => (window as unknown as KeyboardWindow).keyboardProbe.shows);
  await trigger.tap(); await trigger.tap();
  expect(await page.evaluate(() => (window as unknown as KeyboardWindow).keyboardProbe.shows)).toBe(shows);
  await editor.evaluate(element => element.blur());
  await trigger.tap();
  await expect(menu).toBeVisible();
  await expect(editor).toHaveAttribute('inputmode', 'none');
  await expect.poll(() => page.locator('[data-slot="prompt-input"]').evaluate(node => node.getAnimations().filter(animation => animation.playState === 'running').length)).toBe(0);
  await expect.poll(async () => (await menu.boundingBox())!.y + (await menu.boundingBox())!.height - (await trigger.boundingBox())!.y).toBeLessThanOrEqual(-7);
  await trigger.tap();
  expect(await page.evaluate(() => (window as unknown as KeyboardWindow).keyboardProbe.shows)).toBe(shows);
});

for (const width of [320, 390, 767]) for (const mode of ['visual', 'layout']) test(`long input keeps the utility toolbar reachable at ${width}px with a ${mode} keyboard`, async ({ page, context, request }) => {
  const credentials = { username: 'codex-e2e', password: 'local-browser-fixture-password' };
  let account = await (await request.post('http://127.0.0.1:3088/api/auth/login', { data: credentials })).json();
  if (!account.success) account = await (await request.post('http://127.0.0.1:3088/api/auth/register', { data: credentials })).json();
  expect(account.success).toBe(true);
  await request.post('http://127.0.0.1:3088/api/user/complete-onboarding', { headers: { Authorization: `Bearer ${account.token}` } });
  await context.addInitScript(token => localStorage.setItem('auth-token', token), account.token);
  await page.setViewportSize({ width, height: 700 });
  await page.goto('/session/e2e-main');
  const editor = page.locator('[data-slot="composer-text-input"]');
  await editor.fill(Array.from({ length: 50 }, (_, i) => `Line ${i + 1}`).join('\n'));
  // A layout-resizing IME (and landscape phone) leaves a short window.
  if (mode === 'layout') await page.setViewportSize({ width, height: 350 });
  else await page.evaluate(() => {
    const viewport = new EventTarget();
    Object.assign(viewport, { height: 350, width: innerWidth, offsetTop: 0, offsetLeft: 0, scale: 1 });
    Object.defineProperty(window, 'visualViewport', { configurable: true, value: viewport });
    // The workspace listener is attached to the original viewport; drive its keyboard offset too.
    document.documentElement.style.setProperty('--keyboard-height', '350px');
  });
  const trigger = page.getByRole('button', { name: 'Show all commands', exact: true });
  await expect.poll(async () => (await trigger.boundingBox())!.y).toBeGreaterThan(56);
  await expect(trigger).toBeInViewport();
  await expect.poll(async () => {
    const toolbar = (await trigger.boundingBox())!;
    const header = (await page.locator('[data-workspace-top-controls]').boundingBox())!;
    return toolbar.y - header.y - header.height;
  }).toBeLessThanOrEqual(24);
  expect(await page.locator('.composer-editor .cm-scroller').evaluate(node => node.scrollHeight > node.clientHeight)).toBe(true);
  await expect.poll(() => page.locator('[data-slot="prompt-input"]').evaluate(node => node.getAnimations().filter(animation => animation.playState === 'running').length)).toBe(0);
  await page.screenshot({ path: `tmp/command-keyboard-long-${width}-${mode}.png` });
});
