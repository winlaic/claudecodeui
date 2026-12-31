import fs from 'node:fs';
import path from 'node:path';

import { expect, test } from '@playwright/test';

const prefix = process.env.CLOUDCLI_TEST_PREFIX ?? '';
for (const width of [390, 1440]) test(`failed queue heads block following inputs and support discard, retry and ordered withdrawal at ${width}px`, async ({ page, request, context }) => {
  test.setTimeout(120_000);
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
  fs.writeFileSync(path.join(fixture.root, 'rpc-faults.json'), JSON.stringify({
    'thread/resume': { code: -32603, message: error, delayMs: 200 }, 'thread/queue/add': { code: -32603, message: error },
  }));
  const rpc = () => fs.readFileSync(path.join(fixture.root, 'rpc.jsonl'), 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line));
  await page.goto(`${prefix}/session/e2e-main`, { waitUntil: 'domcontentloaded' });
  const editor = page.locator('[data-slot="composer-text-input"]');
  await expect(editor).toBeVisible({ timeout: 90_000 });
  const [a, b, c] = ['A', 'B', 'C'].map(suffix => `queue-${width}-${suffix}`);
  const card = (text: string) => page.locator('.composer-pending-card').filter({ hasText: text });
  await editor.fill(a); await editor.press('Enter');
  await expect(card(a)).toHaveAttribute('data-status', 'failed');
  await editor.fill(b); await editor.press('Enter');
  await editor.fill(c); await editor.press('Enter');
  await expect(card(b)).toHaveAttribute('data-status', 'queued');
  await expect(card(c)).toHaveAttribute('data-status', 'queued');
  expect(rpc().filter(frame => frame.method === 'thread/queue/add' && JSON.stringify(frame.params).includes(b))).toHaveLength(0);
  await card(a).getByRole('button', { name: 'Discard queued message', exact: true }).click();
  await expect(card(a)).toHaveCount(0);
  await expect(card(b)).toHaveAttribute('data-status', 'failed');
  await expect(card(c)).toHaveAttribute('data-status', 'queued');
  expect(rpc().filter(frame => frame.method === 'thread/queue/add' && JSON.stringify(frame.params).includes(b))).toHaveLength(1);
  fs.writeFileSync(path.join(fixture.root, 'rpc-faults.json'), JSON.stringify({ 'thread/queue/add': { code: -32603, message: error } }));
  await card(b).getByRole('button', { name: 'Retry submission', exact: true }).click();
  await expect(card(b)).toHaveAttribute('data-status', 'failed');
  expect(rpc().filter(frame => frame.method === 'thread/queue/add' && JSON.stringify(frame.params).includes(b))).toHaveLength(2);
  const buttons = await card(b).locator('.submission-queue-actions').getByRole('button').evaluateAll(elements => elements.map(element => element.getAttribute('aria-label')));
  expect(buttons).toEqual(['Retry submission', 'Withdraw to composer', 'Discard queued message']);
  await expect(card(b)).toHaveAttribute('data-failed', 'true');
  await expect(card(c)).toHaveAttribute('data-failed', 'false');
  await expect(card(c).getByRole('button')).toHaveCount(0);
  const failed = card(b).locator('.transcript-user-bubble');
  const waiting = card(c).locator('.transcript-user-bubble');
  await expect(failed).toHaveCSS('border-radius', '24px');
  await expect(waiting).toHaveCSS('border-radius', '24px');
  await expect(failed).not.toHaveCSS('background-color', await waiting.evaluate(element => getComputedStyle(element).backgroundColor));
  expect(await card(b).evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
  const body = await failed.boundingBox();
  const feedback = await card(b).locator('.submission-queue-feedback').boundingBox();
  const workspace = page.locator('.liquid-main');
  const center = await page.locator('.chat-messages-pane').evaluate(pane => {
    const rect = pane.getBoundingClientRect();
    return rect.x + rect.width / 2;
  });
  for (const rect of [body!, feedback!, (await waiting.boundingBox())!]) {
    expect(Math.abs(rect.x + rect.width / 2 - center)).toBeLessThan(1);
  }
  expect(feedback!.y).toBeGreaterThanOrEqual(body!.y + body!.height);
  expect(feedback!.x + feedback!.width).toBeLessThanOrEqual(width);
  const inspect = card(b).getByRole('button', { name: 'Session in use' });
  await expect(inspect).toHaveAttribute('aria-haspopup', 'dialog');
  await expect(inspect).toHaveAccessibleDescription('Another Codex process is holding this conversation.');
  const trigger = await inspect.boundingBox();
  const actions = await card(b).locator('.submission-queue-actions').boundingBox();
  expect(trigger!.height).toBe(actions!.height);
  expect(Math.abs(trigger!.y - actions!.y)).toBeLessThan(1);
  expect(trigger!.x + trigger!.width).toBeLessThanOrEqual(actions!.x);
  expect(feedback!.height).toBe(actions!.height);
  await page.screenshot({ path: `tmp/submission-queue-${width}.png` });
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(card(b)).toHaveCSS('background-color', /rgba?\(/);
  await page.screenshot({ path: `tmp/submission-queue-dark-${width}.png` });
  await page.emulateMedia({ colorScheme: 'light' });
  await editor.fill('newer draft');
  await waiting.click({ button: 'right' });
  await expect(workspace).toHaveJSProperty('scrollLeft', 0);
  await page.getByRole('menuitem', { name: 'Withdraw to composer' }).click();
  await card(b).getByRole('button', { name: 'Withdraw to composer' }).click();
  await expect(card(b)).toHaveCount(0);
  await expect(card(c)).toHaveCount(0);
  await expect.poll(() => editor.evaluate(element => Array.from(element.querySelectorAll('.cm-line'), line => line.textContent ?? '').join('\n')))
    .toBe(`newer draft\n\n${c}\n\n${b}`);
  expect(rpc().filter(frame => frame.method === 'thread/queue/add' && JSON.stringify(frame.params).includes(b))).toHaveLength(2);
});
