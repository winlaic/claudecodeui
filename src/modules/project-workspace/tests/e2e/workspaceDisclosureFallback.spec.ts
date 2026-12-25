import { expect, test } from '@playwright/test';

test('many plugin views retain a usable native menu when the icon-only expanded picker cannot fit', async ({ page, context, request }) => {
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
  await page.route('**/api/plugins', route => route.fulfill({ json: { plugins: Array.from({ length: 7 }, (_, i) => ({ name: `extra-${i}`, displayName: `Plugin ${i}`, enabled: true })) } }));
  await page.setViewportSize({ width: 320, height: 800 });
  await page.goto('/session/e2e-main');
  const header = page.locator('.workspace-header');
  const trigger = header.getByRole('button', { name: 'Workspace views: Chat', exact: true });
  await trigger.click();
  const menu = header.getByRole('menu');
  await expect(menu).toHaveClass(/lg-menu-card/);
  await expect(menu.getByRole('menuitem', { name: 'Plugin 6', exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  await page.setViewportSize({ width: 1600, height: 950 });
  await expect(header.locator('.workspace-view-disclosure')).toHaveAttribute('data-layout', /full|icons/);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const picker = header.getByRole('radiogroup', { name: 'Workspace views' });
  await expect(picker.getByRole('radio')).toHaveCount(10);
  expect(await picker.evaluate(node => node.getAnimations().some(animation =>
    (animation.effect as KeyframeEffect).getKeyframes().some(frame => frame.width !== undefined)))).toBe(false);
  await picker.getByRole('radio', { name: 'Chat', exact: true }).focus();
  await page.setViewportSize({ width: 320, height: 800 });
  await expect(header.getByRole('button', { name: 'Workspace views: Chat', exact: true })).toBeVisible();
  await expect(picker).toHaveCount(0);
});
