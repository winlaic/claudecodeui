import { expect, test } from '@playwright/test';

test('many plugin views retain a usable native menu on phones and expand into segments when space becomes available', async ({ page, context, request }) => {
  const credentials = { username: 'codex-e2e', password: 'local-browser-fixture-password' };
  let account = await (await request.post('http://127.0.0.1:3088/api/auth/login', { data: credentials })).json();
  if (!account.success) account = await (await request.post('http://127.0.0.1:3088/api/auth/register', { data: credentials })).json();
  await request.post('http://127.0.0.1:3088/api/user/complete-onboarding', { headers: { Authorization: `Bearer ${account.token}` } });
  await context.addInitScript(token => localStorage.setItem('auth-token', token), account.token);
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
  await expect(header.locator('.workspace-view-trigger')).toBeVisible();
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await trigger.click();
  const picker = header.getByRole('radiogroup', { name: 'Workspace views' });
  await expect(picker.getByRole('radio')).toHaveCount(10);
  expect(await picker.evaluate(node => node.getAnimations().some(animation =>
    (animation.effect as KeyframeEffect).getKeyframes().some(frame => frame.width !== undefined)))).toBe(false);
  await expect(picker.getByRole('radio', { name: 'Chat', exact: true })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(trigger).toBeFocused();
  await expect(picker).toHaveCount(0);
  // Quickly reversing the opening gesture must not leave a stale wide surface or focus trap.
  for (let i = 0; i < 3; i++) { await trigger.click(); await page.keyboard.press('Escape'); }
  await expect(trigger).toHaveAttribute('aria-expanded', 'false');
  await expect(picker).toHaveCount(0);
});
