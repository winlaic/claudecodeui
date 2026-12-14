import { expect, test } from '@playwright/test';

test.use({ hasTouch: true, isMobile: true });

for (const viewport of [{ width: 390, height: 900 }, { width: 820, height: 1180 }]) {
  test(`early history commits while native momentum continues at ${viewport.width}px`, async ({ page, request, context }) => {
    const credentials = { username: 'codex-e2e', password: 'local-browser-fixture-password' };
    let account = await (await request.post('http://127.0.0.1:3088/api/auth/login', { data: credentials })).json();
    if (!account.success) account = await (await request.post('http://127.0.0.1:3088/api/auth/register', { data: credentials })).json();
    expect(account.success).toBe(true);
    await request.post('http://127.0.0.1:3088/api/user/complete-onboarding', { headers: { Authorization: `Bearer ${account.token}` } });
    await context.addInitScript(token => localStorage.setItem('auth-token', token), account.token);
    await page.setViewportSize(viewport);
    await page.route('https://fonts.googleapis.com/**', route => route.fulfill({ contentType: 'text/css', body: '' }));
    let releaseOlder!: () => void;
    let started!: () => void;
    const pending = new Promise<void>(resolve => { releaseOlder = resolve; });
    const olderStarted = new Promise<void>(resolve => { started = resolve; });
    const reads: number[] = [];
    let requestGeometry: { top: number; released: boolean } | null = null;
    await page.route('**/api/providers/sessions/e2e-main/messages*', async route => {
      const older = new URL(route.request().url()).searchParams.has('cursor');
      reads.push(older ? 1 : 0);
      if (older) {
        requestGeometry = await page.locator('.chat-messages-pane').evaluate(element => ({
          top: element.scrollTop, released: element.getAttribute('data-fling-released') === 'true',
        }));
        started(); await pending;
      }
      await route.fulfill({ json: { success: true, data: {
        messages: Array.from({ length: 20 }, (_, row) => {
          const id = older ? row : row + 20;
          return { id: `buffered-fling-${id}`, sessionId: 'e2e-main', provider: 'codex', kind: 'text', role: 'assistant',
            content: `Buffered fling row ${id}\n\n${'Historical paragraph for native momentum.\n\n'.repeat(5)}`,
            timestamp: new Date(Date.UTC(2026, 11, 13, 0, 0, id)).toISOString() };
        }), totalKnown: false, hasMore: !older, cursor: older ? null : 'buffered-fling-older', historyVersion: 0,
      } } });
    });
    await page.goto('/session/e2e-main');
    const pane = page.locator('.chat-messages-pane');
    await expect(pane.locator('[data-message-ids]')).toHaveCount(20);
    await expect.poll(() => pane.evaluate(element => element.scrollHeight - element.clientHeight - element.scrollTop)).toBeLessThanOrEqual(2);
    const readingHeight = await pane.evaluate(element => element.clientHeight
      - (Number.parseFloat(getComputedStyle(element).scrollPaddingTop) || 0)
      - (Number.parseFloat(getComputedStyle(element).scrollPaddingBottom) || 0));
    await pane.evaluate((element, height) => {
      element.setAttribute('data-fling-released', 'false');
      element.addEventListener('touchend', () => element.setAttribute('data-fling-released', 'true'));
      element.scrollTop = height * 2 + 280;
    }, readingHeight);
    const bounds = (await pane.boundingBox())!;
    const cdp = await context.newCDPSession(page);
    try {
      const x = bounds.x + bounds.width / 2;
      const y = bounds.y + bounds.height * 0.2;
      const timestamp = Date.now() / 1000;
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', timestamp, touchPoints: [{ x, y, id: 1 }] });
      for (let step = 1; step <= 4; step++) await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchMove', timestamp: timestamp + step * 0.016, touchPoints: [{ x, y: y + step * 40, id: 1 }],
      });
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', timestamp: timestamp + 0.08, touchPoints: [] });
      await olderStarted;
      expect(requestGeometry!.released).toBe(true);
      expect(requestGeometry!.top).toBeGreaterThan(100);
      const recording = pane.evaluate(async element => {
        const samples = [];
        element.setAttribute('data-fling-recording', 'true');
        for (let frame = 0; frame < 40; frame++) {
          await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
          const row = element.querySelector('[data-message-ids*="buffered-fling-20"]')!;
          samples.push({ top: element.scrollTop, count: element.querySelectorAll('[data-message-ids]').length,
            originalOffset: row.getBoundingClientRect().top - element.getBoundingClientRect().top });
        }
        return samples;
      });
      await expect(pane).toHaveAttribute('data-fling-recording', 'true');
      releaseOlder();
      await expect(pane.locator('[data-message-ids]')).toHaveCount(40);
      const samples = await recording;
      const afterCommit = samples.filter(sample => sample.count === 40);
      console.log(JSON.stringify({ event: 'buffered-native-fling', viewport, requestGeometry, reads, samples }));
      expect(afterCommit.length).toBeGreaterThan(2);
      // Remaining native momentum must still move the original content after the history commit.
      expect(Math.max(...afterCommit.map(sample => sample.originalOffset)) - afterCommit[0].originalOffset).toBeGreaterThan(10);
      expect(reads).toEqual([0, 1]);
    } finally { releaseOlder(); await cdp.detach(); }
  });
}
