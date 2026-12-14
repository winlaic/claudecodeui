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

test('history read failures offer retry in the same conversation instead of a blank empty-state', async ({ page, context, request }) => {
  await signIn(request, context);
  let reads = 0;
  await page.route('**/api/providers/sessions/e2e-reverted/messages*', async (route) => {
    if (++reads === 1) await route.fulfill({ status: 503, json: { success: false, error: { message: 'Temporary history read failure' } } });
    else await route.continue();
  });
  await page.goto('/session/e2e-reverted');
  const error = page.getByRole('alert').filter({ hasText: 'Could not load this conversation' });
  await expect(error).toBeVisible();
  await expect(error).toContainText('Temporary history read failure');
  await expect(page.getByText('Continue your conversation', { exact: true })).toHaveCount(0);
  expect(reads).toBe(1);
  await error.getByRole('button', { name: 'Retry loading', exact: true }).click();
  await expect(page.getByText('Replacement answer after revert', { exact: true })).toBeVisible();
  await expect(error).toHaveCount(0);
  await expect(page).toHaveURL(/\/session\/e2e-reverted/);
});

test('a late response from the previous conversation cannot clear the next conversation loading state', async ({ page, context, request }) => {
  await signIn(request, context);
  let releaseFirst!: () => void; let releaseSecond!: () => void;
  const first = new Promise<void>((resolve) => { releaseFirst = resolve; });
  const second = new Promise<void>((resolve) => { releaseSecond = resolve; });
  let secondStarted = false;
  await page.route('**/api/providers/sessions/e2e-main/messages*', async (route) => {
    await first;
    await route.fulfill({ json: { success: true, data: { messages: [], total: 0, hasMore: false } } });
  });
  await page.route('**/api/providers/sessions/e2e-reverted/messages*', async (route) => { secondStarted = true; await second; await route.continue(); });
  await page.goto('/session/e2e-main');
  await expect(page.locator('[data-slot="composer-text-input"]')).toBeVisible();
  await page.locator('a[href="/session/e2e-reverted"]').click();
  await expect.poll(() => secondStarted).toBe(true);
  releaseFirst();
  await expect(page.getByText('Loading session messages...', { exact: true })).toBeVisible();
  await expect(page.getByText('Continue your conversation', { exact: true })).toHaveCount(0);
  releaseSecond();
  await expect(page.getByText('Replacement answer after revert', { exact: true })).toBeVisible();
});
