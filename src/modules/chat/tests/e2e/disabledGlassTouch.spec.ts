import { expect, test } from '@playwright/test';

test.use({ hasTouch: true });

for (const width of [678, 820]) for (const theme of ['light', 'dark']) for (const low of [false, true]) test(`disabled glass keeps its resting material after tablet taps at ${width}px ${theme} ${low ? 'low' : 'full'} effects`, async ({ page, context, request }) => {
  const credentials = { username: 'codex-e2e', password: 'local-browser-fixture-password' };
  let account = await (await request.post('/api/auth/login', { data: credentials })).json();
  if (!account.success) account = await (await request.post('/api/auth/register', { data: credentials })).json();
  expect(account.success).toBe(true);
  await request.post('/api/user/complete-onboarding', { headers: { Authorization: `Bearer ${account.token}` } });
  await context.addInitScript(token => localStorage.setItem('auth-token', token), account.token);
  await context.route('https://fonts.googleapis.com/**', route => route.fulfill({ contentType: 'text/css', body: '' }));
  await page.route('**/api/user/preferences', route => route.request().method() === 'GET'
    ? route.fulfill({ json: { preferences: { theme, liquidGlassDesktop: low ? { preset: 'low', blur: 6, bend: 0, dispersion: 0, shine: 0, stretch: 'none' } : {} } } })
    : route.continue());
  await page.setViewportSize({ width, height: 1100 });
  await page.goto('/session/e2e-main');
  await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
  if (low) await expect(page.locator('html')).toHaveAttribute('data-glisse-refraction', 'off');
  const buttons = page.locator('.composer-toolbar button.lg-button:disabled:not([aria-hidden="true"])');
  await expect(buttons).toHaveCount(2);
  const material = (index: number) => buttons.nth(index).evaluate(button => {
    const style = getComputedStyle(button);
    return { background: style.backgroundColor, opacity: style.opacity, after: getComputedStyle(button, '::after').opacity,
      pressed: button.hasAttribute('data-pressed'), active: button.matches(':active'), hover: button.matches(':hover'), focus: button.matches(':focus') };
  });
  for (let index = 0; index < await buttons.count(); index++) {
    const button = buttons.nth(index);
    await expect(button).toHaveCSS('opacity', '0.35');
    const before = await material(index);
    await page.screenshot({ path: `tmp/disabled-glass-before-${width}-${theme}-${low}-${index}.png` });
    const box = (await buttons.nth(index).boundingBox())!;
    await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
    await page.waitForTimeout(300);
    const after = await material(index);
    await page.screenshot({ path: `tmp/disabled-glass-after-${width}-${theme}-${low}-${index}.png` });
    await page.touchscreen.tap(width / 2, 200);
    const restored = await material(index);
    console.log(JSON.stringify({ width, theme, low, index, before, after, restored }));
    await page.screenshot({ path: `tmp/disabled-glass-restored-${width}-${theme}-${low}-${index}.png` });
    expect(after.background).toBe(before.background);
    expect(after.opacity).toBe('0.35');
    expect(after.pressed).toBe(false);
    expect(restored.background).toBe(before.background);
    expect(restored.opacity).toBe(before.opacity);
  }
});
