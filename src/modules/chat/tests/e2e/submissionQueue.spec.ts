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
  const buttons = await card(b).getByRole('button').evaluateAll(elements => elements.map(element => element.getAttribute('aria-label')));
  expect(buttons).toEqual(['Try stopping the other writer and resubmit', 'Retry submission', 'Withdraw to composer', 'Discard queued message']);
  const bounds = await card(b).boundingBox();
  expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(width);
  expect(await card(b).evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
  const label = await card(b).getByText('Submission failed', { exact: true }).boundingBox();
  expect(Math.abs((label!.y - bounds!.y) - (label!.x - bounds!.x))).toBeLessThan(3);
  expect(bounds!.height).toBeLessThan(105);
  const glass = await card(b).evaluate(element => ({ background: getComputedStyle(element).backgroundColor, filter: getComputedStyle(element).backdropFilter }));
  expect(glass.filter).toContain('blur(');
  expect(glass.background).toMatch(/\/\s*0\.|rgba\([^)]*,\s*0\./);
  await expect(card(b)).toHaveCSS('border-top-width', '0px');
  await expect(card(b)).not.toHaveCSS('box-shadow', 'none');
  const header = card(b).locator('.submission-queue-header');
  await expect(header).toHaveCSS('border-bottom-width', '0px');
  await expect.poll(() => header.evaluate(element => {
    const color = getComputedStyle(element).backgroundColor.match(/[\d.]+/g)?.map(Number) ?? [];
    return color[0] > color[2] && color[3] > 0;
  })).toBe(true);
  await page.screenshot({ path: `tmp/submission-queue-${width}.png` });
  await page.evaluate(() => document.documentElement.classList.add('dark'));
  await page.screenshot({ path: `tmp/submission-queue-dark-${width}.png` });
  await page.evaluate(() => document.documentElement.classList.remove('dark'));
  await editor.fill('newer draft');
  await card(c).getByRole('button', { name: 'Withdraw to composer' }).click();
  await card(b).getByRole('button', { name: 'Withdraw to composer' }).click();
  await expect(card(b)).toHaveCount(0);
  await expect(card(c)).toHaveCount(0);
  await expect.poll(() => editor.evaluate(element => Array.from(element.querySelectorAll('.cm-line'), line => line.textContent ?? '').join('\n')))
    .toBe(`newer draft\n\n${c}\n\n${b}`);
  expect(rpc().filter(frame => frame.method === 'thread/queue/add' && JSON.stringify(frame.params).includes(b))).toHaveLength(2);
});
