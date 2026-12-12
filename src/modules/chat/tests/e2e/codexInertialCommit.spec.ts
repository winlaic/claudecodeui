import { expect, test } from '@playwright/test';

test.use({ hasTouch: true, isMobile: true });

for (const viewport of [{ width: 390, height: 900 }, { width: 768, height: 1024 }]) {
  test(`history commits during released native momentum at ${viewport.width}x${viewport.height}`, async ({ page, context, request }) => {
    const credentials = { username: 'codex-e2e', password: 'local-browser-fixture-password' };
    let account = await (await request.post('http://127.0.0.1:3088/api/auth/login', { data: credentials })).json();
    if (!account.success) account = await (await request.post('http://127.0.0.1:3088/api/auth/register', { data: credentials })).json();
    expect(account.success).toBe(true);
    await request.post('http://127.0.0.1:3088/api/user/complete-onboarding', { headers: { Authorization: `Bearer ${account.token}` } });
    await context.addInitScript(token => localStorage.setItem('auth-token', token), account.token);
    await page.route('https://fonts.googleapis.com/**', route => route.fulfill({ contentType: 'text/css', body: '' }));
    await page.setViewportSize(viewport);
    const requests: number[] = [];
    let requestState: { released: boolean; ended: boolean; textOffset?: number; top: number } | null = null;
    await page.route('**/api/providers/sessions/e2e-main/messages*', async route => {
      const offset = Number(new URL(route.request().url()).searchParams.get('offset') ?? 0);
      requests.push(offset);
      if (offset > 0) requestState = await page.locator('.chat-messages-pane').evaluate(element => {
        const key = Object.keys(sessionStorage).find(key => key.startsWith('cloudcli:transcript-reading:') && key.endsWith(':e2e-main'));
        const anchor = key ? JSON.parse(sessionStorage.getItem(key)!) : null;
        return { released: element.dataset.released === 'true', ended: element.dataset.ended === 'true',
          textOffset: anchor?.textOffset, top: element.scrollTop };
      });
      // No paused response: this exercises the commit before native momentum finishes.
      await route.fulfill({ json: { success: true, data: {
        messages: Array.from({ length: 20 }, (_, index) => {
          const number = offset > 0 ? index : index + 20;
          return { id: `inertial-${number}`, sessionId: 'e2e-main', provider: 'codex', kind: 'text', role: 'assistant',
            content: number === 20 ? Array.from({ length: 300 }, (_, line) => `Native prompt line ${line}: preserve the text the reader grabbed.`).join('\n')
              : `Native history row ${number}\n\n${'Earlier conversation content.\n\n'.repeat(4)}`,
            timestamp: new Date(Date.UTC(2026, 11, 11, 0, 0, number)).toISOString() };
        }), total: 40, hasMore: offset === 0,
      } } });
    });
    await page.goto('/session/e2e-main');
    const pane = page.locator('.chat-messages-pane');
    await expect(page.getByText('Native history row 39', { exact: true })).toBeVisible();
    await page.waitForTimeout(300); // Initial session completion must precede the native gesture.
    await pane.evaluate(element => {
      let released = false; let ended = false;
      element.addEventListener('touchend', () => { released = true; element.dataset.released = 'true'; });
      element.addEventListener('scrollend', () => { if (released) { ended = true; element.dataset.ended = 'true'; } });
      const samples: { target: number; actual: number; expected: number; drift: number }[] = [];
      const descriptor = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollTop')!;
      Object.defineProperty(element, 'scrollTop', { configurable: true, get: () => descriptor.get!.call(element), set: (target: number) => {
        descriptor.set!.call(element, target);
        if (!released) return;
        const key = Object.keys(sessionStorage).find(key => key.startsWith('cloudcli:transcript-reading:') && key.endsWith(':e2e-main'));
        const anchor = key ? JSON.parse(sessionStorage.getItem(key)!) : null;
        if (anchor?.textOffset === undefined || anchor.isAtBottom) return;
        const row = Array.from(element.querySelectorAll<HTMLElement>('[data-message-ids]')).find(row => JSON.parse(row.dataset.messageIds!).includes(anchor.messageId));
        const block = anchor.blockIndex === null ? row : row?.querySelectorAll('[data-transcript-block],p,pre,li,table,blockquote,h1,h2,h3,h4,h5,h6,img')[anchor.blockIndex];
        if (!block) return;
        const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT); let remaining = anchor.textOffset;
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
          if (remaining < (node as Text).length) {
            const glyph = document.createRange(); glyph.setStart(node, remaining); glyph.setEnd(node, remaining + 1);
            const rect = Array.from(glyph.getClientRects()).find(rect => rect.width > 0 && rect.height > 0);
            if (rect) { const actual = rect.top - element.getBoundingClientRect().top;
              samples.push({ target, actual, expected: anchor.offset, drift: Math.abs(actual - anchor.offset) }); }
            break;
          }
          remaining -= (node as Text).length;
        }
        element.dataset.inertialWrites = JSON.stringify(samples);
      } });
      const observer = new MutationObserver(() => {
        if (element.querySelectorAll('[data-message-ids]').length === 40) {
          element.dataset.inertialCommit = JSON.stringify({ released, ended }); observer.disconnect();
        }
      });
      observer.observe(element, { childList: true, subtree: true });
      element.scrollTop = 290;
    });
    const bounds = (await pane.boundingBox())!;
    const cdp = await context.newCDPSession(page);
    try {
      const x = bounds.x + bounds.width * 0.55; const y = bounds.y + 170;
      const timestamp = Date.now() / 1000;
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', timestamp, touchPoints: [{ x, y, id: 1 }] });
      for (let move = 1; move <= 4; move++) await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchMove', timestamp: timestamp + move * 0.016, touchPoints: [{ x, y: y + move * 40, id: 1 }],
      });
      const atRelease = await pane.evaluate(element => element.scrollTop);
      expect(atRelease).toBeGreaterThan(100);
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', timestamp: timestamp + 0.08, touchPoints: [] });
      await expect(pane.locator('[data-message-ids]')).toHaveCount(40);
      const result = await pane.evaluate(element => ({ commit: JSON.parse(element.dataset.inertialCommit!),
        writes: JSON.parse(element.dataset.inertialWrites ?? '[]') as { drift: number }[] }));
      console.log(JSON.stringify({ viewport, atRelease, requestState, ...result }));
      expect(requestState).toMatchObject({ released: true, ended: false, textOffset: expect.any(Number) });
      expect(result.commit).toEqual({ released: true, ended: false });
      expect(result.writes.length).toBeGreaterThan(0);
      expect(Math.max(...result.writes.map(sample => sample.drift))).toBeLessThanOrEqual(2);
      expect(requests).toEqual([0, 20]);
    } finally { await cdp.detach(); }
  });
}
