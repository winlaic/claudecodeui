import { expect, test } from '@playwright/test';

for (const { touch, gesture } of [{ touch: false, gesture: 'tap' }, { touch: true, gesture: 'tap' },
  { touch: false, gesture: 'drag' }, { touch: true, gesture: 'cancel' }, { touch: false, gesture: 'keyboard' }]) test(`selecting reasoning consumes the whole ${touch ? 'touch' : 'mouse'} ${gesture} without dismissing its menu`, async ({ browser, request }) => {
  const credentials = { username: 'codex-e2e', password: 'local-browser-fixture-password' };
  let account = await (await request.post('http://127.0.0.1:3088/api/auth/login', { data: credentials })).json();
  if (!account.success) account = await (await request.post('http://127.0.0.1:3088/api/auth/register', { data: credentials })).json();
  expect(account.success).toBe(true);
  await request.post('http://127.0.0.1:3088/api/user/complete-onboarding', { headers: { Authorization: `Bearer ${account.token}` } });
  const context = await browser.newContext({ hasTouch: touch, isMobile: touch, viewport: { width: touch ? 390 : 1440, height: 900 }, baseURL: 'http://127.0.0.1:5188' });
  await context.addInitScript(token => localStorage.setItem('auth-token', token), account.token);
  const page = await context.newPage();
  await page.route('https://fonts.googleapis.com/**', route => route.fulfill({ contentType: 'text/css', body: '' }));
  await page.goto('/session/e2e-main');
  await page.locator('[data-slot="composer-text-input"]').fill('Draft remains\nintact');
  await page.getByRole('button', { name: 'Select model, approval policy and reasoning effort', exact: true }).click();
  page.setDefaultTimeout(6000);
  const menu = page.getByRole('menu');
  await expect(menu).not.toHaveAttribute('data-morphing');
  const slider = menu.getByRole('slider', { name: 'Reasoning effort' });
  await expect(slider).toBeVisible();
  await expect(menu).not.toHaveAttribute('data-morphing');
  await slider.scrollIntoViewIfNeeded();
  await page.evaluate(bounds => {
    // Put a real clickable image directly beneath the option, without changing the menu or its event handlers.
    const layout = document.querySelector('.composer-input-layout')!;
    const parent = layout.getBoundingClientRect();
    const image = document.createElement('button');
    image.type = 'button';
    image.id = 'image-under-menu'; image.dataset.presses = '0';
    image.setAttribute('aria-label', 'Open image behind menu');
    const preview = document.createElement('img');
    preview.alt = 'Image behind menu';
    preview.src = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="240" height="40"><rect width="240" height="40" fill="skyblue"/></svg>')}`;
    Object.assign(preview.style, { width: '100%', height: '100%' });
    image.append(preview);
    Object.assign(image.style, { position: 'absolute', zIndex: '2', pointerEvents: 'auto', left: `${bounds.x - parent.x}px`, top: `${bounds.y - parent.y}px`, width: `${bounds.width}px`, height: `${bounds.height}px` });
    image.addEventListener('click', () => { image.dataset.presses = String(Number(image.dataset.presses) + 1); });
    layout.append(image);
  }, (await slider.boundingBox())!);
  if (gesture === 'keyboard') { await slider.focus(); await page.keyboard.press('End'); }
  else if (gesture === 'drag' || gesture === 'cancel') {
    const to = (await slider.boundingBox())!;
    // Stay inside the visible row; CDP does not auto-scroll clipped options like locator.tap does.
    const start = { x: to.x + 16, y: to.y + to.height / 2 };
    const end = { x: to.x + to.width / 2, y: to.y + to.height / 2 };
    if (touch) {
      const client = await context.newCDPSession(page);
      await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [start] });
      await client.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] });
      // A cancelled touch must leave selection available for the next deliberate tap.
      await expect(menu).toBeVisible();
      await slider.tap();
    } else { await page.mouse.move(start.x, start.y); await page.mouse.down(); await page.mouse.move(end.x, end.y, { steps: 4 }); await page.mouse.up(); }
  } else if (touch) await slider.tap(); else await slider.click();
  await expect(menu).toBeVisible();
  // Notification overlays can consume Escape independently of the composer.
  await page.getByRole('button', { name: /^Select model/ }).press('Enter');
  await expect(menu).toHaveCount(0);
  const image = page.locator('#image-under-menu');
  await expect(image).toHaveAttribute('data-presses', '0');
  if (touch) await image.tap(); else await image.click();
  await expect(image).toHaveAttribute('data-presses', '1');
  await context.close();
});
