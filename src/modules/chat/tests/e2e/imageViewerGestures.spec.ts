import { devices, expect, test } from '@playwright/test';

test.use({ ...devices['Pixel 7'] });

for (const width of [320, 390, 820, 1280]) test(`image viewer supports touch zoom and pan at ${width}px`, async ({ page, context, request }) => {
  const credentials = { username: 'codex-e2e', password: 'local-browser-fixture-password' };
  let account = await (await request.post('http://127.0.0.1:3088/api/auth/login', { data: credentials })).json();
  if (!account.success) account = await (await request.post('http://127.0.0.1:3088/api/auth/register', { data: credentials })).json();
  expect(account.success).toBe(true);
  await request.post('http://127.0.0.1:3088/api/user/complete-onboarding', { headers: { Authorization: `Bearer ${account.token}` } });
  await context.addInitScript(token => localStorage.setItem('auth-token', token), account.token);
  await page.route('https://fonts.googleapis.com/**', route => route.fulfill({ contentType: 'text/css', body: '' }));
  await page.setViewportSize({ width, height: 900 });
  if (width === 390) {
    await page.route('**/api/notifications/history**', route => route.fulfill({ json: { success: true, data: {
      notifications: [{ sequence: 1, id: 'notice', sessionId: 'e2e-main', provider: 'codex',
        projectName: 'Project', sessionName: 'Task', event: 'finished', createdAt: new Date().toISOString() }],
      total: 1, hasMore: false,
    } } }));
  }
  await page.goto('/session/e2e-main');
  await expect(page.locator('[data-slot="composer-text-input"]')).toBeVisible();
  const transfer = await page.evaluateHandle(() => {
    const data = new DataTransfer();
    data.items.add(new File(['<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="800"><rect width="1200" height="800" fill="#678b9b"/><circle cx="600" cy="400" r="150" fill="#b9d6c7"/></svg>'], 'gesture.svg', { type: 'image/svg+xml' }));
    return data;
  });
  await page.getByTestId('chat-attachment-dropzone').dispatchEvent('drop', { dataTransfer: transfer });
  await page.getByRole('button', { name: 'Expand gesture.svg', exact: true }).click();
  const viewer = page.getByRole('dialog', { name: 'gesture.svg', exact: true });
  await expect(viewer).toBeVisible();
  const image = viewer.getByRole('img', { name: 'gesture.svg', exact: true });
  await expect.poll(() => image.evaluate(node => (node as HTMLImageElement).naturalWidth)).toBe(1200);
  // Glisse's modal springs in; measure only after its transform settles.
  await page.waitForTimeout(700);
  const initial = (await image.boundingBox())!;
  expect(Math.abs(initial.width / initial.height - 1.5)).toBeLessThan(0.01);
  const closeBounds = (await viewer.getByRole('button', { name: 'Close image preview', exact: true }).boundingBox())!;
  expect(width - closeBounds.x - closeBounds.width).toBeLessThan(30);
  await image.tap();
  await expect(viewer).toBeVisible();
  const x = width / 2, y = initial.y + initial.height / 2;
  const cdp = await context.newCDPSession(page);
  try {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: x - 30, y, id: 1 }, { x: x + 30, y, id: 2 }] });
    for (const distance of [40, 50, 60]) await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchMove', touchPoints: [{ x: x - distance, y, id: 1 }, { x: x + distance, y, id: 2 }],
    });
    await expect.poll(async () => (await image.boundingBox())!.width / initial.width).toBeCloseTo(2, 1);
    const beforeLift = (await image.boundingBox())!;
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [{ x: x - 60, y, id: 1 }] });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x + 80, y, id: 2 }] });
    await expect.poll(async () => (await image.boundingBox())!.x - beforeLift.x).toBeGreaterThan(15);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await expect.poll(async () => (await image.boundingBox())!.width / initial.width).toBeGreaterThan(1.5);
    const zoomed = (await image.boundingBox())!;
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y, id: 1 }] });
    for (const offset of [20, 40, 60]) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x + offset, y: y + offset / 2, id: 1 }] });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await expect.poll(async () => (await image.boundingBox())!.x - zoomed.x).toBeGreaterThan(40);
    expect(await page.evaluate(() => window.visualViewport!.scale)).toBe(1);
    await expect(viewer).toBeVisible();
    const reset = viewer.getByRole('button', { name: 'Fit image', exact: true });
    await expect(reset).toHaveClass(/lg-button/);
    await reset.tap();
    await expect.poll(async () => Math.abs((await image.boundingBox())!.width - initial.width)).toBeLessThan(1);
    if (width === 1280) {
      await page.mouse.move(x, y);
      await page.mouse.wheel(0, -180);
      await expect.poll(async () => (await image.boundingBox())!.width / initial.width).toBeGreaterThan(1.2);
      await reset.click();
      await image.dblclick();
      await expect.poll(async () => (await image.boundingBox())!.width / initial.width).toBeGreaterThan(2);
      await reset.click();
    }
    await page.waitForTimeout(500);
    await page.screenshot({ path: `tmp/image-viewer-${width}.png` });
    await viewer.getByRole('button', { name: 'Close image preview', exact: true }).tap();
    await expect(viewer).toHaveCount(0);
    await page.getByRole('button', { name: 'Expand gesture.svg', exact: true }).tap();
    await expect(viewer).toBeVisible();
    if (width === 390) await expect(page.locator('[data-notification-id="notice"]')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(viewer).toHaveCount(0);
    if (width === 390) await expect(page.locator('[data-notification-id="notice"]')).toBeVisible();
  } finally { await cdp.detach(); }
});
