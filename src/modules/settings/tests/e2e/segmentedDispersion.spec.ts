import { expect, test } from '@playwright/test';

for (const width of [820, 1440]) for (const theme of ['light', 'dark'] as const) test(`global dispersion updates both segmented controls at ${width}px in ${theme}`, async ({ page, request, context }) => {
  const credentials = { username: 'codex-e2e', password: 'local-browser-fixture-password' };
  let account = await (await request.post('http://127.0.0.1:3088/api/auth/login', { data: credentials })).json();
  if (!account.success) account = await (await request.post('http://127.0.0.1:3088/api/auth/register', { data: credentials })).json();
  await request.post('http://127.0.0.1:3088/api/user/complete-onboarding', { headers: { Authorization: `Bearer ${account.token}` } });
  await context.addInitScript(token => localStorage.setItem('auth-token', token), account.token);
  await page.route('https://fonts.googleapis.com/**', route => route.fulfill({ contentType: 'text/css', body: '' }));
  await page.route('**/api/user/preferences', route => route.fulfill({ json: { preferences: { theme, liquidGlassDesktop: { preset: 'full' } } } }));
  await page.setViewportSize({ width, height: 900 });
  await page.goto('/session/e2e-main');
  const controls = page.locator('.workspace-view-switch, .sidebar-mode-switch');
  await expect(controls).toHaveCount(2);
  const scales = () => controls.evaluateAll(elements => elements.map(element => {
    const lens = element.querySelector('.lg-tab-lens')!;
    const id = lens.getAttribute('style')?.match(/--lg-filter:\s*url\(["']?#([^"')]+)/)?.[1];
    return [...(id ? document.getElementById(id)?.querySelectorAll('feDisplacementMap') ?? [] : [])].map(map => Number(map.getAttribute('scale')));
  }));
  await expect.poll(async () => (await scales()).every(values => values.length === 3)).toBe(true);
  const initial = await scales();
  expect(initial.every(values => values.length === 3 && values[0] !== values[2])).toBe(true);
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Settings', exact: true });
  await dialog.getByRole('button', { name: 'Appearance', exact: true }).click();
  const slider = dialog.getByRole('slider', { name: 'Color dispersion', exact: true });
  await slider.fill('0');
  await expect.poll(scales).toEqual(initial.map(values => [values[1]]));
  await slider.fill('1.2');
  await expect.poll(async () => (await scales()).map(values => values.length === 3 ? (values[0] - values[2]) / values[1] : 0)).toEqual([expect.closeTo(0.14, 5), expect.closeTo(0.14, 5)]);
  await page.keyboard.press('Escape');
  for (const control of await controls.all()) {
    const selected = control.getByRole('radio', { checked: true });
    const box = (await selected.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await expect(control).toHaveAttribute('data-lensing');
    await expect.poll(() => control.locator('.lg-tab-lensed').evaluate(element => {
      const id = getComputedStyle(element).filter.match(/url\(["']?#([^"')]+)/)?.[1];
      const scales = [...(id ? document.getElementById(id)?.querySelectorAll('feDisplacementMap') ?? [] : [])].map(map => Number(map.getAttribute('scale')));
      return scales.length >= 6 ? scales[0] / scales[4] : 0;
    })).toBeCloseTo(1.04, 5);
    await page.screenshot({ path: `tmp/segment-dispersion-${width}-${theme}.png` });
    await page.mouse.up();
    await expect(selected).toHaveAttribute('aria-checked', 'true');
  }
});
