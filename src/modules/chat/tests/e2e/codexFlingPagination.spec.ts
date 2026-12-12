import { expect, test } from '@playwright/test';

test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 900 } });

for (const { longNewestPrompt, expireAffordance } of [
  { longNewestPrompt: false, expireAffordance: false }, { longNewestPrompt: false, expireAffordance: true },
  { longNewestPrompt: true, expireAffordance: false }, { longNewestPrompt: true, expireAffordance: true },
]) test(`released native fling hits the top before history commits${longNewestPrompt ? ' within a long user prompt' : ''}${expireAffordance ? ' after the load-all affordance expires' : ''}`, async ({ page, context, request }) => {
  const credentials = { username: 'codex-e2e', password: 'local-browser-fixture-password' };
  let account = await (await request.post('http://127.0.0.1:3088/api/auth/login', { data: credentials })).json();
  if (!account.success) account = await (await request.post('http://127.0.0.1:3088/api/auth/register', { data: credentials })).json();
  expect(account.success).toBe(true);
  await request.post('http://127.0.0.1:3088/api/user/complete-onboarding', { headers: { Authorization: `Bearer ${account.token}` } });
  await context.addInitScript(token => localStorage.setItem('auth-token', token), account.token);
  await page.route('https://fonts.googleapis.com/**', route => route.fulfill({ contentType: 'text/css', body: '' }));
  let releaseOlder!: () => void;
  const pending = new Promise<void>(resolve => { releaseOlder = resolve; });
  let olderStarted = false;
  const historyOffsets: number[] = [];
  await page.route('**/api/providers/sessions/e2e-main/messages*', async route => {
    const offset = Number(new URL(route.request().url()).searchParams.get('offset') ?? 0);
    historyOffsets.push(offset);
    const older = offset > 0;
    if (older) { olderStarted = true; await pending; }
    await route.fulfill({ json: { success: true, data: {
      messages: Array.from({ length: 20 }, (_, index) => {
        const number = older ? index : index + 20;
        const long = number === (longNewestPrompt ? 20 : 19);
        return { id: `fling-${number}`, sessionId: 'e2e-main', provider: 'codex', kind: 'text', role: long ? 'user' : 'assistant',
          content: long ? Array.from({ length: 100 }, (_, line) => `Prompt line ${line}: a detailed user instruction for the project, including source files and requirements.`).join('\n') : `Fling row ${number}\n\n${'A paragraph of history content.\n\n'.repeat(5)}`,
          timestamp: new Date(Date.UTC(2026, 11, 11, 0, 0, number)).toISOString() };
      }), total: 40, hasMore: !older,
    } } });
  });
  const cdp = await context.newCDPSession(page);
  try {
    await page.goto('/session/e2e-main');
    const pane = page.locator('.chat-messages-pane');
    await expect(page.getByText('Fling row 39', { exact: true })).toBeVisible();
    await pane.evaluate(element => {
      // Observe native post-release motion and its actual boundary stop before releasing the HTTP response.
      let released = false;
      const events: { kind: string; top: number }[] = [];
      const record = (kind: string) => {
        if (!released) return;
        events.push({ kind, top: element.scrollTop });
        element.setAttribute('data-native-fling', JSON.stringify(events));
      };
      element.addEventListener('touchend', () => { released = true; record('release'); });
      element.addEventListener('scroll', () => record('scroll'));
      element.addEventListener('scrollend', () => record('scrollend'));
      element.scrollTop = 290;
    });
    await expect(pane.locator('[data-message-ids*="fling-20"]')).toHaveAttribute('data-row-mounted', 'true');
    const timestamp = Date.now() / 1000;
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', timestamp, touchPoints: [{ x: 220, y: 260, id: 1 }] });
    // Explicit sample times establish release velocity independently of host scheduling and CDP round-trip delays.
    for (const [index, y] of [300, 340, 380, 420].entries()) {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', timestamp: timestamp + (index + 1) * 0.016,
        touchPoints: [{ x: 220, y, id: 1 }] });
    }
    const atRelease = await pane.evaluate(element => element.scrollTop);
    expect(atRelease).toBeGreaterThan(100);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', timestamp: timestamp + 0.08, touchPoints: [] });
    await expect.poll(() => pane.evaluate(element => element.scrollTop)).toBeLessThan(atRelease - 10);
    await expect.poll(() => olderStarted).toBe(true);
    await expect.poll(() => pane.evaluate(element => element.scrollTop)).toBe(0);
    await expect.poll(() => pane.evaluate(element => JSON.parse(element.getAttribute('data-native-fling') ?? '[]')
      .some((event: { kind: string; top: number }) => event.kind === 'scrollend' && event.top === 0))).toBe(true);
    const affordance = pane.getByRole('button', { name: /^Load all/ });
    await expect(affordance).toBeVisible();
    const originalRow = pane.locator('[data-message-ids*="fling-20"]');
    const beforeExpiration = await originalRow.evaluate(element => element.getBoundingClientRect().top
      - element.closest('.chat-messages-pane')!.getBoundingClientRect().top);
    if (expireAffordance) {
      await expect(affordance).toHaveCount(0);
      const afterExpiration = await originalRow.evaluate(element => element.getBoundingClientRect().top
        - element.closest('.chat-messages-pane')!.getBoundingClientRect().top);
      console.log(JSON.stringify({ longNewestPrompt, beforeExpiration, afterExpiration }));
      expect(Math.abs(afterExpiration - beforeExpiration)).toBeLessThanOrEqual(2);
    }
    const before = await originalRow.evaluate(element => {
      const container = element.closest('.chat-messages-pane')!;
      return { offset: element.getBoundingClientRect().top - container.getBoundingClientRect().top, top: container.scrollTop, height: container.scrollHeight };
    });
    const recording = originalRow.evaluate(async element => {
      const container = element.closest('.chat-messages-pane')!;
      const read = () => ({ offset: element.getBoundingClientRect().top - container.getBoundingClientRect().top, top: container.scrollTop, height: container.scrollHeight });
      const frames: ReturnType<typeof read>[] = [];
      // The application's observer is registered first; these samples include its compensation before paint.
      const observer = new ResizeObserver(() => { if (frames.length) frames[frames.length - 1] = read(); });
      observer.observe(container.querySelector('.chat-content-width')!);
      element.setAttribute('data-recording', 'true');
      for (let frame = 0; frame < 30; frame++) {
        await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
        frames.push(read());
      }
      observer.disconnect(); element.removeAttribute('data-recording'); return frames;
    });
    await expect(originalRow).toHaveAttribute('data-recording', 'true');
    releaseOlder();
    await expect(pane.locator('[data-message-ids]')).toHaveCount(40);
    const frames = await recording;
    const drift = Math.max(...frames.map(frame => Math.abs(frame.offset - before.offset)));
    console.log(JSON.stringify({ longNewestPrompt, expireAffordance, atRelease, before, drift, frames }));
    expect(drift).toBeLessThanOrEqual(2);
    expect(historyOffsets).toEqual([0, 20]);
    expect(await pane.locator('[data-message-ids]').evaluateAll(rows => new Set(rows.map(row => row.getAttribute('data-message-ids'))).size)).toBe(40);
  } finally {
    releaseOlder();
    await cdp.detach();
  }
});
