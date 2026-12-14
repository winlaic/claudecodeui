import fs from 'node:fs';
import path from 'node:path';

import { expect, test } from '@playwright/test';
import type { Locator } from '@playwright/test';

async function paste(input: Locator, text: string) {
  await input.evaluate((element, text) => {
    const clipboardData = new DataTransfer(); clipboardData.setData('text/plain', text);
    element.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
  }, text);
}

for (const width of [390, 820, 1440]) {
  test(`pasted text uses character counts, floating editing and complete Codex input at ${width}px`, async ({ page, context, request }) => {
    test.setTimeout(120_000);
    const credentials = { username: 'codex-e2e', password: 'local-browser-fixture-password' };
    let account = await (await request.post('http://127.0.0.1:3088/api/auth/login', { data: credentials })).json();
    if (!account.success) account = await (await request.post('http://127.0.0.1:3088/api/auth/register', { data: credentials })).json();
    expect(account.success).toBe(true);
    // Each viewport gets a fresh draft while using the fixture's single supported account.
    await request.delete('http://127.0.0.1:3088/api/user/drafts', { headers: { Authorization: `Bearer ${account.token}` }, data: { scope: 'e2e-main' } });
    await request.post('http://127.0.0.1:3088/api/user/complete-onboarding', { headers: { Authorization: `Bearer ${account.token}` } });
    await context.addInitScript(token => localStorage.setItem('auth-token', token), account.token);
    await page.setViewportSize({ width, height: 1000 });
    await page.route('https://fonts.googleapis.com/**', route => route.fulfill({ contentType: 'text/css', body: '' }));
    await page.goto('/session/e2e-main', { waitUntil: 'domcontentloaded', timeout: 120_000 });
    const input = page.locator('[data-slot="composer-text-input"]');
    const tags = page.locator('.composer-paste-tag');
    await expect(input).toBeVisible();
    await paste(input, 'a'.repeat(511) + '😀');
    await expect(input).toHaveText('a'.repeat(511) + '😀');
    await expect(tags).toHaveCount(0);
    await input.fill('');
    await expect(page.getByRole('button', { name: 'Send', exact: true })).toBeDisabled();
    await paste(input, 'a'.repeat(512) + '😀');
    await expect(tags).toHaveCount(1);
    await expect(tags.first()).toContainText('513 characters');
    await input.fill('');
    await expect(tags).toHaveCount(0);
    const typed = 'typed '.repeat(100);
    await input.fill(typed);
    await expect(tags).toHaveCount(0);
    await expect(input).toHaveText(typed);
    await input.fill('');
    const python = Array.from({ length: 30 }, (_, index) => `    def sample_${index}():\n        value = "  spaces  "  \n\t\treturn value\n\n`).join('');
    await paste(input, python);
    await expect(tags).toHaveCount(1);
    await expect(tags.first()).toContainText(`${[...python].length} characters`);
    await expect.poll(() => page.evaluate(text => Object.values(JSON.parse(localStorage.getItem('chat-drafts') ?? '{}') as Record<string, { text: string }>).some(draft => draft.text === text), python)).toBe(true);
    await expect.poll(async () => {
      const result = await (await request.get('http://127.0.0.1:3088/api/user/drafts', { headers: { Authorization: `Bearer ${account.token}` } })).json();
      return result.drafts?.some((draft: { text: string }) => draft.text === python);
    }).toBe(true);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(tags).toHaveCount(1);
    const frame = page.locator('[data-slot="prompt-input-editor"]');
    const beforeHeight = await frame.evaluate(element => element.getBoundingClientRect().height);
    await tags.first().click();
    const dialog = page.getByRole('dialog', { name: 'Edit pasted text', exact: true });
    await expect(dialog).toBeVisible();
    const bounds = await dialog.evaluate(element => { const r = element.getBoundingClientRect(); const s = getComputedStyle(element); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, blur: s.backdropFilter }; });
    expect(bounds.left).toBeGreaterThanOrEqual(0); expect(bounds.right).toBeLessThanOrEqual(width);
    expect(bounds.top).toBeGreaterThanOrEqual(0); expect(bounds.bottom).toBeLessThanOrEqual(1000);
    expect(bounds.blur).toContain('blur(28px)');
    expect(await frame.evaluate(element => element.getBoundingClientRect().height)).toBe(beforeHeight);
    const edited = `${python}    # edited without changing indentation  \n`;
    await dialog.getByRole('textbox', { name: 'Pasted text content' }).fill(edited);
    await expect(tags.first()).toContainText(`${[...edited].length} characters`);
    await dialog.getByRole('button', { name: 'Close paste editor', exact: true }).click();
    await expect(dialog).toHaveCount(0);
    expect(await frame.evaluate(element => element.getBoundingClientRect().height)).toBe(beforeHeight);
    const { root } = JSON.parse(fs.readFileSync(path.resolve('tmp/codex-e2e/current.json'), 'utf8'));
    const countRequests = () => fs.readFileSync(path.join(root, 'rpc.jsonl'), 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line))
      .filter(call => call.method === 'turn/start' && call.params.input?.some((input: { type: string; text: string }) => input.type === 'text' && input.text === edited)).length;
    const beforeCount = countRequests();
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    await expect.poll(countRequests).toBe(beforeCount + 1);
    await expect(tags).toHaveCount(0);
    // The provider fixture holds normal turns for 30 seconds; stop this turn so the next viewport starts idle.
    await page.getByRole('button', { name: 'Stop', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Send', exact: true })).toBeDisabled();
    console.log(JSON.stringify({ event: 'integrated-pasted-text-verified', width, characters: [...edited].length, beforeHeight, bounds, exactCodexInput: true }));
  });
}

test.describe('touch composer while Codex is running', () => {
  test.use({ hasTouch: true, isMobile: true, colorScheme: 'dark', viewport: { width: 820, height: 1000 } });

  test('floating paste editing keeps Enter and Escape local and steers the complete text once', async ({ page, context, request }) => {
    test.setTimeout(120_000);
    const credentials = { username: 'codex-e2e', password: 'local-browser-fixture-password' };
    let account = await (await request.post('http://127.0.0.1:3088/api/auth/login', { data: credentials })).json();
    if (!account.success) account = await (await request.post('http://127.0.0.1:3088/api/auth/register', { data: credentials })).json();
    expect(account.success).toBe(true);
    await request.post('http://127.0.0.1:3088/api/user/complete-onboarding', { headers: { Authorization: `Bearer ${account.token}` } });
    await request.delete('http://127.0.0.1:3088/api/user/drafts', { headers: { Authorization: `Bearer ${account.token}` }, data: { scope: 'e2e-main' } });
    await context.addInitScript(token => {
      localStorage.setItem('auth-token', token);
    }, account.token);
    await page.route('https://fonts.googleapis.com/**', route => route.fulfill({ contentType: 'text/css', body: '' }));
    await page.goto('/session/e2e-main', { waitUntil: 'domcontentloaded' });
    const input = page.locator('[data-slot="composer-text-input"]');
    await expect(input).toBeVisible();
    await expect.poll(() => page.evaluate(() => document.documentElement.classList.contains('dark'))).toBe(true);
    const { root } = JSON.parse(fs.readFileSync(path.resolve('tmp/codex-e2e/current.json'), 'utf8'));
    const calls = () => fs.readFileSync(path.join(root, 'rpc.jsonl'), 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line));
    const initialStarts = calls().filter(call => call.method === 'turn/start').length;
    await input.fill('Verify live file diffs');
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    await expect(page.locator('.composer-run-glow')).toHaveAttribute('data-active', 'true');
    // The optimistic glow can precede the provider RPC; exclude that initial
    // send before checking whether bubble keyboard events submit anything.
    await expect.poll(() => calls().filter(call => call.method === 'turn/start').length).toBe(initialStarts + 1);
    const before = calls().length;
    const text = '    if ready:\n\t\trun()  \n\n'.repeat(30);
    await paste(input, text);
    const tag = page.locator('.composer-paste-tag');
    await expect(tag).toHaveCount(1);
    await tag.tap();
    const dialog = page.getByRole('dialog', { name: 'Edit pasted text', exact: true });
    await expect(dialog).toBeVisible();
    const editor = dialog.getByRole('textbox', { name: 'Pasted text content' });
    await editor.fill(text);
    await editor.press('Control+End');
    await editor.press('Enter');
    const edited = `${text}\n`;
    await expect(tag).toContainText(`${[...edited].length} characters`);
    await expect(dialog).toBeVisible();
    expect(calls().slice(before).some(call => ['turn/start', 'turn/steer', 'turn/interrupt'].includes(call.method))).toBe(false);
    await editor.press('Escape');
    await expect(dialog).toHaveCount(0);
    expect(calls().slice(before).some(call => call.method === 'turn/interrupt')).toBe(false);
    await page.getByRole('button', { name: 'Steer', exact: true }).tap();
    const deliveries = () => calls().slice(before).filter(call => ['turn/start', 'turn/steer'].includes(call.method));
    await expect.poll(() => deliveries().length).toBe(1);
    expect(deliveries()[0].method).toBe('turn/steer');
    expect(deliveries()[0].params.input[0].text).toBe(edited);
    await expect(tag).toHaveCount(0);
    await page.getByRole('button', { name: 'Stop', exact: true }).tap();
    await expect(page.getByRole('button', { name: 'Send', exact: true })).toBeDisabled();
    console.log(JSON.stringify({ event: 'touch-pasted-steer-verified', characters: [...edited].length, exactCodexInput: true, deliveries: deliveries().length }));
  });
});
