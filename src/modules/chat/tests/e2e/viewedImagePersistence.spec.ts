import { randomUUID } from 'node:crypto';
import { appendFile, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { expect, test } from '@playwright/test';

test.use({ hasTouch: true });

type FixtureThread = { id: string; path: string; turns?: Array<{ id: string; status: string; items: Array<{ type: string; id: string; content?: Array<{ type: string; path: string }>; path?: string }> }> };

for (const width of [390, 1280]) test(`gallery navigates Codex records and repeated attachments without another persistent copy at ${width}px`, async ({ page, request, context }) => {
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
  const attachment = path.join(root, '.cloudcli', 'assets', 'gallery.svg');
  await mkdir(path.dirname(attachment), { recursive: true });
  await writeFile(attachment, saved.replace('Codex recorded image', 'User image'));
  const originalAssets = await readdir(path.join(root, '.cloudcli', 'assets')).catch(() => []);
  await mkdir(directory, { recursive: true });
  // The on-disk screenshot has already been overwritten. The native record
  // must win, including before the source file is deleted.
  await writeFile(source, saved.replace('width="320"', 'width="640"'));
  target.turns = [{ id: 'image-turn', status: 'completed', items: [
    { type: 'userMessage', id: randomUUID(), content: [{ type: 'localImage', path: attachment }, { type: 'localImage', path: attachment }] },
    // Place both copies beyond the initial lazy-render window on a narrow viewport.
    ...Array.from({ length: width === 390 ? 36 : 0 }, (_, i) => ({
      type: 'agentMessage', id: randomUUID(), text: `Step ${i} \n\n${'More content in this conversation. '.repeat(10)}`,
    })),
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
    const thumbnails = page.getByRole('button', { name: 'Expand gallery.svg', exact: true });
    if (width === 390) await expect(page.locator('[data-row-mounted="false"]').first()).toBeAttached();
    else await expect(thumbnails).toHaveCount(2);
    await image.click();
    await expect(page.getByRole('dialog', { name: '查看截图.svg' })).toBeVisible();
    const viewer = page.getByRole('dialog');
    const earlier = viewer.getByRole('button', { name: 'Previous image' });
    const later = viewer.getByRole('button', { name: 'Next image' });
    await expect(earlier).toBeEnabled();
    await expect(later).toBeDisabled();
    await expect(viewer.locator('.image-lightbox-pages')).not.toHaveText(/\d+\s*\/\s*\d+/);
    // Allow the opening transform to settle before sending physical touch coordinates.
    await page.waitForTimeout(500);
    const cdp = await context.newCDPSession(page);
    const swipe = async (direction: number) => {
      const x = width / 2;
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y: 450 }] });
      for (const delta of [25, 55, 90, 120]) {
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x + direction * delta, y: 450 }] });
      }
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    };
    const photoBounds = () => viewer.getByRole('img').evaluate(node => {
      const { x, y, width, height } = node.getBoundingClientRect();
      const dialog = node.closest('dialog')!;
      const shade = Number(getComputedStyle(dialog, '::before').opacity);
      const controls = Number(getComputedStyle(dialog.querySelector('.lg-modal-bar')!).opacity);
      const overflow = getComputedStyle(node.closest('.lg-modal-body')!).overflow;
      return { x, centerY: y + height / 2, width, height, shade, controls, overflow };
    });
    const dragVertically = async (distance: number, pause = 0, zoomed = false) => {
      const x = width / 2;
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y: 450 }] });
      const frames = [];
      for (const dy of [distance / 2, distance]) {
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: 450 + dy }] });
        // Chrome can acknowledge a CDP touch before dispatching the coalesced pointer move.
        if (!zoomed) await expect.poll(async () => Math.abs((await photoBounds()).centerY - 450)).toBeGreaterThan(Math.abs(dy) - 10);
        frames.push(await photoBounds());
      }
      if (pause) await page.waitForTimeout(pause);
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      return frames;
    };
    try {
      await viewer.getByRole('button', { name: 'Zoom in' }).tap();
      await swipe(1);
      await expect(later).toBeDisabled();
      if (width === 390) {
        await dragVertically(200, 0, true);
        await expect(viewer.locator('.image-lightbox-percentage')).toHaveText('150%');
      }
      await viewer.getByRole('button', { name: 'Fit image' }).tap();
      if (width === 390) {
        const origin = await photoBounds();
        const [, short] = await dragVertically(40, 130);
        expect(short.centerY).toBeGreaterThan(origin.centerY);
        await expect.poll(photoBounds).toEqual(origin);
        for (const distance of [-200, 200]) {
          const [middle, end] = await dragVertically(distance);
          for (const [before, after] of [[origin, middle], [middle, end]]) {
            expect(after.shade).toBeLessThan(before.shade);
            expect(after.controls).toBeLessThan(after.shade);
            expect(after.overflow).toBe('visible');
            expect(after.width).toBeLessThan(before.width);
            expect(after.height).toBeLessThan(before.height);
            expect((after.centerY - before.centerY) * Math.sign(distance)).toBeGreaterThan(0);
          }
          await expect(viewer).toHaveCount(0);
          await image.click();
          await expect.poll(photoBounds).toEqual(origin);
        }
        // Hold the earlier page open long enough to inspect the loading indicator.
        let release!: () => void;
        const hold = new Promise<void>(resolve => { release = resolve; });
        await page.route('**/api/providers/sessions/*/messages*', async route => {
          await hold;
          await route.continue();
        }, { times: 1 });
        try {
          await swipe(1);
          const spinner = earlier.locator('.lg-spinner');
          await expect(spinner).toBeVisible();
          expect(await spinner.evaluate(node => node.getBoundingClientRect().width)).toBeLessThanOrEqual(20);
          expect(await spinner.locator('span').first().evaluate(node => node.getBoundingClientRect().width)).toBeLessThan(12);
        } finally { release(); }
      } else await swipe(1);
      await expect(later).toBeEnabled();
      await expect(page.getByRole('dialog', { name: 'gallery.svg' })).toBeVisible();
      await swipe(-1);
      await expect(later).toBeDisabled();
      await expect(page.getByRole('dialog', { name: '查看截图.svg' })).toBeVisible();
      await viewer.getByRole('button', { name: 'Previous image' }).tap();
      await page.keyboard.press('ArrowLeft');
      await expect(viewer.getByRole('button', { name: 'Previous image' })).toBeDisabled();
      await page.keyboard.press('ArrowRight');
      await viewer.getByRole('button', { name: 'Locate in chat' }).tap();
      await expect(viewer).toHaveCount(0);
      await expect(thumbnails.nth(1)).toBeFocused();
      await expect(thumbnails.nth(1)).toBeInViewport();
    } finally { await cdp.detach(); }
    await image.click();
    // Glisse opens the native dialog in an effect. Escape belongs to the page until showModal runs.
    await expect(viewer).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog', { name: '查看截图.svg' })).toHaveCount(0);
    expect(await readdir(path.join(root, '.cloudcli', 'assets')).catch(() => [])).toEqual(originalAssets);
  } finally {
    const current = JSON.parse(await readFile(indexPath, 'utf8'));
    current[target.id].turns = originalTurns;
    await writeFile(indexPath, JSON.stringify(current));
    await appendFile(target.path, '\n');
    await rm(attachment, { force: true });
    await rm(directory, { recursive: true, force: true });
  }
});
