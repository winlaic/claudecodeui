import fs from 'node:fs';
import path from 'node:path';

import { expect, test } from '@playwright/test';

test('a confirmed original prompt does not reappear outside the loaded window after in-app navigation', async ({ page, context, request }) => {
  test.setTimeout(180_000);
  const credentials = { username: 'codex-e2e', password: 'local-browser-fixture-password' };
  let account = await (await request.post('http://127.0.0.1:3088/api/auth/login', { data: credentials })).json();
  if (!account.success) account = await (await request.post('http://127.0.0.1:3088/api/auth/register', { data: credentials })).json();
  expect(account.success).toBe(true);
  await request.post('http://127.0.0.1:3088/api/user/complete-onboarding', { headers: { Authorization: `Bearer ${account.token}` } });
  await context.addInitScript((token) => localStorage.setItem('auth-token', token), account.token);

  const prompt = 'Controls paginated history task';
  const draft = 'Unsent draft survives history paging';
  // Control indexing delay and page boundaries while using the real composer,
  // WebSocket receipt, session navigation and transcript components.
  let history: Array<Record<string, unknown>> = [];
  await page.route('**/api/providers/sessions/e2e-main/messages*', async (route) => {
    const url = new URL(route.request().url());
    const limit = url.searchParams.has('limit') ? Number(url.searchParams.get('limit')) : history.length;
    const offset = Number(url.searchParams.get('offset') || 0);
    const end = Math.max(0, history.length - offset);
    const start = Math.max(0, end - limit);
    await route.fulfill({ json: { success: true, data: { messages: history.slice(start, end), total: history.length, hasMore: start > 0 } } });
  });
  await page.goto('/session/e2e-main', { waitUntil: 'domcontentloaded' });
  const composer = page.locator('[data-slot="composer-text-input"]');
  const transcript = page.locator('.chat-messages-pane');
  await expect(composer).toBeVisible({ timeout: 30_000 });
  await composer.fill(prompt);
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect.poll(() => {
    const { root } = JSON.parse(fs.readFileSync(path.resolve('tmp/codex-e2e/current.json'), 'utf8'));
    const state = JSON.parse(fs.readFileSync(path.join(root, 'thread.json'), 'utf8'));
    return state.turns.find((turn: { status: string; items: Array<{ type: string; content?: Array<{ text?: string }> }> }) =>
      turn.items.some((item) => item.type === 'userMessage' && item.content?.some((part) => part.text === prompt)))?.status;
  }, { timeout: 30_000 }).toBe('completed');
  await expect(page.getByText('Original task finished; received supplements and question replies.', { exact: true }).first()).toBeVisible({ timeout: 30_000 });
  await expect(transcript.getByText(prompt, { exact: true })).toHaveCount(1);
  await composer.fill(draft);

  const { root } = JSON.parse(fs.readFileSync(path.resolve('tmp/codex-e2e/current.json'), 'utf8'));
  const calls = fs.readFileSync(path.join(root, 'rpc.jsonl'), 'utf8').trim().split('\n').map((line) => JSON.parse(line));
  const started = calls.reverse().find((call) => call.method === 'turn/start' && call.params.input[0].text === prompt);
  expect(started.params.clientUserMessageId).toEqual(expect.any(String));
  const submittedMessageId = started.params['clientUserMessageId'];
  const threadIndex = JSON.parse(fs.readFileSync(path.join(root, 'thread-index.json'), 'utf8'));
  const originalEntry = fs.readFileSync(threadIndex[started.params.threadId].path, 'utf8').trim().split('\n')
    .map((line) => JSON.parse(line)).find((entry) => entry.payload?.type === 'user_message' && entry.payload.client_id === submittedMessageId);
  const startedAt = Date.parse(originalEntry.timestamp);
  history = Array.from({ length: 61 }, (_, index) => ({
    id: index === 0 ? started.params.clientUserMessageId : `paginated-progress-${index}`,
    sessionId: 'e2e-main', provider: 'codex', kind: 'text', role: index === 0 ? 'user' : 'assistant',
    content: index === 0 ? prompt : `Indexed progress ${index}`,
    timestamp: new Date(startedAt + index * 100).toISOString(),
  }));
  await page.locator('a[href="/session/e2e-reverted"]').click();
  await expect(page.getByText('Replacement answer after revert', { exact: true })).toBeVisible();
  await page.locator('a[href="/session/e2e-main"]').click();
  await expect(page.getByText('Indexed progress 60', { exact: true })).toBeVisible();
  await expect(transcript.getByText(prompt, { exact: true })).toHaveCount(0);
  await expect(composer).toHaveText(draft);

  await transcript.hover();
  await page.mouse.wheel(0, -10_000);
  await expect(page.getByRole('button', { name: /Load all messages/i })).toHaveCount(0);
  await expect(transcript.locator('[data-message-ids]')).toHaveCount(61);
  await page.mouse.wheel(0, -10_000);
  await expect(transcript.getByText(prompt, { exact: true })).toHaveCount(1);
  await expect(composer).toHaveText(draft);
  // Refresh restores reading position, so explicitly return to the tail first.
  await page.getByRole('button', { name: 'Scroll to bottom', exact: true }).click();
  await expect(page.getByText('Indexed progress 60', { exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByText('Indexed progress 60', { exact: true })).toBeVisible();
  await expect(transcript.getByText(prompt, { exact: true })).toHaveCount(0);
});
