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
    let releaseOlder!: () => void;
    const olderReady = new Promise<void>(resolve => { releaseOlder = resolve; });
    let requestState: { released: boolean; ended: boolean; hasReadingText: boolean; top: number } | null = null;
    await page.route('**/api/providers/sessions/e2e-main/messages*', async route => {
      const offset = Number(new URL(route.request().url()).searchParams.get('offset') ?? 0);
      requests.push(offset);
      if (offset > 0) {
        await olderReady;
        requestState = await page.locator('.chat-messages-pane').evaluate(element => {
        return { released: element.dataset.released === 'true', ended: element.dataset.ended === 'true',
          hasReadingText: element.dataset.readingAnchor === 'true', top: element.scrollTop };
        });
      }
      // The history buffer may request before release; commit the response as native momentum begins.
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
      let pointer: { x: number; y: number } | null = null;
      let anchor: { glyph: Range; offset: number; top: number } | null = null;
      const capture = () => {
        if (!pointer) return;
        const caret = document.caretRangeFromPoint(pointer.x, pointer.y);
        const node = caret?.startContainer;
        if (!caret || node?.nodeType !== Node.TEXT_NODE || !element.contains(node)) return;
        const offset = Math.min(caret.startOffset, (node as Text).length - 1);
        if (offset < 0) return;
        const glyph = document.createRange(); glyph.setStart(node, offset); glyph.setEnd(node, offset + 1);
        anchor = { glyph, offset: glyph.getBoundingClientRect().top - element.getBoundingClientRect().top, top: element.scrollTop };
        element.dataset.readingAnchor = 'true';
      };
      for (const type of ['touchstart', 'touchmove'] as const) element.addEventListener(type, event => {
        const touch = (event as TouchEvent).touches[0];
        if (touch) { pointer = { x: touch.clientX, y: touch.clientY }; capture(); }
      });
      element.addEventListener('scroll', () => { if (!released) capture(); });
      element.addEventListener('touchend', () => { capture(); released = true; element.dataset.released = 'true'; });
      element.addEventListener('scrollend', () => { if (released) { ended = true; element.dataset.ended = 'true'; } });
      const samples: { target: number; actual: number; expected: number; drift: number }[] = [];
      const descriptor = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollTop')!;
      Object.defineProperty(element, 'scrollTop', { configurable: true, get: () => descriptor.get!.call(element), set: (target: number) => {
        const beforeTop = descriptor.get!.call(element) as number;
        descriptor.set!.call(element, target);
        if (!released || !anchor) return;
        const expected = anchor.offset + anchor.top - beforeTop;
        const actual = anchor.glyph.getBoundingClientRect().top - element.getBoundingClientRect().top;
        samples.push({ target, actual, expected, drift: Math.abs(actual - expected) });
        anchor = { ...anchor, offset: actual, top: element.scrollTop };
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
      releaseOlder();
      await expect(pane.locator('[data-message-ids]')).toHaveCount(40);
      const result = await pane.evaluate(element => ({ commit: JSON.parse(element.dataset.inertialCommit!),
        writes: JSON.parse(element.dataset.inertialWrites ?? '[]') as { drift: number }[] }));
      console.log(JSON.stringify({ viewport, atRelease, requestState, ...result }));
      expect(requestState).toMatchObject({ released: true, ended: false, hasReadingText: true });
      expect(result.commit).toEqual({ released: true, ended: false });
      expect(result.writes.length).toBeGreaterThan(0);
      expect(Math.max(...result.writes.map(sample => sample.drift))).toBeLessThanOrEqual(2);
      expect(requests).toEqual([0, 20]);
    } finally { await cdp.detach(); }
  });
}
