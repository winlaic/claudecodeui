import fs from 'node:fs';
import path from 'node:path';

import { expect, test } from '@playwright/test';

const prefix = process.env.CLOUDCLI_TEST_PREFIX ?? '';
for (const width of [390, 1440]) test(`writer confirmation preserves a newer draft and retries once at ${width}px`, async ({ page, request, context }) => {
  test.setTimeout(180_000);
  const credentials = { username: 'codex-e2e', password: 'local-browser-fixture-password' };
  let account = await (await request.post(`${prefix}/api/auth/login`, { data: credentials })).json();
  if (!account.success) account = await (await request.post(`${prefix}/api/auth/register`, { data: credentials })).json();
  expect(account.success).toBe(true);
  await request.post(`${prefix}/api/user/complete-onboarding`, { headers: { Authorization: `Bearer ${account.token}` } });
  await context.addInitScript(token => localStorage.setItem('auth-token', token), account.token);
  await page.setViewportSize({ width, height: 1000 });
  await page.route('https://fonts.googleapis.com/**', route => route.fulfill({ contentType: 'text/css', body: '' }));
  const fixture = JSON.parse(fs.readFileSync(path.resolve('tmp/codex-e2e/current.json'), 'utf8'));
  const error = `thread ${fixture.threadId} already has an active writer`;
  fs.writeFileSync(path.join(fixture.root, 'rpc-faults.json'), JSON.stringify({ 'thread/resume': { code: -32603, message: error, delayMs: 500 } }));
  await page.route('**/api/providers/sessions/e2e-main/writer-recovery', route => route.fulfill({ json: { success: true, data: {
    token: 'preview-token', threadId: fixture.threadId, expiresAt: Date.now() + 60_000,
    writer: { pid: 4242, executable: '/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex',
      startedAt: 'Sat Dec 19 20:20:28 2026', cwd: '/Users/demo/Code/project', threadIds: [fixture.threadId, '01a289f0-d7cb-7683-aa10-6486346fafd1'] },
  } } }));
  let confirmations = 0;
  // OS termination is simulated here; the service tests verify its identity checks and signal separately.
  await page.route('**/api/providers/sessions/e2e-main/writer-recovery/terminate', async route => {
    expect(route.request().postDataJSON()).toEqual({ token: 'preview-token' });
    confirmations++;
    fs.writeFileSync(path.join(fixture.root, 'rpc-faults.json'), '{}');
    await route.fulfill({ json: { success: true, data: { released: true } } });
  });
  await page.goto(`${prefix}/session/e2e-main`, { waitUntil: 'domcontentloaded' });
  const editor = page.locator('[data-slot="composer-text-input"]');
  await expect(editor).toBeVisible({ timeout: 90_000 });
  const prompt = `writer_recovery_prompt_${width}`;
  await editor.fill(prompt);
  await editor.press('Enter');
  const inspect = page.getByRole('button', { name: 'Session in use' });
  await page.getByRole('button', { name: 'Failed message options' }).click();
  await expect(inspect).toBeVisible();
  const pending = await page.evaluate(() => JSON.parse(localStorage.getItem('cloudcli:pending-inputs') ?? '[]')[0]);
  await editor.fill('keep this newer draft');
  await inspect.click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('4242');
  await expect(dialog).toContainText('2 conversations');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toHaveCount(0);
  expect(confirmations).toBe(0);
  await expect.poll(() => editor.innerText()).toContain('keep this newer draft');
  await inspect.press('Enter');
  await expect(dialog).toContainText('4242');
  const box = await dialog.boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(width);
  expect(await dialog.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
  await page.screenshot({ path: `tmp/writer-recovery-${width}.png` });
  expect(confirmations).toBe(0);
  await dialog.getByRole('button', { name: 'Stop writer and retry' }).click();
  await expect(dialog).toHaveCount(0);
  await expect.poll(() => editor.innerText()).toContain('keep this newer draft');
  await expect(page.locator('.chat-message.user').filter({ hasText: prompt })).toHaveCount(1);
  expect(confirmations).toBe(1);
  const rpc = fs.readFileSync(path.join(fixture.root, 'rpc.jsonl'), 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line));
  const sends = rpc.filter(frame => frame.method === 'turn/start' && JSON.stringify(frame.params).includes(prompt));
  expect(sends).toHaveLength(1);
  expect(sends[0].params.clientUserMessageId).toBe(pending.messageId);
  // A question or notification may consume Escape. Stop the fixture turn without clearing the newer draft.
  await page.getByRole('button', { name: 'Steer', exact: true }).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Stop', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Send', exact: true })).toBeVisible();
});
