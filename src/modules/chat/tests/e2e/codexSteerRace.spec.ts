import fs from 'node:fs';
import path from 'node:path';

import { expect, test } from '@playwright/test';

const fixture = () => JSON.parse(fs.readFileSync(path.resolve('tmp/codex-e2e/current.json'), 'utf8')) as { root: string; threadId: string };
const calls = () => fs.readFileSync(path.join(fixture().root, 'rpc.jsonl'), 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line));
const state = () => JSON.parse(fs.readFileSync(path.join(fixture().root, 'thread.json'), 'utf8'));

test.beforeEach(async ({ context, request }) => {
  const credentials = { username: 'codex-e2e', password: 'local-browser-fixture-password' };
  let account = await (await request.post('http://127.0.0.1:3088/api/auth/login', { data: credentials })).json();
  if (!account.success) account = await (await request.post('http://127.0.0.1:3088/api/auth/register', { data: credentials })).json();
  expect(account.success).toBe(true);
  await request.post('http://127.0.0.1:3088/api/user/complete-onboarding', { headers: { Authorization: `Bearer ${account.token}` } });
  await context.addInitScript(token => localStorage.setItem('auth-token', token), account.token);
});

for (const race of ['stale-turn', 'ended-turn'] as const) test(`real composer and gateway deliver once across ${race}`, async ({ page }) => {
  const errors: string[] = [];
  const frames: Record<string, any>[] = [];
  const acknowledgements: Record<string, any>[] = [];
  let keepOldRunningState = false;
  page.on('pageerror', error => errors.push(error.message));
  await page.routeWebSocket(/\/ws\?/, socket => {
    const server = socket.connectToServer();
    socket.onMessage(message => {
      const frame = JSON.parse(String(message));
      if (frame.type === 'chat.steer') {
        frames.push(frame);
        if (race === 'stale-turn') frame.expectedTurnId = 'obsolete-browser-turn';
      }
      server.send(JSON.stringify(frame));
    });
    server.onMessage(message => {
      const frame = JSON.parse(String(message));
      if (frame.kind === 'chat_steer_accepted') acknowledgements.push(frame);
      if (race === 'ended-turn' && frame.kind === 'complete' && !frames.length) return;
      socket.send(message);
    });
  });
  await page.route('**/api/providers/sessions/running', async route => {
    const response = await route.fetch();
    const body = await response.json();
    if (keepOldRunningState) {
      body.data.sessions = [{ sessionId: 'e2e-main', provider: 'codex', startedAt: Date.now(), lastSeq: 0 }];
    }
    await route.fulfill({ response, json: body });
  });
  await page.route('https://fonts.googleapis.com/**', route => route.fulfill({ contentType: 'text/css', body: '' }));
  await page.goto('/session/e2e-main', { waitUntil: 'domcontentloaded' });
  const composer = page.locator('[data-slot="composer-text-input"]');
  await expect(composer).toBeVisible();
  await expect(page.locator('[data-slot="prompt-input"]')).toHaveCSS('border-radius', '20px');
  // This existing fixture ends on an explicit marker, so renderer speed cannot end the target early.
  const task = 'Verify live file diffs';
  const initialTurns = state().turns.length;
  await composer.fill(task);
  await composer.press('Enter');
  await expect.poll(() => state().turns.length).toBe(initialTurns + 1);
  await expect(page.locator('.composer-run-glow')).toHaveAttribute('data-active', 'true');
  const before = calls().length;
  if (race === 'ended-turn') {
    keepOldRunningState = true;
    const turnId = state().turns.at(-1).id;
    fs.mkdirSync(path.join(fixture().root, 'complete-turn'), { recursive: true });
    fs.writeFileSync(path.join(fixture().root, 'complete-turn', turnId), '');
    await expect.poll(() => state().turns.at(-1)?.status, { timeout: 15_000 }).toBe('completed');
    await expect(page.locator('.composer-run-glow')).toHaveAttribute('data-active', 'true');
  }
  const content = `Continue after ${race}`;
  await composer.fill(content);
  await composer.press('Enter');
  await composer.fill('New draft stays intact');
  await expect.poll(() => acknowledgements.length).toBeGreaterThan(0);
  const id = frames[0]?.messageId;
  expect(id).toBeTruthy();
  await expect.poll(() => state().turns.flatMap((turn: any) => turn.items).filter((item: any) => item.clientId === id).length).toBe(1);
  await expect(composer).toHaveText('New draft stays intact');
  const delivered = calls().slice(before).filter(call => ['turn/steer', 'turn/start'].includes(call.method) && call.params.clientUserMessageId === id);
  expect(delivered).toHaveLength(1);
  expect(delivered[0].method).toBe(race === 'stale-turn' ? 'turn/steer' : 'turn/start');
  expect(delivered[0].params.input[0].text).toBe(content);
  expect(delivered[0].params.expectedTurnId).not.toBe('obsolete-browser-turn');
  expect(calls().slice(before).some(call => call.method === 'turn/interrupt')).toBe(false);
  await expect(page.getByText(/running turn has ended|运行中的回合已结束/i)).toHaveCount(0);
  expect(errors).toEqual([]);
  console.log(JSON.stringify({ event: 'steer-race-browser', race, id, delivered: delivered.map(call => ({ method: call.method, expectedTurnId: call.params.expectedTurnId })), acknowledgements }));
  keepOldRunningState = false;
  await composer.fill('');
  await page.getByRole('button', { name: 'Stop', exact: true }).click();
  await expect(page.locator('.composer-run-glow')).toHaveAttribute('data-active', 'false');
});
