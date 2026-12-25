import { expect, test } from '@playwright/test';

test.use({ hasTouch: true });

for (const theme of ['light', 'dark'] as const) test(`non-desktop view navigation uses two expanded tiers and the elastic fallback in ${theme}`, async ({ page, context, request }) => {
  const credentials = { username: 'codex-e2e', password: 'local-browser-fixture-password' };
  let account = await (await request.post('http://127.0.0.1:3088/api/auth/login', { data: credentials })).json();
  if (!account.success) account = await (await request.post('http://127.0.0.1:3088/api/auth/register', { data: credentials })).json();
  await request.post('http://127.0.0.1:3088/api/user/complete-onboarding', { headers: { Authorization: `Bearer ${account.token}` } });
  await context.addInitScript(token => {
    localStorage.setItem('auth-token', token);
    const nativeMatchMedia = window.matchMedia.bind(window);
    window.matchMedia = query => query === '(pointer: coarse)' || query === '(hover: none)'
      ? { matches: true, media: query, onchange: null, addListener: () => {}, removeListener: () => {}, addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => true }
      : query === '(hover: hover)'
        ? { matches: false, media: query, onchange: null, addListener: () => {}, removeListener: () => {}, addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => true }
        : nativeMatchMedia(query);
  }, account.token);
  await page.route('https://fonts.googleapis.com/**', route => route.fulfill({ contentType: 'text/css', body: '' }));
  await page.route('**/api/user/preferences', route => route.fulfill({ json: { preferences: { theme } } }));
  await page.route('**/api/plugins', route => route.fulfill({ json: { plugins: ['Notes', 'Board'].map(name => ({ name: name.toLowerCase(), displayName: name, enabled: true })) } }));
  await page.setViewportSize({ width: 320, height: 844 });
  await page.goto('/session/e2e-main');
  const header = page.locator('header.workspace-header');
  const root = header.locator('.workspace-view-disclosure');
  const picker = header.getByRole('radiogroup', { name: 'Workspace views' });
  await expect(root).toHaveAttribute('data-layout', 'collapsed');
  const seen = new Set<string>();
  let activeLabel = 'Chat';
  for (const width of [320, 360, 390, 640, 767, 820, 1024, 1280, 1600, 390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    await expect(header.locator('[data-workspace-top-controls]')).toHaveCount(1);
    // Crossing the sidebar breakpoint changes the actual allocation while its native spring settles.
    await root.evaluate(async node => {
      let previous = '';
      let stable = 0;
      while (stable < 12) {
        await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
        const main = node.closest('.liquid-main')!.getBoundingClientRect();
        const nav = node.closest<HTMLElement>('[data-workspace-navigation], [data-workspace-top-controls]')!;
        const current = `${main.x.toFixed(2)}:${main.width.toFixed(2)}:${nav.clientWidth}`;
        stable = current === previous ? stable + 1 : 0;
        previous = current;
      }
    });
    const trigger = header.getByRole('button', { name: `Workspace views: ${activeLabel}`, exact: true });
    await expect(root).toHaveAttribute('data-layout', /full|icons|collapsed/);
    expect(await root.getAttribute('data-layout')).toBe('collapsed');
    seen.add('collapsed');
    await expect(trigger).toHaveCSS('border-radius', '50%');
    expect((await trigger.boundingBox())!.width).toBe(40);
    await trigger.tap();
    await expect(picker).toBeVisible();
    await expect(picker.getByRole('radio')).toHaveCount(5);
    expect(await picker.getByRole('radio').evaluateAll(nodes => nodes.map(node => node.querySelectorAll('svg').length))).toEqual([1, 1, 1, 1, 1]);
    await expect.poll(() => picker.evaluate(node => node.getAnimations().filter(animation => animation.playState === 'running').length)).toBe(0);
    const bounds = (await picker.boundingBox())!;
    expect(bounds.x).toBeGreaterThanOrEqual(64);
    expect(bounds.x + bounds.width).toBeLessThanOrEqual(width - 8);
    expect(bounds.height).toBe(40);
    const compact = await picker.evaluate(node => node.hasAttribute('data-compact'));
    if (compact) {
      const sizes = await picker.getByRole('radio').evaluateAll(nodes => nodes.map(node => node.getBoundingClientRect().width));
      expect(sizes.every(size => size >= 32 && size <= 40)).toBe(true);
      seen.add('icons');
    } else seen.add('full');
    await page.screenshot({ path: `tmp/workspace-tiers-${width}-${theme}.png` });
    await picker.getByRole('radio', { name: 'Files', exact: true }).tap();
    await expect(picker).toHaveCount(0);
    await header.getByRole('button', { name: 'Workspace views: Files', exact: true }).tap();
    await expect.poll(() => picker.evaluate(node => node.getAnimations().filter(animation => animation.playState === 'running').length)).toBe(0);
    await expect(picker.getByRole('radio', { name: 'Files', exact: true })).toHaveAttribute('aria-checked', 'true');
    activeLabel = 'Files';
  }
  expect(seen.has('collapsed')).toBe(true);
  expect(seen.has('full') || seen.has('icons')).toBe(true);
  await header.getByRole('button', { name: 'Workspace views: Files', exact: true }).tap();
  await expect(picker.getByRole('radio', { name: 'Files', exact: true })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(picker).toHaveCount(0);
  await header.getByRole('button', { name: 'Workspace views: Files', exact: true }).tap();
  await page.touchscreen.tap(20, 200);
  await expect(picker).toHaveCount(0);
});
