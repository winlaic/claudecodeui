import { expect, test } from '@playwright/test';

const prefix = process.env.CLOUDCLI_TEST_PREFIX ?? '';
test.setTimeout(180_000);
test.beforeEach(async ({ page, request, context }) => {
  const credentials = { username: 'codex-e2e', password: 'local-browser-fixture-password' };
  let account = await (await request.post(`${prefix}/api/auth/login`, { data: credentials })).json();
  if (!account.success) account = await (await request.post(`${prefix}/api/auth/register`, { data: credentials })).json();
  expect(account.success).toBe(true);
  await request.post(`${prefix}/api/user/complete-onboarding`, { headers: { Authorization: `Bearer ${account.token}` } });
  await context.addInitScript(token => localStorage.setItem('auth-token', token), account.token);
  await page.route('https://fonts.googleapis.com/**', route => route.fulfill({ contentType: 'text/css', body: '' }));
});

for (const short of [true, false]) test(`reaching the latest messages restores following (${short ? 'short history' : 'viewport growth'})`, async ({ page }) => {
  await page.setViewportSize({ width: 820, height: 900 });
  await page.route('**/api/providers/sessions/e2e-main/messages*', route => route.fulfill({ json: { success: true, data: {
    messages: Array.from({ length: short ? 1 : 20 }, (_, index) => ({
      id: `bottom-follow-${index}`, sessionId: 'e2e-main', provider: 'codex', kind: 'text', role: 'assistant',
      content: `Bottom following row ${index}${short ? '' : '\n\nA paragraph of history.\n\n'.repeat(3)}`,
      timestamp: new Date(Date.UTC(2026, 11, 16, 0, 0, index)).toISOString(),
    })), hasMore: false, totalKnown: false, historyVersion: 0,
  } } }));
  await page.goto(`${prefix}/session/e2e-main`, { waitUntil: 'domcontentloaded' });
  const pane = page.locator('.chat-messages-pane');
  const jump = page.getByRole('button', { name: 'Scroll to bottom', exact: true });
  await expect(page.getByText(`Bottom following row ${short ? 0 : 19}`, { exact: true })).toBeVisible({ timeout: 90_000 });
  const metrics = () => pane.evaluate(element => ({ top: element.scrollTop, height: element.scrollHeight,
    viewport: element.clientHeight, gap: element.scrollHeight - element.clientHeight - element.scrollTop }));
  await expect.poll(async () => (await metrics()).gap).toBeLessThan(2);
  await pane.hover();
  if (short) {
    await page.mouse.wheel(0, -200);
    await page.mouse.wheel(0, 200);
  } else {
    await page.mouse.wheel(0, -100);
    await expect(jump).toBeVisible();
    await expect(jump).toHaveCSS('border-radius', '9999px');
    await expect(jump.locator('[data-composer-scroll-glass]')).toHaveCount(1);
    await expect(jump.locator('[data-composer-scroll-glass] feDisplacementMap')).toHaveCount(3);
    await page.setViewportSize({ width: 820, height: 1300 });
    await expect.poll(async () => (await metrics()).gap).toBeLessThan(2);
  }
  console.log(JSON.stringify({ event: 'latest-following-button', short, geometry: await metrics(), buttonCount: await jump.count() }));
  await expect(jump).toHaveCount(0);
  const growTail = (height: number) => pane.locator('[data-message-ids]').last().evaluate((row, pixels) => {
    const streamed = document.createElement('div'); streamed.style.height = `${pixels}px`; row.appendChild(streamed);
  }, height);
  await growTail(1200);
  await expect.poll(async () => (await metrics()).gap).toBeLessThan(2);
  await expect(jump).toHaveCount(0);
  await pane.hover();
  await page.mouse.wheel(0, -200);
  await expect(jump).toBeVisible();
  const readingTop = (await metrics()).top;
  await growTail(220);
  await expect.poll(async () => Math.abs((await metrics()).top - readingTop)).toBeLessThan(2);
  await expect(jump).toBeVisible();
  await page.mouse.wheel(0, 10_000);
  await expect.poll(async () => (await metrics()).gap).toBeLessThan(2);
  await expect(jump).toHaveCount(0);
  await growTail(160);
  await expect.poll(async () => (await metrics()).gap).toBeLessThan(2);
  await expect(jump).toHaveCount(0);
});
