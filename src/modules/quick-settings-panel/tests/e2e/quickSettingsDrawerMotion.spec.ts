import { expect, test } from '@playwright/test';
import type { APIRequestContext, BrowserContext, Locator } from '@playwright/test';

async function signIn(request: APIRequestContext, context: BrowserContext, pinned = false) {
  const credentials = { username: 'codex-e2e', password: 'local-browser-fixture-password' };
  let account = await (await request.post('http://127.0.0.1:3088/api/auth/login', { data: credentials })).json();
  if (!account.success) account = await (await request.post('http://127.0.0.1:3088/api/auth/register', { data: credentials })).json();
  expect(account.success).toBe(true);
  await request.post('http://127.0.0.1:3088/api/user/complete-onboarding', { headers: { Authorization: `Bearer ${account.token}` } });
  await context.addInitScript(({ token, pinned }) => {
    localStorage.setItem('auth-token', token);
    localStorage.setItem('quickSettingsHandlePosition', JSON.stringify({ y: 50 }));
    localStorage.setItem('quickSettingsPanel', JSON.stringify({ pinned, tab: 'settings' }));
  }, { token: account.token, pinned });
}

async function recordToggle(handle: Locator, interrupt = false) {
  return handle.evaluate(async (element, reverse) => {
    const button = element as HTMLButtonElement;
    const drawer = document.querySelector<HTMLElement>('.liquid-drawer')!;
    const read = (elapsed: number) => {
      const handleBox = button.getBoundingClientRect();
      const drawerBox = drawer.getBoundingClientRect();
      return { elapsed, handleRight: handleBox.right, drawerLeft: drawerBox.left,
        gap: Math.abs(handleBox.right - drawerBox.left), drawerWidth: drawerBox.width };
    };
    const handleStyle = getComputedStyle(button);
    const drawerStyle = getComputedStyle(drawer);
    const styles = { focusVisible: button.matches(':focus-visible'), handleProperty: handleStyle.transitionProperty, handleDuration: handleStyle.transitionDuration,
      handleTiming: handleStyle.transitionTimingFunction, drawerProperty: drawerStyle.transitionProperty,
      drawerDuration: drawerStyle.transitionDuration, drawerTiming: drawerStyle.transitionTimingFunction };
    const samples = [read(0)];
    const originalOpen = drawer.classList.contains('translate-x-0');
    const workspaceRight = drawer.parentElement!.getBoundingClientRect().right;
    let targetOpen = !originalOpen;
    const start = performance.now();
    button.click();
    let interrupted = false;
    do {
      await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
      const elapsed = performance.now() - start;
      const sample = read(elapsed);
      samples.push(sample);
      if (reverse && !interrupted && Math.abs(sample.drawerLeft - samples[0].drawerLeft) > 2) {
        button.click(); interrupted = true; targetOpen = originalOpen;
      } else {
        const targetRight = workspaceRight - (targetOpen ? sample.drawerWidth : 0);
        if ((!reverse || interrupted) && Math.abs(sample.drawerLeft - targetRight) < 0.1 && Math.abs(sample.handleRight - targetRight) < 0.1) break;
      }
      // A loaded host may delay the first style commit; observe through completion rather than ending before motion starts.
    } while (performance.now() - start < 2000);
    return { styles, samples, interrupted };
  }, interrupt);
}

for (const viewport of [{ width: 390, height: 900 }, { width: 820, height: 1180 }, { width: 1440, height: 900 }]) {
  for (const reducedMotion of ['no-preference', 'reduce'] as const) test(`drawer and handle move together at ${viewport.width}px with ${reducedMotion}`, async ({ page, context, request }) => {
    await signIn(request, context);
    await page.setViewportSize(viewport);
    await page.emulateMedia({ reducedMotion });
    await page.route('https://fonts.googleapis.com/**', route => route.fulfill({ contentType: 'text/css', body: '' }));
    await page.goto('/session/e2e-main');
    const composer = page.locator('[data-slot="composer-text-input"]');
    await expect(composer).toBeVisible();
    await composer.fill('Keep this draft while toggling quick settings');
    const handle = page.getByRole('button', { name: /^(Open settings panel|Dragging handle|Close settings panel)$/ });
    await expect(handle).toBeVisible();
    // Hover exercises the global interactive-button transition rules as well as the drawer's own transition.
    await handle.hover();
    const opened = await recordToggle(handle);
    await expect(handle).toHaveAttribute('aria-label', 'Close settings panel');
    const closed = await recordToggle(handle);
    await expect(handle).toHaveAttribute('aria-label', 'Open settings panel');
    const reversed = await recordToggle(handle, true);
    await expect(handle).toHaveAttribute('aria-label', 'Open settings panel');
    await handle.focus();
    await page.keyboard.press('Shift');
    const focused = await recordToggle(handle);
    const focusedClosed = await recordToggle(handle);
    await expect(handle).toHaveAttribute('aria-label', 'Open settings panel');
    console.log(JSON.stringify({ event: 'quick-settings-drawer-motion', viewport, reducedMotion, opened, closed, reversed, focused, focusedClosed }));
    expect(focused.styles.focusVisible).toBe(true);
    for (const motion of [opened, closed, reversed, focused, focusedClosed]) {
      expect(Math.max(...motion.samples.map(sample => sample.gap))).toBeLessThanOrEqual(2);
      if (reducedMotion === 'no-preference') {
        expect(motion.styles.handleDuration).toBe(motion.styles.drawerDuration);
        expect(motion.styles.handleTiming).toBe(motion.styles.drawerTiming);
      }
    }
    if (reducedMotion === 'no-preference') expect(opened.samples.some(sample => {
      const distance = Math.abs(sample.drawerLeft - opened.samples[0].drawerLeft);
      return distance > 2 && distance < sample.drawerWidth - 2;
    })).toBe(true);
    await expect(composer).toHaveText('Keep this draft while toggling quick settings');
  });
}

test('a pinned drawer and its handle retain their immediate layout alignment', async ({ page, context, request }) => {
  await signIn(request, context, true);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.route('https://fonts.googleapis.com/**', route => route.fulfill({ contentType: 'text/css', body: '' }));
  await page.goto('/session/e2e-main');
  const composer = page.locator('[data-slot="composer-text-input"]');
  await expect(composer).toBeVisible();
  await composer.fill('Keep this pinned drawer draft');
  const handle = page.getByRole('button', { name: /^(Open settings panel|Close settings panel)$/ });
  const drawer = page.locator('.liquid-drawer');
  await expect(handle).toHaveAttribute('aria-label', 'Close settings panel');
  for (const open of [false, true]) {
    await handle.click();
    await expect(handle).toHaveAttribute('aria-label', open ? 'Close settings panel' : 'Open settings panel');
    await expect(drawer).toHaveCount(open ? 1 : 0);
    const geometry = await handle.evaluate(element => {
      const right = element.getBoundingClientRect().right;
      const drawer = document.querySelector('.liquid-drawer');
      const boundary = drawer ? drawer.getBoundingClientRect().left : element.parentElement!.getBoundingClientRect().right;
      return { right, boundary, gap: Math.abs(right - boundary), property: getComputedStyle(element).transitionProperty };
    });
    console.log(JSON.stringify({ event: 'quick-settings-pinned-motion', open, geometry }));
    expect(geometry.gap).toBeLessThanOrEqual(2);
    expect(geometry.property).not.toContain('translate');
  }
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('quickSettingsPanel')!).pinned)).toBe(true);
  await expect(composer).toHaveText('Keep this pinned drawer draft');
});
