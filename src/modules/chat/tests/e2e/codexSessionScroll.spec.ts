import { expect, test } from '@playwright/test';
import type { APIRequestContext, BrowserContext } from '@playwright/test';

async function signIn(request: APIRequestContext, context: BrowserContext) {
  const credentials = { username: 'codex-e2e', password: 'local-browser-fixture-password' };
  let account = await (await request.post('http://127.0.0.1:3088/api/auth/login', { data: credentials })).json();
  if (!account.success) account = await (await request.post('http://127.0.0.1:3088/api/auth/register', { data: credentials })).json();
  expect(account.success).toBe(true);
  await request.post('http://127.0.0.1:3088/api/user/complete-onboarding', { headers: { Authorization: `Bearer ${account.token}` } });
  await context.addInitScript((token) => localStorage.setItem('auth-token', token), account.token);
}

for (const delayedLayout of [false, true]) test(`session switching follows the latest row with equal page sizes${delayedLayout ? ' and delayed content layout' : ''}`, async ({ page, context, request }) => {
  await signIn(request, context);
  for (const session of ['e2e-main', 'e2e-reverted']) await page.route(`**/api/providers/sessions/${session}/messages*`, (route) => route.fulfill({ json: { success: true, data: {
    messages: Array.from({ length: 20 }, (_, index) => ({ id: `${session}-${index}`, sessionId: session, provider: 'codex', kind: 'text', role: 'assistant',
      content: `${session} row ${index}\n\n${'A transcript paragraph with enough content to occupy real layout space.\n\n'.repeat(session === 'e2e-main' ? 2 : 6)}`,
      timestamp: new Date(Date.UTC(2026, 11, 11, 0, 0, index)).toISOString() })), total: 20, hasMore: false, historyVersion: 0,
  } } }));
  const pane = page.locator('.chat-messages-pane');
  const metrics = () => pane.evaluate((element) => ({ top: element.scrollTop, height: element.scrollHeight, viewport: element.clientHeight, bottom: element.scrollHeight - element.clientHeight - element.scrollTop }));
  await page.goto('/session/e2e-main');
  await expect(page.getByText('e2e-main row 19', { exact: true })).toBeVisible();
  await expect.poll(async () => (await metrics()).bottom).toBeLessThan(2);
  await pane.hover();
  await page.mouse.wheel(0, -800);
  await expect.poll(async () => (await metrics()).bottom).toBeGreaterThan(300);
  await page.locator('a[href="/session/e2e-reverted"]').click();
  await expect(page.getByText('e2e-reverted row 19', { exact: true })).toBeVisible();
  await page.waitForTimeout(600);
  if (delayedLayout) {
    // A late renderer can expand an already loaded row without adding a message.
    await pane.locator('[data-message-ids]').last().evaluate((element) => {
      const content = document.createElement('div'); content.style.height = '320px'; element.appendChild(content);
    });
    await page.waitForTimeout(200);
  }
  await expect.poll(async () => (await metrics()).bottom).toBeLessThan(2);
  await pane.hover();
  await page.mouse.wheel(0, -100);
  await expect.poll(async () => (await metrics()).bottom).toBeGreaterThan(50);
});

test('a previous conversation page cannot defer its scroll restoration until the next wheel event', async ({ page, context, request }) => {
  await signIn(request, context);
  let releaseOlder!: () => void;
  const olderReady = new Promise<void>((resolve) => { releaseOlder = resolve; });
  let olderStarted = false;
  const rows = (session: string, start: number, count: number) => Array.from({ length: count }, (_, index) => ({
    id: `${session}-${start + index}`, sessionId: session, provider: 'codex', kind: 'text', role: 'assistant',
    content: `${session} row ${start + index}\n\n${'A paragraph of transcript content.\n\n'.repeat(session === 'e2e-main' ? 2 : 8)}`,
    timestamp: new Date(Date.UTC(2026, 11, 11, 0, 0, start + index)).toISOString(),
  }));
  await page.route('**/api/providers/sessions/e2e-main/messages*', async (route) => {
    const older = Number(new URL(route.request().url()).searchParams.get('offset') ?? 0) > 0;
    if (older) { olderStarted = true; await olderReady; }
    await route.fulfill({ json: { success: true, data: { messages: rows('e2e-main', older ? 0 : 20, 20), total: 40, hasMore: !older } } });
  });
  await page.route('**/api/providers/sessions/e2e-reverted/messages*', (route) => route.fulfill({ json: { success: true, data: {
    messages: rows('e2e-reverted', 0, 20), total: 20, hasMore: false,
  } } }));
  const pane = page.locator('.chat-messages-pane');
  const metrics = () => pane.evaluate((element) => ({ top: element.scrollTop, height: element.scrollHeight, viewport: element.clientHeight, bottom: element.scrollHeight - element.clientHeight - element.scrollTop }));
  await page.goto('/session/e2e-main');
  await expect(page.getByText('e2e-main row 39', { exact: true })).toBeVisible();
  await pane.evaluate((element) => { element.scrollTop = 0; });
  await expect.poll(() => olderStarted).toBe(true);
  await page.locator('a[href="/session/e2e-reverted"]').click();
  await expect(page.getByText('e2e-reverted row 19', { exact: true })).toBeVisible();
  releaseOlder();
  await page.waitForTimeout(600);
  await expect.poll(async () => (await metrics()).bottom).toBeLessThan(2);
  await pane.hover();
  await page.mouse.wheel(0, -60);
  await page.waitForTimeout(200);
  expect((await metrics()).bottom).toBeLessThan(100);
  expect((await metrics()).bottom).toBeGreaterThan(20);
});
