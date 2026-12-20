import { expect, test } from '@playwright/test';

for (const width of [390, 1440]) for (const fontSize of [16, 20]) {
  test(`comment surfaces avoid their selected text and composer at ${width}px with ${fontSize}px text`, async ({ page, context, request }) => {
    const credentials = { username: 'codex-e2e', password: 'local-browser-fixture-password' };
    let account = await (await request.post('/api/auth/login', { data: credentials })).json();
    if (!account.success) account = await (await request.post('/api/auth/register', { data: credentials })).json();
    expect(account.success).toBe(true);
    await request.post('/api/user/complete-onboarding', { headers: { Authorization: `Bearer ${account.token}` } });
    await context.addInitScript(token => localStorage.setItem('auth-token', token), account.token);
    await context.route('https://fonts.googleapis.com/**', route => route.fulfill({ contentType: 'text/css', body: '' }));
    await page.setViewportSize({ width, height: 1000 });
    await page.route('**/api/providers/sessions/e2e-main/messages*', route => route.fulfill({ json: { success: true, data: {
      messages: [{ id: 'comment-source', sessionId: 'e2e-main', provider: 'codex', role: 'assistant', kind: 'text',
        content: 'This selected sentence must remain unobstructed.', timestamp: '2026-12-20T00:00:00Z' }], total: 1, hasMore: false,
    } } }));
    await page.goto('/session/e2e-main');
    const prose = page.getByText('This selected sentence must remain unobstructed.', { exact: true });
    await expect(prose).toBeVisible();
    await page.evaluate(fontSize => { document.documentElement.style.fontSize = `${fontSize}px`; }, fontSize);
    await prose.evaluate(element => {
      const range = document.createRange(); range.selectNodeContents(element);
      window.getSelection()!.removeAllRanges(); window.getSelection()!.addRange(range);
      document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
    });
    await page.getByRole('button', { name: 'Add comment', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Add comment', exact: true });
    const checkPlacement = async () => {
      await expect(dialog).toBeVisible();
      const metrics = await dialog.evaluate(element => {
        const range = document.createRange(); range.selectNodeContents(document.querySelector('.assistant .prose [data-transcript-block]')!);
        const selected = range.getBoundingClientRect(); const box = element.getBoundingClientRect();
        const header = document.querySelector('.liquid-header')!.getBoundingClientRect();
        const composer = document.querySelector('.chat-composer-shell')!.getBoundingClientRect();
        return { overlaps: box.left < selected.right && box.right > selected.left && box.top < selected.bottom && box.bottom > selected.top,
          left: box.left, right: box.right, top: box.top, bottom: box.bottom, header: header.bottom, composer: composer.top };
      });
      expect(metrics.overlaps, JSON.stringify(metrics)).toBe(false);
      expect(metrics.left).toBeGreaterThanOrEqual(8);
      expect(metrics.right).toBeLessThanOrEqual(width - 8);
      expect(metrics.top).toBeGreaterThanOrEqual(metrics.header + 8);
      expect(metrics.bottom).toBeLessThanOrEqual(metrics.composer - 8);
    };
    await checkPlacement();
    const input = dialog.getByRole('textbox');
    await expect(input).toBeFocused();
    await input.fill('Keep this comment');
    // Resize actual content after mounting, as happens with larger fonts or wrapped labels.
    await input.evaluate(element => { element.style.height = '120px'; });
    await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    await expect.poll(async () => (await dialog.boundingBox())!.height).toBeGreaterThan(200);
    await checkPlacement();
    await page.screenshot({ path: `tmp/comment-placement-${width}-${fontSize}.png` });
    await input.press('Enter');
    await expect(dialog).toHaveCount(0);
    await page.getByRole('button', { name: 'Edit comment', exact: true }).click();
    await checkPlacement();
    await expect(dialog.getByRole('textbox')).toBeFocused();
    await page.getByRole('button', { name: 'Delete comment', exact: true }).click();
    await expect(dialog).toHaveCount(0);
  });
}
