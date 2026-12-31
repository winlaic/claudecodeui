import { expect, test } from '@playwright/test';
import type { APIRequestContext, BrowserContext, Page } from '@playwright/test';

const prefix = process.env.CLOUDCLI_TEST_PREFIX ?? '';

test.use({ hasTouch: true, isMobile: true });

async function signIn(request: APIRequestContext, context: BrowserContext) {
  const credentials = { username: 'codex-e2e', password: 'local-browser-fixture-password' };
  let account = await (await request.post(`${prefix}/api/auth/login`, { data: credentials })).json();
  if (!account.success) account = await (await request.post(`${prefix}/api/auth/register`, { data: credentials })).json();
  expect(account.success).toBe(true);
  await request.post(`${prefix}/api/user/complete-onboarding`, { headers: { Authorization: `Bearer ${account.token}` } });
  await context.addInitScript(token => localStorage.setItem('auth-token', token), account.token);
}

async function enableNativeViewportPressure(page: Page) {
  // Relax the fixed scale before HTML parses. Updating viewport constraints after the first layout is not reliable in CDP.
  await page.route('**/session/e2e-main', async route => {
    const response = await route.fetch();
    await route.fulfill({ response, body: (await response.text()).replace('maximum-scale=1.0, minimum-scale=1.0, user-scalable=no, ', '') });
  });
}

test('opening the drawer by touch releases the composer without losing the draft', async ({ page, context, request }) => {
  await signIn(request, context);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route('https://fonts.googleapis.com/**', route => route.fulfill({ contentType: 'text/css', body: '' }));
  await page.goto(`${prefix}/session/e2e-main`);
  const editor = page.locator('[data-slot="composer-text-input"]');
  const sidebar = page.locator('.sidebar-material');
  await editor.tap();
  await page.keyboard.insertText('保留草稿');
  await page.setViewportSize({ width: 390, height: 520 });
  await expect(editor).toBeFocused();
  await page.getByRole('button', { name: 'Open menu', exact: true }).tap();
  await expect(sidebar).toBeVisible();
  await expect(editor).not.toBeFocused();
  await expect(page.locator('.composer-input-layout')).toHaveAttribute('data-expanded', 'false');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('button', { name: 'Close sidebar', exact: true }).tap({ position: { x: 380, y: 200 } });
  await expect(sidebar).toBeHidden();
  await expect(editor).not.toBeFocused();
  await expect(editor).toHaveText('保留草稿');
  await editor.tap();
  await expect(editor).toBeFocused();
});

test('the first tap on the workspace picker survives keyboard dismissal', async ({ page, context, request }) => {
  await signIn(request, context);
  await page.route('https://fonts.googleapis.com/**', route => route.fulfill({ contentType: 'text/css', body: '' }));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${prefix}/session/e2e-main`);
  const editor = page.locator('[data-slot="composer-text-input"]');
  const header = page.locator('header.workspace-header');
  const picker = header.getByRole('radiogroup', { name: 'Workspace views' });
  await editor.tap();
  await page.keyboard.insertText('未发送的草稿');
  await page.setViewportSize({ width: 390, height: 520 });
  await expect(editor).toBeFocused();
  await header.getByRole('button', { name: 'Workspace views: Chat', exact: true }).tap();
  await expect(editor).not.toBeFocused();
  await expect(picker).toBeVisible();
  // The keyboard can restore the available height over several frames.
  for (const height of [640, 740, 844]) {
    await page.setViewportSize({ width: 390, height });
    await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => resolve())));
  }
  await expect(header.locator('.workspace-view-disclosure')).not.toHaveAttribute('data-picker-transition');
  await picker.getByRole('radio', { name: 'Files', exact: true }).tap();
  await expect(header.getByRole('button', { name: 'Workspace views: Files', exact: true })).toBeVisible();
});

for (const viewport of [{ width: 390, height: 900 }, { width: 768, height: 1024 }, { width: 1024, height: 1366 }]) {
  for (const mode of ['visual', 'layout']) test(`workspace header gestures stay put with a ${mode} keyboard at ${viewport.width}x${viewport.height}`, async ({ page, context, request }) => {
    await signIn(request, context);
    await page.route('https://fonts.googleapis.com/**', route => route.fulfill({ contentType: 'text/css', body: '' }));
    await page.setViewportSize(viewport);
    if (mode === 'visual') await enableNativeViewportPressure(page);
    await page.goto(`${prefix}/session/e2e-main`);
    await expect(page.locator('[data-slot="composer-text-input"]')).toBeVisible();
    await page.locator('[data-slot="composer-text-input"]').fill('Keep the keyboard composer draft');
    if (viewport.width < 768) await page.getByRole('button', { name: 'Open menu', exact: true }).click();
    await expect.poll(() => page.locator('.sidebar-material').evaluate(element => element.getBoundingClientRect().left)).toBe(0);
    const settings = page.getByRole('button', { name: 'Settings', exact: true });
    await expect(settings).toBeVisible();
    const cdp = await context.newCDPSession(page);
    const metrics = () => page.evaluate(() => ({ scrollY, documentTop: document.scrollingElement!.scrollTop,
      viewportTop: visualViewport!.offsetTop, viewportHeight: visualViewport!.height,
      layoutHeight: innerHeight, scale: visualViewport!.scale,
      shell: document.querySelector('.chat-messages-pane')!.parentElement!.closest('.fixed.inset-0')!.getBoundingClientRect().toJSON() }));
    try {
      const keyboardHeight = Math.round(viewport.height * 0.35);
      const shrink = async () => {
        if (mode === 'layout') await page.setViewportSize({ width: viewport.width, height: viewport.height - keyboardHeight });
        else {
          // Chromium's desktop CDP cannot open Android IME. Native page scale creates the same visual/layout height gap and actual viewport panning.
          await cdp.send('Emulation.setPageScaleFactor', { pageScaleFactor: 1 });
          await cdp.send('Emulation.setPageScaleFactor', { pageScaleFactor: viewport.height / (viewport.height - keyboardHeight) });
        }
        await expect.poll(async () => (await metrics()).shell.height).toBeCloseTo(viewport.height - keyboardHeight, 0);
      };
      for (const label of ['Settings', 'Create new project']) {
        await shrink();
        const button = label === 'Settings' ? settings : page.getByRole('button', { name: label, exact: true });
        await expect(button).toBeVisible();
        const bounds = (await button.boundingBox())!;
        const before = await metrics();
        expect(bounds.y + bounds.height).toBeLessThanOrEqual(before.shell.bottom);
        const x = bounds.x + bounds.width / 2;
        const y = bounds.y + bounds.height / 2;
        const target = await button.evaluate(element => {
          const rect = element.getBoundingClientRect();
          const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
          return { hit: hit === element || element.contains(hit), className: hit?.getAttribute('class') };
        });
        expect(target.hit).toBe(true);
        await button.evaluate(element => {
          element.addEventListener('touchstart', event => {
            const target = (event.target as Element).closest('a,button');
            element.setAttribute('data-touch-origin', target?.getAttribute('aria-label') ?? target?.textContent?.trim() ?? '');
          }, { once: true });
        });
        const timestamp = Date.now() / 1000;
        const travel = Math.min(200, Math.max(20, y - 12));
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', timestamp, touchPoints: [{ x, y, id: 1 }] });
        for (let index = 1; index <= 4; index++) await cdp.send('Input.dispatchTouchEvent', {
          type: 'touchMove', timestamp: timestamp + index * 0.016,
          touchPoints: [{ x, y: y - index * travel / 4, id: 1 }],
        });
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', timestamp: timestamp + 0.08, touchPoints: [] });
        // Wait for the actual native viewport gesture, including its momentum, to settle.
        await page.evaluate(async () => {
          let previous = visualViewport!.offsetTop; let stable = 0;
          for (let frame = 0; frame < 120; frame++) {
            await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
            stable = Math.abs(visualViewport!.offsetTop - previous) < 0.5 ? stable + 1 : 0; previous = visualViewport!.offsetTop;
            if (stable >= 4) return;
          }
          throw new Error('Native viewport gesture did not settle');
        });
        const after = await metrics();
        console.log(JSON.stringify({ viewport, mode, label, bounds, target, before, after, touchOrigin: await button.getAttribute('data-touch-origin') }));
        expect(await button.getAttribute('data-touch-origin')).toBe(label);
        expect.soft(after.viewportTop).toBeLessThanOrEqual(0.5);
        expect.soft(after.scrollY).toBe(0);
        expect.soft(after.documentTop).toBe(0);
      }
      await cdp.send('Emulation.setPageScaleFactor', { pageScaleFactor: 1 });
      await page.setViewportSize(viewport);
      await expect(page.locator('[data-slot="composer-text-input"]')).toHaveText('Keep the keyboard composer draft');
    } finally { await cdp.detach(); }
  });
}

for (const scenario of [{ width: 768, region: 'sidebar' }, { width: 390, region: 'sidebar' }, { width: 768, region: 'chat' }]) {
  test(`native ${scenario.region} panning remains available inside the workspace at ${scenario.width}px`, async ({ page, context, request }) => {
    await signIn(request, context);
    await page.setViewportSize({ width: scenario.width, height: 1024 });
    await page.route('https://fonts.googleapis.com/**', route => route.fulfill({ contentType: 'text/css', body: '' }));
    await enableNativeViewportPressure(page);
    await page.goto(`${prefix}/session/e2e-main`);
    await expect(page.locator('[data-slot="composer-text-input"]')).toBeVisible();
    if (scenario.width < 768) await page.getByRole('button', { name: 'Open menu', exact: true }).click();
    if (scenario.region === 'sidebar') await expect.poll(() => page.locator('.sidebar-material').evaluate(element => element.getBoundingClientRect().left)).toBe(0);
    const cdp = await context.newCDPSession(page);
    try {
      await cdp.send('Emulation.setPageScaleFactor', { pageScaleFactor: 1024 / 666 });
      await expect.poll(() => page.evaluate(() => visualViewport!.height)).toBeCloseTo(666, 0);
      if (scenario.region === 'sidebar') {
        await page.getByRole('button', { name: 'Settings', exact: true }).evaluate(element => {
          const scroller = element.closest('.flex.h-full.flex-col')!.querySelector<HTMLElement>('.overflow-auto')!;
          scroller.dataset.nativeScrollProbe = 'true';
        });
      } else await page.locator('.chat-messages-pane').evaluate(element => { element.setAttribute('data-native-scroll-probe', 'true'); });
      const scroller = page.locator('[data-native-scroll-probe="true"]');
      // Supply enough local content to test the existing scroll port's native gesture policy, independently of project/message counts.
      await scroller.evaluate(element => {
        const filler = document.createElement('div'); filler.style.height = '2000px'; filler.textContent = 'Scrollable gesture fixture';
        const content = element.querySelector('.chat-content-width') ?? element; content.appendChild(filler);
      });
      await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
      await scroller.evaluate(element => { element.scrollTop = 200; });
      await expect.poll(() => scroller.evaluate(element => element.scrollTop)).toBe(200);
      const bounds = (await scroller.boundingBox())!;
      const x = bounds.x + Math.min(bounds.width / 2, 120); const y = bounds.y + Math.min(bounds.height * 0.6, 180);
      const timestamp = Date.now() / 1000;
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', timestamp, touchPoints: [{ x, y, id: 1 }] });
      for (let index = 1; index <= 4; index++) await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchMove', timestamp: timestamp + index * 0.016, touchPoints: [{ x, y: y - index * 25, id: 1 }],
      });
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', timestamp: timestamp + 0.08, touchPoints: [] });
      await expect.poll(() => scroller.evaluate(element => element.scrollTop)).toBeGreaterThan(200);
      const after = await scroller.evaluate(element => ({ scrollTop: element.scrollTop, viewportTop: visualViewport!.offsetTop, documentTop: scrollY }));
      console.log(JSON.stringify({ scenario, after }));
      expect(after.viewportTop).toBeLessThanOrEqual(0.5); expect(after.documentTop).toBe(0);
    } finally { await cdp.detach(); }
  });
}
