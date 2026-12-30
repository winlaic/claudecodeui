import fs from 'node:fs';
import path from 'node:path';

import { expect, test } from '@playwright/test';

function rpcCalls(): Array<Record<string, any>> {
  const { root } = JSON.parse(fs.readFileSync(path.resolve('tmp/codex-e2e/current.json'), 'utf8'));
  return fs.readFileSync(path.join(root, 'rpc.jsonl'), 'utf8').trim().split('\n').filter(Boolean).map((line) => JSON.parse(line));
}

for (const theme of ['light', 'dark'] as const) test(`queued input cards use translucent material and retain actions in ${theme}`, async ({ page, context, request }) => {
  const credentials = { username: 'codex-e2e', password: 'local-browser-fixture-password' };
  let account = await (await request.post('http://127.0.0.1:3088/api/auth/login', { data: credentials })).json();
  if (!account.success) account = await (await request.post('http://127.0.0.1:3088/api/auth/register', { data: credentials })).json();
  expect(account.success).toBe(true);
  await request.post('http://127.0.0.1:3088/api/user/complete-onboarding', { headers: { Authorization: `Bearer ${account.token}` } });
  await context.addInitScript(token => localStorage.setItem('auth-token', token), account.token);
  await page.emulateMedia({ colorScheme: theme });
  await page.route('https://fonts.googleapis.com/**', route => route.fulfill({ contentType: 'text/css', body: '' }));
  let entries = [{ id: 'glass-queued-input', input: { content: 'Queued glass message', images: [], files: [] } }];
  await page.route('**/api/providers/sessions/e2e-main/queue', route => {
    if (route.request().method() === 'GET') return route.fulfill({ json: { success: true, data: { queuedInputs: entries, operations: [] } } });
    const operation = route.request().postDataJSON();
    if (operation.kind === 'remove') entries = entries.filter(entry => entry.id !== operation.queuedInputId);
    return route.fulfill({ json: { success: true, data: { ...operation, sessionId: 'e2e-main', status: 'applied' } } });
  });
  await page.goto('/session/e2e-main');
  const composer = page.locator('[data-slot="composer-text-input"]');
  await expect(composer).toBeVisible();
  await composer.fill('Keep this draft while inspecting the queued input');
  const card = page.getByText('Queued glass message', { exact: true }).locator('xpath=ancestor::div[contains(@class,"composer-pending-card")][1]');
  await expect(card).toBeVisible();
  await expect.poll(() => card.evaluate(element => getComputedStyle(element).opacity)).toBe('1');
  for (const width of [360, 820, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    const material = await card.evaluate(element => {
      const style = getComputedStyle(element);
      return { background: style.backgroundColor, blur: style.backdropFilter, opacity: style.opacity,
        corners: [style.borderTopLeftRadius, style.borderTopRightRadius, style.borderBottomLeftRadius, style.borderBottomRightRadius] };
    });
    console.log(JSON.stringify({ event: 'queued-card-material', width, theme, material }));
    expect(Number(material.background.match(/,\s*([\d.]+)\)$/)?.[1] ?? 1)).toBeLessThanOrEqual(0.25);
    expect(material.blur).toContain('blur(12px)');
    expect(material.opacity).toBe('1');
    expect(material.corners).toEqual(['18px', '18px', '18px', '18px']);
    await expect(card.getByRole('button', { name: 'Withdraw to composer', exact: true })).toBeVisible();
    await expect(card.getByRole('button', { name: 'Discard queued message', exact: true })).toBeVisible();
  }
  await card.getByRole('button', { name: 'Discard queued message', exact: true }).click();
  await expect(card).toHaveCount(0);
  await expect(composer).toHaveText('Keep this draft while inspecting the queued input');
});

test('native settings and compaction integrate with existing composer controls at desktop and phone widths', async ({ page, context, request }) => {
  const credentials = { username: 'codex-e2e', password: 'local-browser-fixture-password' };
  let account = await (await request.post('http://127.0.0.1:3088/api/auth/login', { data: credentials })).json();
  if (!account.success) account = await (await request.post('http://127.0.0.1:3088/api/auth/register', { data: credentials })).json();
  expect(account.success).toBe(true);
  await request.post('http://127.0.0.1:3088/api/user/complete-onboarding', { headers: { Authorization: `Bearer ${account.token}` } });
  await context.addInitScript((token) => localStorage.setItem('auth-token', token), account.token);
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/session/e2e-main');
  const composer = page.locator('[data-slot="composer-text-input"]');
  await expect(composer).toBeVisible();
  const model = page.getByRole('button', { name: 'Select model, approval policy and reasoning effort', exact: true });
  const mode = page.getByRole('button', { name: /^Conversation mode:/ });
  const permission = page.getByRole('button', { name: /How should Codex actions be approved/ });
  const compact = page.getByRole('button', { name: 'Compact context', exact: true });
  const priorCompactCount = rpcCalls().filter((call) => call.method === 'thread/compact/start').length;
  const priorTurnCount = rpcCalls().filter((call) => call.method === 'turn/start').length;
  await expect(model).toHaveCount(1);
  await expect(mode).toHaveCount(1);
  await expect(permission).toHaveCount(1);
  await expect(compact).toHaveCount(1);
  await expect(page.locator('summary').filter({ hasText: 'Session tools' })).toHaveCount(0);
  await expect(page.getByText('User and assistant messages', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('checkbox', { name: /Automatically generate Codex/ })).toHaveCount(0);
  await composer.fill('Unsent draft stays intact');
  await model.click();
  await page.getByRole('menuitemradio', { name: /^Untrusted actions/ }).click();
  await expect.poll(() => rpcCalls().some((call) => call.method === 'thread/settings/update' && call.params.approvalPolicy === 'untrusted')).toBe(true);
  await mode.click();
  await page.getByRole('menuitemradio', { name: /^Plan/ }).click();
  await expect(mode).toHaveAccessibleName('Conversation mode: Plan');
  await model.click();
  await page.getByRole('menuitemradio', { name: /^Fast mode/ }).click();
  await expect.poll(() => rpcCalls().some((call) => call.method === 'thread/settings/update' && call.params.serviceTier === 'priority')).toBe(true);
  const plan = rpcCalls().find((call) => call.method === 'thread/settings/update' && call.params.collaborationMode?.mode === 'plan')!;
  expect(plan.params.permissions).toBeUndefined();
  expect(plan.params.approvalPolicy).toBeUndefined();
  await model.click();
  await expect(page.getByRole('menuitemradio', { name: /^Untrusted actions/ })).toHaveAttribute('aria-checked', 'true');
  await page.keyboard.press('Escape');
  await expect(composer).toHaveText('Unsent draft stays intact');
  await page.reload();
  // Resume-backed metadata restores the selected native mode after a browser refresh.
  await model.click();
  await expect(page.getByRole('menuitemradio', { name: /^Untrusted actions/ })).toHaveAttribute('aria-checked', 'true');
  await page.keyboard.press('Escape');
  await expect(mode).toHaveAccessibleName('Conversation mode: Plan');

  const geometry: unknown[] = [];
  for (const width of [1280, 390, 360]) {
    await page.setViewportSize({ width, height: 900 });
    const buttons = [model, mode, permission, compact];
    const boxes = await Promise.all(buttons.map((button) => button.boundingBox()));
    for (const box of boxes) { expect(box).not.toBeNull(); expect(box!.x).toBeGreaterThanOrEqual(0); expect(box!.x + box!.width).toBeLessThanOrEqual(width); }
    for (let a = 0; a < boxes.length; a++) for (let b = a + 1; b < boxes.length; b++) {
      const first = boxes[a]!; const second = boxes[b]!;
      const overlapping = first.x < second.x + second.width && second.x < first.x + first.width && first.y < second.y + second.height && second.y < first.y + first.height;
      expect(overlapping, `buttons ${a} and ${b} overlap at ${width}px`).toBe(false);
    }
    geometry.push({ width, boxes });
  }
  fs.writeFileSync(path.resolve('tmp/composer-control-geometry.json'), JSON.stringify(geometry, null, 2));
  await compact.click();
  await expect.poll(() => rpcCalls().filter((call) => call.method === 'thread/compact/start').length).toBe(priorCompactCount + 1);
  await expect.poll(async () => {
    const result = await request.get('http://127.0.0.1:3088/api/providers/sessions/e2e-main/native-runs', { headers: { Authorization: `Bearer ${account.token}` } });
    return (await result.json()).data?.status;
  }).toBe('completed');
  await expect(page.getByRole('status').filter({ hasText: 'Compact context: Completed' })).toHaveCount(0);
  expect(rpcCalls().filter((call) => call.method === 'turn/start')).toHaveLength(priorTurnCount);
  await expect(composer).toHaveText('Unsent draft stays intact');
  expect(errors).toEqual([]);
});

test('many native background tasks stay inside one popover and its badge follows confirmed stops', async ({ page, context, request }) => {
  const credentials = { username: 'codex-e2e', password: 'local-browser-fixture-password' };
  let account = await (await request.post('http://127.0.0.1:3088/api/auth/login', { data: credentials })).json();
  if (!account.success) account = await (await request.post('http://127.0.0.1:3088/api/auth/register', { data: credentials })).json();
  expect(account.success).toBe(true);
  await request.post('http://127.0.0.1:3088/api/user/complete-onboarding', { headers: { Authorization: `Bearer ${account.token}` } });
  await context.addInitScript((token) => localStorage.setItem('auth-token', token), account.token);
  let activities = Array.from({ length: 60 }, (_, index) => ({ id: `process:browser-${index}`, kind: 'terminal', status: 'running', label: `Background command ${index}`, processId: `browser-${index}`, cwd: '/native/task/project' }));
  await page.route('**/api/providers/sessions/e2e-main/activities', (route) => route.fulfill({ json: { success: true, data: activities } }));
  await page.route('**/api/providers/sessions/e2e-main/activities/stop', async (route) => {
    const { activityId } = route.request().postDataJSON();
    activities = activities.filter((activity) => activity.id !== activityId);
    await route.fulfill({ json: { success: true, data: { stopped: true } } });
  });
  await page.setViewportSize({ width: 390, height: 900 });
  await page.goto('/session/e2e-main');
  const composer = page.locator('[data-slot="composer-text-input"]');
  await expect(composer).toBeVisible();
  await composer.fill('Draft retained while inspecting background tasks');
  const height = (await composer.boundingBox())!.height;
  const trigger = page.getByRole('button', { name: 'Background activity', exact: true });
  await expect(trigger).toContainText('60');
  await trigger.click();
  const popover = page.getByRole('dialog', { name: 'Background activity', exact: true });
  await expect(popover).toBeVisible();
  await expect(popover.getByRole('button', { name: /^End task:/ })).toHaveCount(60);
  const dimensions = await popover.evaluate((element) => ({ height: element.getBoundingClientRect().height, width: element.getBoundingClientRect().width, left: element.getBoundingClientRect().left }));
  expect(dimensions.height).toBeLessThan(500);
  expect(dimensions.left).toBeGreaterThanOrEqual(0);
  expect(dimensions.left + dimensions.width).toBeLessThanOrEqual(390);
  expect((await composer.boundingBox())!.height).toBe(height);
  await popover.getByRole('button', { name: 'End task: Background command 0', exact: true }).click();
  await expect(trigger).toContainText('59');
  await expect(popover.getByRole('button', { name: /^End task:/ })).toHaveCount(59);
  await trigger.click();
  await expect(popover).toHaveCount(0);
  await trigger.click(); await page.keyboard.press('Escape');
  await expect(popover).toHaveCount(0);
  await expect(composer).toHaveText('Draft retained while inspecting background tasks');
  fs.writeFileSync(path.resolve('tmp/background-popover-geometry.json'), JSON.stringify(dimensions, null, 2));
});
