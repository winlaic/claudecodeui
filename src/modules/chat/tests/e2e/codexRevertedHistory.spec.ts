import { expect, test } from '@playwright/test';

test('same-thread reverted history loads retained and replacement messages through the real web entry', async ({ page, context, request }) => {
  const credentials = { username: 'codex-e2e', password: 'local-browser-fixture-password' };
  let account = await (await request.post('http://127.0.0.1:3088/api/auth/login', { data: credentials })).json();
  if (!account.success) account = await (await request.post('http://127.0.0.1:3088/api/auth/register', { data: credentials })).json();
  expect(account.success).toBe(true);
  const headers = { Authorization: `Bearer ${account.token}` };
  await request.post('http://127.0.0.1:3088/api/user/complete-onboarding', { headers });
  await context.addInitScript((token) => localStorage.setItem('auth-token', token), account.token);
  const history = await request.get('http://127.0.0.1:3088/api/providers/sessions/e2e-reverted/messages', { headers });
  expect(history.status()).toBe(200);
  expect((await history.json()).data.messages.map((message: { content?: string; summary?: string }) => message.summary ?? message.content)).toEqual([
    'Retained prompt before revert', 'Retained answer before revert', 'Context compacted',
    'Replacement prompt after revert', 'Replacement answer after revert', 'Context compacted',
  ]);
  await page.goto('/session/e2e-reverted');
  for (const text of ['Retained prompt before revert', 'Retained answer before revert', 'Replacement prompt after revert', 'Replacement answer after revert']) {
    await expect(page.getByText(text, { exact: true })).toBeVisible({ timeout: 30_000 });
  }
  await expect(page.getByText('Context compacted', { exact: true })).toHaveCount(2);
  await page.reload();
  await expect(page.getByText('Replacement answer after revert', { exact: true })).toBeVisible();
  await expect(page.getByText('Context compacted', { exact: true })).toHaveCount(2);
});
