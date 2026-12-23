import { expect, test } from '@playwright/test';

test.use({ isMobile: true, hasTouch: true, viewport: { width: 390, height: 900 } });

for (const theme of ['light', 'dark']) test(`pin touch stays in place and saves once in ${theme}`, async ({ page, context, request }) => {
  const credentials = { username: 'codex-e2e', password: 'local-browser-fixture-password' };
  let account = await (await request.post('http://127.0.0.1:3088/api/auth/login', { data: credentials })).json();
  if (!account.success) account = await (await request.post('http://127.0.0.1:3088/api/auth/register', { data: credentials })).json();
  await request.post('http://127.0.0.1:3088/api/user/complete-onboarding', { headers: { Authorization: `Bearer ${account.token}` } });
  await context.addInitScript(token => localStorage.setItem('auth-token', token), account.token);
  await page.route('https://fonts.googleapis.com/**', route => route.fulfill({ contentType: 'text/css', body: '' }));
  await page.route('**/api/user/preferences', route => route.fulfill({ json: { preferences: { theme } } }));
  const mutations: boolean[] = [];
  let isPinned = false;
  const pinResponse = () => ({ data: { sessions: isPinned ? [{ sessionId: 'e2e-main', provider: 'codex', sessionTitle: 'Browser fixture' }] : [] } });
  await page.route('**/api/providers/sessions/pinned', route => route.fulfill({ json: pinResponse() }));
  await page.route('**/api/providers/sessions/e2e-main/pin', async route => {
    const pinned = route.request().postDataJSON().isPinned;
    isPinned = pinned;
    mutations.push(pinned);
    await route.fulfill({ json: pinResponse() });
  });
  await page.goto('/session/e2e-main');
  await page.getByRole('button', { name: 'Open menu', exact: true }).tap();
  const sidebar = page.locator('.sidebar-material');
  await expect.poll(() => sidebar.evaluate(node => node.getBoundingClientRect().left)).toBe(0);
  const pin = sidebar.getByRole('button', { name: 'Pin session: Browser fixture', exact: true });
  await expect(pin).toBeEnabled();
  const before = (await pin.boundingBox())!;
  const touch = await context.newCDPSession(page);
  await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: before.x + before.width / 2, y: before.y + before.height / 2 }] });
  await page.screenshot({ path: `tmp/session-pin-pressed-${theme}.png` });
  const pressed = (await pin.boundingBox())!;
  await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  expect(Math.abs(pressed.y - before.y)).toBeLessThan(1);
  await page.screenshot({ path: `tmp/session-pin-released-${theme}.png` });
  const unpin = sidebar.getByRole('button', { name: 'Unpin session: Browser fixture', exact: true });
  const released = (await unpin.boundingBox())!;
  expect(Math.abs(released.y - before.y)).toBeLessThan(1);
  await expect.poll(() => mutations).toEqual([true]);
  await expect(unpin).toHaveAttribute('aria-pressed', 'true');
  await unpin.tap();
  await expect.poll(() => mutations).toEqual([true, false]);
  await expect(pin).toHaveAttribute('aria-pressed', 'false');
});
