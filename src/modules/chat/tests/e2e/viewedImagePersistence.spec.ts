import { randomUUID } from 'node:crypto';
import { appendFile, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, test } from '@playwright/test';

type FixtureThread = { id: string; path: string; turns?: Array<{ id: string; status: string; items: Array<{ type: string; id: string; path?: string }> }> };

for (const width of [390, 1280]) test(`Codex records display viewed images without another persistent copy at ${width}px`, async ({ page, request, context }) => {
  const { root } = JSON.parse(await readFile('tmp/codex-e2e/current.json', 'utf8')) as { root: string };
  const indexPath = path.join(root, 'thread-index.json');
  const index = JSON.parse(await readFile(indexPath, 'utf8')) as Record<string, FixtureThread>;
  const target = Object.values(index).find(entry => entry.turns?.some(turn => turn.items.some(item => item.id === 'search-user-id')))!;
  expect(target).toBeDefined();
  const originalTurns = target.turns;
  const directory = path.join(root, 'temporary screenshots');
  const source = path.join(directory, '查看截图.svg');
  const saved = '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="160"><rect width="320" height="160" fill="#dbe5ef"/><text x="24" y="88" font-family="sans-serif" fill="#334155">Codex recorded image</text></svg>';
  const itemId = randomUUID();
  const callId = randomUUID();
  const originalAssets = await readdir(path.join(root, '.cloudcli', 'assets')).catch(() => []);
  await mkdir(directory, { recursive: true });
  // The on-disk screenshot has already been overwritten. The native record
  // must win, including before the source file is deleted.
  await writeFile(source, saved.replace('width="320"', 'width="640"'));
  target.turns = [{ id: 'image-turn', status: 'completed', items: [
    { type: 'imageView', id: itemId, path: pathToFileURL(source).href },
    { type: 'imageView', id: randomUUID(), path: pathToFileURL(path.join(directory, 'missing.png')).href },
  ] }];
  await writeFile(indexPath, JSON.stringify(index));
  await appendFile(target.path, '\n' + [
    { type: 'response_item', payload: { type: 'custom_tool_call', call_id: callId } },
    { type: 'event_msg', payload: { type: 'item_completed', turn_id: 'image-turn', item: { type: 'ImageView', id: itemId, path: pathToFileURL(source).href } } },
    { type: 'response_item', payload: { type: 'custom_tool_call_output', call_id: callId, output: [{ type: 'input_image', image_url: `data:image/svg+xml;base64,${Buffer.from(saved).toString('base64')}` }] } },
  ].map(row => JSON.stringify(row)).join('\n') + '\n');
  try {
    const credentials = { username: 'codex-e2e', password: 'local-browser-fixture-password' };
    let account = await (await request.post('/api/auth/login', { data: credentials })).json();
    if (!account.success) account = await (await request.post('/api/auth/register', { data: credentials })).json();
    expect(account.success).toBe(true);
    await request.post('/api/user/complete-onboarding', { headers: { Authorization: `Bearer ${account.token}` } });
    await context.addInitScript(token => localStorage.setItem('auth-token', token), account.token);
    await page.setViewportSize({ width, height: 900 });
    await page.route('https://fonts.googleapis.com/**', route => route.fulfill({ contentType: 'text/css', body: '' }));
    await page.goto('/session/e2e-search-typed');
    const image = page.getByRole('img', { name: '查看截图.svg', exact: true });
    await expect(image).toBeVisible();
    await expect.poll(() => image.evaluate(element => (element as HTMLImageElement).naturalWidth)).toBe(320);
    await expect(page.getByText('Image unavailable; the source file may have been removed.', { exact: true })).toBeVisible();
    await rm(source);
    // Force a fresh native page read after deleting the source screenshot.
    await appendFile(target.path, '\n');
    await page.reload();
    await expect(image).toBeVisible();
    await expect.poll(() => image.evaluate(element => (element as HTMLImageElement).naturalWidth)).toBe(320);
    await image.click();
    await expect(page.getByRole('dialog', { name: '查看截图.svg' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog', { name: '查看截图.svg' })).toHaveCount(0);
    expect(await readdir(path.join(root, '.cloudcli', 'assets')).catch(() => [])).toEqual(originalAssets);
  } finally {
    const current = JSON.parse(await readFile(indexPath, 'utf8'));
    current[target.id].turns = originalTurns;
    await writeFile(indexPath, JSON.stringify(current));
    await appendFile(target.path, '\n');
    await rm(directory, { recursive: true, force: true });
  }
});
