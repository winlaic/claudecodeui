import fs from 'node:fs';
import path from 'node:path';

import { expect, test } from '@playwright/test';

test('assistant artifact links download original binary bytes without opening a text editor', async ({ page, context, request }) => {
  const { root } = JSON.parse(fs.readFileSync(path.resolve('tmp/codex-e2e/current.json'), 'utf8'));
  const bytes = Buffer.from([80, 75, 3, 4, 0, 255, 128, 2]);
  for (const name of ['release.apk', 'renamed.txt']) fs.writeFileSync(path.join(root, 'project', name), bytes);
  const credentials = { username: 'codex-e2e', password: 'local-browser-fixture-password' };
  let account = await (await request.post('http://127.0.0.1:3088/api/auth/login', { data: credentials })).json();
  if (!account.success) account = await (await request.post('http://127.0.0.1:3088/api/auth/register', { data: credentials })).json();
  expect(account.success).toBe(true);
  await request.post('http://127.0.0.1:3088/api/user/complete-onboarding', { headers: { Authorization: `Bearer ${account.token}` } });
  await context.addInitScript(token => localStorage.setItem('auth-token', token), account.token);
  await page.route('https://fonts.googleapis.com/**', route => route.fulfill({ contentType: 'text/css', body: '' }));
  const textReads: string[] = [];
  page.on('request', request => { if (/\/file\?/.test(request.url())) textReads.push(request.url()); });
  await page.goto('/session/e2e-main');
  await page.locator('[data-slot="composer-text-input"]').fill('artifact-link-fixture');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  const editorsBeforeDownload = await page.locator('.cm-editor').count();
  for (const [label, name] of [['Download APK', 'release.apk'], ['Renamed binary', 'renamed.txt']]) {
    const started = page.waitForEvent('download');
    await page.getByRole('link', { name: label, exact: true }).click();
    const download = await started;
    const source = new URL(download.url());
    expect(source.origin).toBe(new URL(page.url()).origin);
    expect(source.pathname).toMatch(/^\/api\/downloads\/[a-f0-9-]+$/);
    expect(source.search).toBe('');
    expect(download.suggestedFilename()).toBe(name);
    expect(fs.readFileSync((await download.path())!)).toEqual(bytes);
    expect((await request.get(download.url())).status()).toBe(404);
  }
  expect(textReads).toEqual([]);
  await expect(page.locator('.cm-editor')).toHaveCount(editorsBeforeDownload);
});
