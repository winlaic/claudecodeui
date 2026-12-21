import fs from 'node:fs';
import path from 'node:path';

import { expect, test } from '@playwright/test';

test.afterEach(async ({ page }) => {
  await page.keyboard.press('Escape');
  const deny = page.getByRole('button', { name: 'Deny', exact: true });
  if (await deny.isVisible()) await deny.click();
});

for (const width of [390, 1200]) test(`model management and next-turn permissions preserve the running approval at ${width}px`, async ({ page, context, request }) => {
  const credentials = { username: 'codex-e2e', password: 'local-browser-fixture-password' };
  let account = await (await request.post('http://127.0.0.1:3088/api/auth/login', { data: credentials })).json();
  if (!account.success) account = await (await request.post('http://127.0.0.1:3088/api/auth/register', { data: credentials })).json();
  expect(account.success).toBe(true);
  const headers = { Authorization: `Bearer ${account.token}` };
  await request.post('http://127.0.0.1:3088/api/user/complete-onboarding', { headers });
  await request.post('http://127.0.0.1:3088/api/providers/codex/sessions/e2e-main/active-permission-mode', { headers, data: { permissionMode: 'default' } });
  await context.addInitScript(token => localStorage.setItem('auth-token', token), account.token);
  await page.route('https://fonts.googleapis.com/**', route => route.fulfill({ contentType: 'text/css', body: '' }));
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width, height: 900 });
  await page.goto('/session/e2e-main');
  const input = page.locator('[data-slot="composer-text-input"]');
  await expect(input).toBeVisible();
  await input.fill('approval fixture for permission timing');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  const deny = page.getByRole('button', { name: 'Deny', exact: true });
  await expect(deny).toBeVisible();
  await input.fill('Keep this unsent draft');

  const model = page.getByRole('button', { name: /^Select model/ });
  await model.click();
  const menu = page.getByRole('menu', { name: /^Select model/ });
  const manage = menu.getByRole('menuitem', { name: 'Manage models', exact: true });
  expect(await manage.evaluate(element => element === element.parentElement!.lastElementChild)).toBe(true);
  await manage.click();
  const library = page.getByRole('dialog', { name: 'Manage models', exact: true });
  await expect(library).toBeVisible();
  const bounds = (await library.boundingBox())!;
  expect(bounds.x).toBeGreaterThanOrEqual(0);
  expect(bounds.x + bounds.width).toBeLessThanOrEqual(width);
  expect(bounds.y + bounds.height).toBeLessThanOrEqual(900);
  await expect(library.getByText('Codex', { exact: true })).toBeVisible();
  expect(await library.evaluate(element => {
    const box = element.getBoundingClientRect();
    return element.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
  })).toBe(true);
  await page.screenshot({ path: `tmp/model-library-${width}.png`, animations: 'disabled' });
  await page.keyboard.press('Escape');
  await expect(library).toHaveCount(0);
  await expect(input).toHaveText('Keep this unsent draft');
  await expect(deny).toBeVisible();

  const { root } = JSON.parse(fs.readFileSync(path.resolve('tmp/codex-e2e/current.json'), 'utf8'));
  const calls = () => fs.readFileSync(path.join(root, 'rpc.jsonl'), 'utf8').trim().split('\n').filter(Boolean).map(line => JSON.parse(line));
  const starts = calls().filter(call => call.method === 'turn/start').length;
  const interruptions = calls().filter(call => call.method === 'turn/interrupt').length;
  const permission = page.getByRole('button', { name: /How should Codex actions be approved/ });
  const notice = page.getByText('The mode change will take effect on the next turn.', { exact: true });
  for (const mode of ['Bypass Permissions', 'Accept Edits', 'Default Mode', 'Bypass Permissions']) {
    await permission.click();
    await page.getByRole('menuitemradio', { name: new RegExp(`^${mode}`) }).click();
    await expect(permission).toHaveAccessibleName(/^Default Mode:/);
    await expect(notice).toHaveCount(0);
    await expect.poll(() => calls().filter(call => call.method === 'thread/settings/update' && call.params.permissions).at(-1)?.params.permissions)
      .toBe(mode === 'Bypass Permissions' ? ':danger-full-access' : ':workspace');
    await permission.click();
    const menu = page.getByRole('menu', { name: /How should Codex/ });
    await expect(menu.getByRole('menuitemradio', { name: /^Default Mode/ })).toHaveAttribute('aria-checked', 'true');
    if (mode === 'Default Mode') {
      await expect(notice).toHaveCount(0);
      expect(await menu.locator('button').evaluateAll(elements => elements.some(element => element.className.includes('ring-inset')))).toBe(false);
    } else {
      await expect(notice).toBeVisible();
      const future = menu.getByRole('menuitemradio', { name: new RegExp(`^${mode}`) });
      await expect(future).toHaveAttribute('aria-checked', 'false');
      await expect(future).toHaveClass(/ring-inset/);
    }
    await page.keyboard.press('Escape');
    await expect(deny).toBeVisible();
  }
  const updates = calls().filter(call => call.method === 'thread/settings/update' && call.params.permissions).slice(-4);
  expect(updates.map(call => [call.params.permissions, call.params.approvalPolicy])).toEqual([
    [':danger-full-access', 'never'], [':workspace', 'never'], [':workspace', 'on-request'], [':danger-full-access', 'never'],
  ]);
  await page.reload();
  await expect(permission).toHaveAccessibleName(/^Default Mode:/);
  await permission.click();
  await expect(notice).toBeVisible();
  await page.screenshot({ path: `tmp/permission-timing-${width}.png`, animations: 'disabled' });
  await page.keyboard.press('Escape');
  expect(calls().filter(call => call.method === 'turn/start')).toHaveLength(starts);
  expect(calls().filter(call => call.method === 'turn/interrupt')).toHaveLength(interruptions);
  await expect(input).toHaveText('Keep this unsent draft');
  await deny.click();
  await expect(deny).toHaveCount(0);
  await expect(permission).toHaveAccessibleName(/^Bypass Permissions:/);
  await expect(page.getByRole('button', { name: 'Send', exact: true })).toBeVisible();
  // Idle changes need no deferred marker, even though the previous native turn used another mode.
  await permission.click();
  await expect(notice).toHaveCount(0);
  await page.getByRole('menuitemradio', { name: /^Accept Edits/ }).click();
  await expect(permission).toHaveAccessibleName(/^Accept Edits:/);
  await permission.click();
  await expect(notice).toHaveCount(0);
  await expect(page.getByRole('menuitemradio', { name: /^Accept Edits/ })).toHaveAttribute('aria-checked', 'true');
  await page.getByRole('menuitemradio', { name: /^Bypass Permissions/ }).click();
  await expect(permission).toHaveAccessibleName(/^Bypass Permissions:/);
  await page.reload();
  await expect(permission).toHaveAccessibleName(/^Bypass Permissions:/);
  await permission.click();
  await expect(notice).toHaveCount(0);
  await page.keyboard.press('Escape');
  await input.fill('approval fixture for the new permissions');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(deny).toBeVisible();
  await expect(permission).toHaveAccessibleName(/^Bypass Permissions:/);
  await permission.click();
  await expect(notice).toHaveCount(0);
  await expect(page.getByRole('menuitemradio', { name: /^Bypass Permissions/ })).toHaveAttribute('aria-checked', 'true');
  await page.keyboard.press('Escape');
  await deny.click();
  expect(errors).toEqual([]);
});
