import fs from 'node:fs';
import path from 'node:path';

import { expect, test } from '@playwright/test';

const prefix = process.env.CLOUDCLI_TEST_PREFIX ?? '';
for (const width of [820, 1440]) test(`a writer conflict preserves its input and explicitly restores the draft at ${width}px`, async ({ page, request, context }) => {
  test.setTimeout(180_000);
  const credentials = { username: 'codex-e2e', password: 'local-browser-fixture-password' };
  let account = await (await request.post(`${prefix}/api/auth/login`, { data: credentials })).json();
  if (!account.success) account = await (await request.post(`${prefix}/api/auth/register`, { data: credentials })).json();
  expect(account.success).toBe(true);
  await request.post(`${prefix}/api/user/complete-onboarding`, { headers: { Authorization: `Bearer ${account.token}` } });
  await context.addInitScript(token => localStorage.setItem('auth-token', token), account.token);
  await page.setViewportSize({ width, height: 1100 });
  await page.route('https://fonts.googleapis.com/**', route => route.fulfill({ contentType: 'text/css', body: '' }));
  await page.goto(`${prefix}/session/e2e-main`, { waitUntil: 'domcontentloaded' });
  const input = page.locator('[data-slot="composer-text-input"]');
  // CodeMirror renders each document line as a block; textContent alone drops line breaks.
  const readEditorText = () => input.evaluate(element => Array.from(element.querySelectorAll('.cm-line'), line => line.textContent ?? '').join('\n'));
  // Shared filesystem initialization can outlast the default assertion timeout.
  await expect(input).toBeVisible({ timeout: 90_000 });
  await expect(page.getByRole('button', { name: 'Send', exact: true })).toBeVisible();
  const fixture = JSON.parse(fs.readFileSync(path.resolve('tmp/codex-e2e/current.json'), 'utf8'));
  const error = `thread ${fixture.threadId} already has an active writer`;
  fs.writeFileSync(path.join(fixture.root, 'rpc-faults.json'), JSON.stringify({
    'thread/resume': { code: -32603, message: error, delayMs: 1200 },
  }));
  const prompt = 'def failed_prompt():\n    for value in range(3):\n        print(value)';
  await input.fill(prompt);
  await input.press('Enter');
  const pending = page.locator('.composer-pending-card').filter({ hasText: prompt });
  await expect(pending).toBeVisible();
  await expect(pending).toContainText('Submitting');
  await expect(page.locator('[data-message-timestamp]').filter({ hasText: 'failed_prompt' })).toHaveCount(0);
  await input.fill('new draft');
  const wrench = page.getByRole('button', { name: 'Failed message options' });
  await wrench.click();
  await expect(page.getByRole('button', { name: 'Session in use' })).toBeVisible();
  await expect.poll(readEditorText).toBe('new draft');
  await page.reload();
  await expect(wrench).toHaveAttribute('aria-expanded', 'false');
  await wrench.click();
  await expect(page.getByRole('button', { name: 'Session in use' })).toBeVisible();
  await expect.poll(readEditorText).toBe('new draft');
  await page.getByRole('button', { name: 'Withdraw to composer' }).click();
  const restored = `new draft\n\n${prompt}`;
  await expect.poll(readEditorText).toBe(restored);
  await expect(pending).toHaveCount(0);
  await expect(page.locator('[data-message-timestamp]').filter({ hasText: 'failed_prompt' })).toHaveCount(0);
  await expect(page.locator('[data-message-timestamp]').filter({ hasText: error })).toHaveCount(0);
  const localDraft = await page.evaluate(() => JSON.parse(localStorage.getItem('chat-drafts') ?? '{}')['e2e-main']);
  const serverDrafts = await (await request.get(`${prefix}/api/user/drafts`, { headers: { Authorization: `Bearer ${account.token}` } })).json();
  console.log(JSON.stringify({ event: 'rejected-input-before-reload', localDraft, serverDrafts }));
  await page.reload();
  await expect.poll(readEditorText).toBe(restored);
  await expect(page.locator('[data-message-timestamp]').filter({ hasText: 'failed_prompt' })).toHaveCount(0);
  const { root } = JSON.parse(fs.readFileSync(path.resolve('tmp/codex-e2e/current.json'), 'utf8'));
  const rpc = fs.readFileSync(path.join(root, 'rpc.jsonl'), 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line));
  expect(rpc.filter(frame => frame.method === 'turn/start' && JSON.stringify(frame.params).includes('failed_prompt'))).toEqual([]);
  console.log(JSON.stringify({ event: 'rejected-native-input', width, pendingVisibleBeforeRejection: true, restored,
    rejectedPromptRows: 0, transcriptErrorRows: 0, nativeTurnStartRequests: 0 }));
});
