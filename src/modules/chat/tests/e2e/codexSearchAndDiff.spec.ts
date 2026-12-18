import fs from 'node:fs';
import path from 'node:path';

import { expect, test } from '@playwright/test';
import type { APIRequestContext, BrowserContext } from '@playwright/test';

async function signIn(request: APIRequestContext, context: BrowserContext) {
  const credentials = { username: 'codex-e2e', password: 'local-browser-fixture-password' };
  let account = await (await request.post('http://127.0.0.1:3088/api/auth/login', { data: credentials })).json();
  if (!account.success) account = await (await request.post('http://127.0.0.1:3088/api/auth/register', { data: credentials })).json();
  expect(account.success).toBe(true);
  await request.post('http://127.0.0.1:3088/api/user/complete-onboarding', { headers: { Authorization: `Bearer ${account.token}` } });
  await context.addInitScript((token) => localStorage.setItem('auth-token', token), account.token);
}

test('web conversation search excludes internal content and finds inherited and canonical prompts', async ({ page, context, request }) => {
  await signIn(request, context);
  await page.goto('/session/e2e-main');
  await page.getByRole('button', { name: 'Conversations', exact: true }).click();
  const search = page.getByPlaceholder('Search in conversations...').filter({ visible: true });
  for (const query of ['Internal compaction summary', 'hidden input needle']) {
    await search.fill(query);
    await expect(page.getByText('No results found', { exact: true })).toBeVisible();
  }
  await search.fill('Retained prompt before revert');
  const inherited = page.getByRole('button').filter({ hasText: 'Retained prompt before revert' });
  await expect(inherited).toHaveCount(1);
  await inherited.click();
  await expect(page).toHaveURL(/\/session\/e2e-reverted/);
  const transcript = page.locator('.chat-messages-pane');
  await expect(transcript.getByText('Retained prompt before revert', { exact: true })).toBeVisible();
  await search.fill('Canonical user prompt');
  const canonical = page.getByRole('button').filter({ hasText: 'Canonical user prompt for search fixture' });
  await expect(canonical).toHaveCount(1);
  await canonical.click();
  await expect(page).toHaveURL(/\/session\/e2e-search-typed/);
  await expect(transcript.getByText('Canonical user prompt for search fixture', { exact: true })).toBeVisible();
  fs.mkdirSync(path.resolve('tmp/codex-search-diff-fix'), { recursive: true });
  fs.writeFileSync(path.resolve('tmp/codex-search-diff-fix/browser-search.txt'), await page.locator('body').innerText());
});

test('live update, add and delete diffs display before the turn finishes and survive reload', async ({ page, context, request }) => {
  await signIn(request, context);
  await page.goto('/session/e2e-main');
  const composer = page.locator('textarea').last();
  await expect(composer).toBeVisible();
  await composer.fill('Verify live file diffs');
  await composer.press('Enter');
  for (const file of ['e2e-update.txt', 'e2e-added.txt', 'e2e-deleted.txt']) {
    const card = page.locator('[data-state="closed"]').filter({ hasText: file });
    await expect(page.getByText(file, { exact: true })).toHaveCount(1);
    await card.getByRole('button').first().click();
  }
  for (const text of ['before browser diff', 'after browser diff', 'added browser content', 'deleted browser content']) {
    await expect(page.getByText(text, { exact: true })).toBeVisible();
  }
  await expect(page.getByText('File diff fixture finished', { exact: true })).toHaveCount(0);
  fs.mkdirSync(path.resolve('tmp/codex-search-diff-fix'), { recursive: true });
  fs.writeFileSync(path.resolve('tmp/codex-search-diff-fix/browser-live-diff.txt'), await page.locator('body').innerText());
  const persisted = page.waitForResponse(async response => {
    if (!response.ok() || !response.url().includes('/api/providers/sessions/e2e-main/messages')) return false;
    const body = await response.json();
    return body.data?.messages?.some((row: { content?: string }) => row.content === 'File diff fixture finished');
  });
  await expect(page.getByText('File diff fixture finished', { exact: true })).toBeVisible();
  await persisted;
  // A reload clears the live rows and would hide a failed history merge.
  for (const file of ['e2e-update.txt', 'e2e-added.txt', 'e2e-deleted.txt']) {
    await expect(page.getByText(file, { exact: true })).toHaveCount(1);
  }
  await page.reload();
  await expect(page.getByText('File diff fixture finished', { exact: true })).toBeVisible();
  for (const file of ['e2e-update.txt', 'e2e-added.txt', 'e2e-deleted.txt']) {
    await expect(page.getByText(file, { exact: true })).toHaveCount(1);
    const closed = page.locator('[data-state="closed"]').filter({ hasText: file });
    if (await closed.count()) await closed.getByRole('button').first().click();
  }
  for (const text of ['before browser diff', 'after browser diff', 'added browser content', 'deleted browser content']) {
    await expect(page.getByText(text, { exact: true })).toBeVisible();
  }
});
