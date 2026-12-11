import { expect, test } from '@playwright/test';
import type { APIRequestContext, BrowserContext } from '@playwright/test';

test.use({ hasTouch: true });

async function signIn(request: APIRequestContext, context: BrowserContext) {
  const credentials = { username: 'codex-e2e', password: 'local-browser-fixture-password' };
  let account = await (await request.post('http://127.0.0.1:3088/api/auth/login', { data: credentials })).json();
  if (!account.success) account = await (await request.post('http://127.0.0.1:3088/api/auth/register', { data: credentials })).json();
  expect(account.success).toBe(true);
  await request.post('http://127.0.0.1:3088/api/user/complete-onboarding', { headers: { Authorization: `Bearer ${account.token}` } });
  await context.addInitScript((token) => localStorage.setItem('auth-token', token), account.token);
}

for (const { width, expireAffordance } of [
  { width: 390, expireAffordance: false }, { width: 1280, expireAffordance: false }, { width: 390, expireAffordance: true },
]) test(`the loading row can disappear without moving the content being read at ${width}px${expireAffordance ? ' after the load-all affordance expires' : ''}`, async ({ page, context, request }) => {
  await signIn(request, context);
  await page.setViewportSize({ width, height: 900 });
  let releaseOlder!: () => void;
  const olderReady = new Promise<void>((resolve) => { releaseOlder = resolve; });
  let olderStarted = false;
  await page.route('**/api/providers/sessions/e2e-main/messages*', async (route) => {
    const older = Number(new URL(route.request().url()).searchParams.get('offset') ?? 0) > 0;
    if (older) { olderStarted = true; await olderReady; }
    await route.fulfill({ json: { success: true, data: {
      messages: Array.from({ length: 20 }, (_, index) => ({ id: `loading-anchor-${older ? index : 20 + index}`,
        sessionId: 'e2e-main', provider: 'codex', kind: 'text', role: 'assistant',
        content: `Loading anchor row ${older ? index : 20 + index}\n\n${'A paragraph of conversation content.\n\n'.repeat(4)}`,
        timestamp: new Date(Date.UTC(2026, 11, 11, 0, 0, older ? index : 20 + index)).toISOString() })),
      total: 40, hasMore: !older,
    } } });
  });
  await page.goto('/session/e2e-main');
  const pane = page.locator('.chat-messages-pane');
  await expect(page.getByText('Loading anchor row 39', { exact: true })).toBeVisible();
  await page.waitForTimeout(300);
  await pane.evaluate(element => { element.scrollTop = 0; });
  await expect.poll(() => olderStarted).toBe(true);
  const loading = page.getByText('Loading older messages...', { exact: true });
  await expect(loading).toBeVisible();
  if (expireAffordance) {
    const affordance = pane.getByRole('button', { name: /^Load all/ });
    await expect(affordance).toBeVisible();
    await expect(affordance).toHaveCount(0);
  }
  // No further scroll input: the viewport remains at B while C is displaced by its temporary loading space.
  const originalRow = pane.locator('[data-message-timestamp="2026-12-11T00:00:20.000Z"]').first();
  const before = await originalRow.evaluate(element => {
    const container = element.closest('.chat-messages-pane')!;
    return { offset: element.getBoundingClientRect().top - container.getBoundingClientRect().top, scrollTop: container.scrollTop };
  });
  const loadingHeight = await loading.evaluate(element => element.parentElement!.parentElement!.getBoundingClientRect().height);
  releaseOlder();
  await expect(pane.locator('[data-message-ids]')).toHaveCount(40);
  await expect(loading).toHaveCount(0);
  await page.waitForTimeout(300);
  const after = await originalRow.evaluate(element => {
    const container = element.closest('.chat-messages-pane')!;
    return { offset: element.getBoundingClientRect().top - container.getBoundingClientRect().top, scrollTop: container.scrollTop };
  });
  console.log(JSON.stringify({ width, expireAffordance, loadingHeight, before, after, contentShift: after.offset - before.offset }));
  expect(before.scrollTop).toBe(0);
  expect(loadingHeight).toBeGreaterThan(0);
  expect(Math.abs(after.offset - before.offset)).toBeLessThan(3);
});
