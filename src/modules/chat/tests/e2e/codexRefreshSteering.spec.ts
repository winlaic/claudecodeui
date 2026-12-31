import fs from 'node:fs';
import path from 'node:path';

import { expect, test } from '@playwright/test';

const fixture = () => JSON.parse(fs.readFileSync('tmp/codex-e2e/current.json', 'utf8')) as { root: string };
const state = () => JSON.parse(fs.readFileSync(path.join(fixture().root, 'thread.json'), 'utf8'));
const rpcCalls = () => fs.readFileSync(path.join(fixture().root, 'rpc.jsonl'), 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line));

test('reload keeps steering when the running subscription arrives before initial history', async ({ page, context, request }) => {
  const credentials = { username: 'codex-e2e', password: 'local-browser-fixture-password' };
  let account = await (await request.post('http://127.0.0.1:3088/api/auth/login', { data: credentials })).json();
  if (!account.success) account = await (await request.post('http://127.0.0.1:3088/api/auth/register', { data: credentials })).json();
  expect(account.success).toBe(true);
  await request.post('http://127.0.0.1:3088/api/user/complete-onboarding', { headers: { Authorization: `Bearer ${account.token}` } });
  await context.addInitScript(token => localStorage.setItem('auth-token', token), account.token);
  await page.route('https://fonts.googleapis.com/**', route => route.fulfill({ contentType: 'text/css', body: '' }));
  let reloading = false;
  let acknowledged!: () => void;
  const acknowledgement = new Promise<void>(resolve => { acknowledged = resolve; });
  const trace: Record<string, unknown>[] = [];
  page.on('websocket', socket => {
    const belongsToReload = reloading;
    socket.on('framereceived', frame => {
      const message = JSON.parse(String(frame.payload));
      if (belongsToReload && message.kind === 'chat_subscribed' && message.sessionId === 'e2e-main' && message.isProcessing) {
        trace.push({ event:'running-subscription', activeTurnId:message.activeTurnId });
        acknowledged();
      }
    });
  });
  await page.goto('/session/e2e-main', { waitUntil:'domcontentloaded' });
  const input = page.locator('[data-slot="composer-text-input"]');
  await expect(input).toBeVisible();
  await input.fill('Verify live file diffs');
  await input.press('Enter');
  await expect.poll(() => state().turns.at(-1)?.status).toBe('inProgress');
  const turnId = state().turns.at(-1).id;
  await page.route('**/api/providers/sessions/e2e-main/messages*', async route => {
    const response = await route.fetch();
    const body = await response.json();
    await acknowledgement;
    await expect(page.getByRole('button', { name:'Stop', exact:true })).toBeVisible();
    trace.push({ event:'initial-history', historyVersion:body.data?.historyVersion });
    await route.fulfill({ response, json:body });
  });
  reloading = true;
  await page.reload({ waitUntil:'domcontentloaded' });
  await expect(page.getByText('Verify live file diffs', { exact:true }).first()).toBeVisible();
  await input.fill('Continue after this refresh');
  console.log(JSON.stringify({event:'refresh-steering-order', trace, labels:await page.locator('[data-slot="prompt-input-footer"] button').allTextContents()}));
  await expect(page.getByRole('button', {name:'Steer',exact:true})).toBeVisible();
  await input.press('Enter');
  await expect.poll(() => rpcCalls().filter(call => call.method === 'turn/steer' && call.params.input[0].text === 'Continue after this refresh').length).toBe(1);
  expect(state().turns.at(-1).id).toBe(turnId);
  await input.fill('');
  await page.getByRole('button', {name:'Stop',exact:true}).click();
  await expect.poll(() => state().turns.at(-1).status).toBe('interrupted');
  await page.unrouteAll({behavior:'wait'});
});
