import fs from 'node:fs';
import path from 'node:path';

import { expect, test } from '@playwright/test';

function rpcCalls(): Array<Record<string, any>> {
  const { root } = JSON.parse(fs.readFileSync(path.resolve('tmp/codex-e2e/current.json'), 'utf8'));
  return fs.readFileSync(path.join(root, 'rpc.jsonl'), 'utf8').trim().split('\n').map((line) => JSON.parse(line));
}

test('closing a question persists across tabs and reloads without sending a reply or interrupting work', async ({ page, context, request }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const credentials = { username: 'codex-e2e', password: 'local-browser-fixture-password' };
  let account = await (await request.post('http://127.0.0.1:3088/api/auth/login', { data: credentials })).json();
  if (!account.success) account = await (await request.post('http://127.0.0.1:3088/api/auth/register', { data: credentials })).json();
  expect(account.success).toBe(true);
  const onboarded = await request.post('http://127.0.0.1:3088/api/user/complete-onboarding', { headers: { Authorization: `Bearer ${account.token}` } });
  expect((await onboarded.json()).success).toBe(true);
  await context.addInitScript((token) => localStorage.setItem('auth-token', token), account.token);
  await context.route('https://fonts.googleapis.com/**', route => route.fulfill({ contentType: 'text/css', body: '' }));
  const browserErrors: string[] = [];
  page.on('pageerror', (error) => browserErrors.push(error.message));
  await page.goto('/session/e2e-main');
  const composer = page.locator('[data-slot="composer-text-input"]');
  await expect(composer).toBeVisible({ timeout: 30_000 });
  await composer.fill('Original long task');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect.poll(() => rpcCalls().filter((call) => call.method === 'turn/start').length).toBe(1);
  const { root: firstRoot } = JSON.parse(fs.readFileSync(path.resolve('tmp/codex-e2e/current.json'), 'utf8'));
  const originalTurnId = JSON.parse(fs.readFileSync(path.join(firstRoot, 'thread.json'), 'utf8')).turns.at(-1).id;
  const group = `[data-question-id="question-${originalTurnId}"]`;
  const single = `[data-question-id="text-question-${originalTurnId}"]`;
  await expect(page.locator(single)).toBeVisible();
  const second = await context.newPage();
  await second.goto('/session/e2e-main');
  second.setDefaultTimeout(7_000);
  await second.setViewportSize({ width: 1280, height: 900 });
  await expect(second.locator(group)).toBeVisible();
  await second.locator(single).getByRole('button', { name: 'Collapse' }).click();
  await second.getByRole('button', { name: /Hide unanswered questions/ }).click();
  await second.locator('[data-session-id="e2e-reverted"] .sidebar-session-row').click();
  await expect(second).toHaveURL(/session\/e2e-reverted/);
  await second.locator('[data-session-id="e2e-main"] .sidebar-session-row').click();
  await expect(second.getByRole('button', { name: /Show unanswered questions/ })).toBeVisible();
  await expect(second.locator(single)).toBeHidden();
  await second.getByRole('button', { name: /Show unanswered questions/ }).click();
  await expect(second.locator(single).getByRole('button', { name: 'Expand' })).toBeVisible();
  await expect(page.locator(single).getByRole('button', { name: 'Collapse' })).toBeVisible();
  await composer.fill('Keep this draft');
  const first = page.locator(group);
  if (await first.getByRole('button', { name: 'Collapse' }).isVisible()) {
    await first.getByRole('button', { name: 'Collapse' }).click();
  }
  await expect(first.getByRole('button', { name: 'Expand' })).toBeVisible();
  const close = first.getByRole('button', { name: 'Dismiss question group' });
  await expect(close).toBeVisible();
  await page.screenshot({ path: 'tmp/question-dismiss.png', animations: 'disabled' });
  await close.click();
  await expect(first).toHaveCount(0);
  await expect(second.locator(group)).toHaveCount(0);
  await expect(composer).toHaveText('Keep this draft');
  await page.reload();
  await expect(page.locator(single)).toBeVisible();
  await expect(first).toHaveCount(0);
  await page.locator(single).getByRole('button', { name: 'Dismiss question', exact: true }).click();
  await expect(second.locator(single)).toHaveCount(0);
  await expect(page.locator('[data-question-id]')).toHaveCount(0);
  await expect.poll(async () => {
    const status = await request.get('/api/providers/sessions/running', { headers: { Authorization: `Bearer ${account.token}` } });
    return (await status.json()).data.pendingQuestionSessionIds;
  }).not.toContain('e2e-main');
  expect(rpcCalls().filter(call => ['turn/start', 'turn/steer', 'turn/interrupt'].includes(call.method)).map(call => call.method)).toEqual(['turn/start']);
  expect(browserErrors).toEqual([]);
});
