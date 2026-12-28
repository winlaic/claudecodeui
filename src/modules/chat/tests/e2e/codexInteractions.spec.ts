import fs from 'node:fs';
import path from 'node:path';

import { expect, test } from '@playwright/test';

function rpcCalls(): Array<Record<string, any>> {
  const { root } = JSON.parse(fs.readFileSync(path.resolve('tmp/codex-e2e/current.json'), 'utf8'));
  return fs.readFileSync(path.join(root, 'rpc.jsonl'), 'utf8').trim().split('\n').map((line) => JSON.parse(line));
}

test('real web entry steers one turn and restores asynchronous answers across refresh and two tabs', async ({ page, context, request }) => {
  test.setTimeout(180_000);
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
  await composer.fill('supplement during the original task');
  await expect(page.getByRole('button', { name: 'Steer', exact: true })).toBeVisible();
  await composer.press('Enter');
  await expect.poll(() => rpcCalls().filter((call) => call.method === 'turn/steer').length).toBe(1);
  const firstTurn = rpcCalls().find((call) => call.method === 'turn/start')!;
  const steered = rpcCalls().find((call) => call.method === 'turn/steer')!;
  expect(steered.params.expectedTurnId).toBe(originalTurnId);
  expect(steered.params.threadId).toBe(firstTurn.params.threadId);
  expect(steered.connectionId).toBe(firstTurn.connectionId);
  expect(rpcCalls().filter((call) => call.method === 'initialize' && call.connectionId === firstTurn.connectionId)).toHaveLength(1);
  expect(rpcCalls().some((call) => call.method === 'turn/interrupt')).toBe(false);
  await composer.fill('ordinary composer draft must survive answers');
  const group = page.locator(`[data-question-id="question-${originalTurnId}"]`);
  await expect(group).toBeVisible();
  await expect(page.locator(`[data-question-id="text-question-${originalTurnId}"]`)).toBeVisible();
  // A newer text-only request may own auto expansion; disclose this request explicitly.
  if (!(await group.getByRole('textbox').isVisible())) await group.getByRole('button', { name: 'Expand', exact: true }).click();
  await group.getByRole('button', { name: /Suggested B/ }).click();
  await expect(group.getByRole('textbox', { name: 'Which approach?' })).toHaveValue('Suggested B');
  await group.getByRole('button', { name: /Suggested A/ }).click();
  await expect(group.getByRole('textbox', { name: 'Which approach?' })).toHaveValue('Suggested A');
  await group.getByRole('textbox', { name: 'Which approach?' }).fill('Suggested A with a custom revision');
  await group.getByRole('button', { name: /Next/ }).click();
  await group.getByRole('textbox', { name: 'Any constraints?' }).fill('Keep modules small');
  await page.reload();
  await expect(group).toBeVisible();
  if (!(await group.getByRole('textbox').isVisible())) await group.getByRole('button', { name: 'Expand', exact: true }).click();
  await expect(group.getByRole('textbox', { name: 'Which approach?' })).toHaveValue('Suggested A with a custom revision');
  await expect(composer).toHaveText('ordinary composer draft must survive answers');
  const secondTab = await context.newPage();
  await secondTab.goto('/session/e2e-main');
  const secondGroup = secondTab.locator(`[data-question-id="question-${originalTurnId}"]`);
  await expect(secondGroup).toBeVisible();
  if (!(await secondGroup.getByRole('textbox').isVisible())) await secondGroup.getByRole('button', { name: 'Expand', exact: true }).click();
  await group.getByRole('button', { name: /Next/ }).click();
  await secondGroup.getByRole('button', { name: /Next/ }).click();
  const submit = group.getByRole('button', { name: /Submit/ });
  const secondSubmit = secondGroup.getByRole('button', { name: /Submit/ });
  // Check both hit targets before either acknowledgement can disable/remove them,
  // then trigger the competing submissions without actionability retries.
  await Promise.all([submit.click({ trial: true, timeout: 10_000 }), secondSubmit.click({ trial: true, timeout: 10_000 })]);
  await Promise.all([submit.dispatchEvent('click'), secondSubmit.dispatchEvent('click')]);
  await expect(group).toHaveCount(0);
  await expect(secondGroup).toHaveCount(0);
  await expect.poll(() => rpcCalls().filter((call) => call.method === 'turn/steer' && call.params.input[0].text.includes('<send_user_message_question_reply>')).length).toBe(1);
  await expect(composer).toHaveText('ordinary composer draft must survive answers');
  const pureText = page.locator(`[data-question-id="text-question-${originalTurnId}"]`);
  await pureText.getByRole('textbox', { name: 'Output label?' }).fill('custom output label');
  await pureText.getByRole('button', { name: 'Collapse', exact: true }).click();
  await expect(pureText.getByRole('textbox')).toBeHidden();
  await expect(page.getByText('Original task finished; received supplements and question replies.').first()).toBeVisible({ timeout: 40_000 });
  await page.reload();
  await expect(page.locator(`[data-question-id="question-${originalTurnId}"]`)).toHaveCount(0);
  await pureText.getByRole('button', { name: /Expand|Collapse/ }).click();
  if (!(await pureText.getByRole('textbox').isVisible())) await pureText.getByRole('button', { name: /Expand|Collapse/ }).click();
  await expect(pureText.getByRole('textbox')).toHaveValue('custom output label');
  await pureText.getByRole('button', { name: /Submit/ }).click();
  await expect(pureText).toHaveCount(0);
  await expect.poll(() => rpcCalls().filter((call) => call.method === 'turn/start').length).toBe(2);
  const starts = rpcCalls().filter((call) => call.method === 'turn/start');
  expect(starts[1].params.threadId).toBe(starts[0].params.threadId);
  expect(starts[1].params.input[0].text).toContain('<send_user_message_question_reply>');
  await expect(page.getByText('Output label?', { exact: true })).toBeVisible();
  await expect(page.getByText('custom output label', { exact: true })).toBeVisible();
  await page.screenshot({ path: 'tmp/transcript-question-reply-glisse.png' });
  expect(await page.locator('body').innerText()).not.toContain('<send_user_message_question_reply>');
  await secondTab.reload();
  await expect(secondTab.locator('[data-question-id]')).toHaveCount(0);
  await secondTab.close();

  // Exercise the existing queue and approval controls through the same entry.
  await composer.fill('Controls long task');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect.poll(() => rpcCalls().filter((call) => call.method === 'turn/start').length).toBe(3);
  await composer.fill('approval fixture queued after the running task');
  await page.locator('.composer-send-primary').click({ button: 'right' });
  await page.getByRole('menuitem', { name: /^Queue/ }).click();
  expect(rpcCalls().filter((call) => call.method === 'turn/start')).toHaveLength(3);
  await expect(page.getByRole('button', { name: 'Deny', exact: true })).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole('button', { name: /Allow & remember/ })).toHaveCount(0);
  expect(rpcCalls().filter((call) => call.method === 'turn/start')).toHaveLength(3);
  expect(rpcCalls().filter((call) => call.method === 'thread/queue/add')).toHaveLength(1);
  expect(rpcCalls().filter((call) => call.id === 'native-approval-rpc')).toHaveLength(0);
  await page.getByRole('button', { name: 'Deny', exact: true }).click();
  await expect.poll(() => rpcCalls().filter((call) => call.id === 'native-approval-rpc').length).toBe(1);
  expect(rpcCalls().find((call) => call.id === 'native-approval-rpc')!.result).toEqual({ decision: 'decline' });
  await expect(page.getByRole('button', { name: 'Deny', exact: true })).toHaveCount(0);
  await composer.fill('Controls stop task');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect.poll(() => rpcCalls().filter((call) => call.method === 'turn/start').length).toBe(4);
  await page.getByRole('button', { name: 'Stop', exact: true }).last().click();
  await expect.poll(() => {
    const { root } = JSON.parse(fs.readFileSync(path.resolve('tmp/codex-e2e/current.json'), 'utf8'));
    return JSON.parse(fs.readFileSync(path.join(root, 'thread.json'), 'utf8')).turns.at(-1).status;
  }).toBe('interrupted');
  expect(browserErrors).toEqual([]);
});
