import { expect, test } from '@playwright/test';

// Semantic marker coordinates remain meaningful when a long Markdown message reflows or becomes a lazy placeholder.
type PromptMeasure = { offset: number | null; width: number | null; rowOffset: number; rowHeight: number; mounted: boolean; messageCount: number };
type PromptTestWindow = typeof window & { measurePromptLine: (row: Element, line: number) => PromptMeasure };

test.use({ hasTouch: true, isMobile: true });

for (const scenario of [
  { width: 768, height: 1024, lines: 300, line: 0 },
  { width: 768, height: 1024, lines: 300, line: 150 },
  { width: 768, height: 1024, lines: 300, line: 280 },
  { width: 800, height: 1280, lines: 600, line: 0 },
  { width: 800, height: 1280, lines: 600, line: 300 },
  { width: 800, height: 1280, lines: 600, line: 580 },
  { width: 1024, height: 1366, lines: 300, line: 150 },
  { width: 1024, height: 1366, lines: 600, line: 560 },
  { width: 768, height: 1024, lines: 300, line: 150, page: 2 },
  { width: 768, height: 1024, lines: 300, line: 280, page: 3 },
  { width: 800, height: 1280, lines: 600, line: 300, page: 2 },
  { width: 800, height: 1280, lines: 600, line: 580, page: 3 },
]) test(`${scenario.lines}-line prompt retains line ${scenario.line} through page ${scenario.page ?? 1} at ${scenario.width}x${scenario.height}`, async ({ page, context, request }) => {
  const credentials = { username: 'codex-e2e', password: 'local-browser-fixture-password' };
  let account = await (await request.post('http://127.0.0.1:3088/api/auth/login', { data: credentials })).json();
  if (!account.success) account = await (await request.post('http://127.0.0.1:3088/api/auth/register', { data: credentials })).json();
  expect(account.success).toBe(true);
  await request.post('http://127.0.0.1:3088/api/user/complete-onboarding', { headers: { Authorization: `Bearer ${account.token}` } });
  await context.addInitScript(token => localStorage.setItem('auth-token', token), account.token);
  await context.addInitScript(() => {
    (window as PromptTestWindow).measurePromptLine = (row, line) => {
      const pane = row.closest('.chat-messages-pane')!;
      const viewportTop = pane.getBoundingClientRect().top;
      const rowBox = row.getBoundingClientRect();
      const base = { rowOffset: rowBox.top - viewportTop, rowHeight: rowBox.height, mounted: row.getAttribute('data-row-mounted') !== 'false',
        messageCount: pane.querySelectorAll('[data-message-ids]').length };
      const marker = `Prompt line ${line}:`;
      const start = (row.textContent ?? '').indexOf(marker);
      if (start < 0) return { ...base, offset: null, width: null };
      let remaining = start + 'Prompt '.length;
      const walker = document.createTreeWalker(row, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const text = node as Text;
        if (remaining < text.length) {
          const range = document.createRange(); range.setStart(text, remaining); range.setEnd(text, remaining + 1);
          const glyph = Array.from(range.getClientRects()).find(rect => rect.width > 0 && rect.height > 0);
          const block = text.parentElement?.closest('[data-transcript-block]');
          return { ...base, offset: glyph ? glyph.top - viewportTop : null, width: block?.getBoundingClientRect().width ?? null };
        }
        remaining -= text.length;
      }
      return { ...base, offset: null, width: null };
    };
  });
  await page.setViewportSize({ width: scenario.width, height: scenario.height });
  await page.route('https://fonts.googleapis.com/**', route => route.fulfill({ contentType: 'text/css', body: '' }));
  let releaseOlder!: () => void;
  const pending = new Promise<void>(resolve => { releaseOlder = resolve; });
  let olderStarted = false;
  const targetPage = scenario.page ?? 1;
  const expectedMessageCount = (targetPage + 1) * 20;
  const historyOffsets: number[] = [];
  await page.route('**/api/providers/sessions/e2e-main/messages*', async route => {
    const offset = Number(new URL(route.request().url()).searchParams.get('offset') ?? 0);
    historyOffsets.push(offset);
    if (offset === targetPage * 20) { olderStarted = true; await pending; }
    await route.fulfill({ json: { success: true, data: {
      messages: Array.from({ length: 20 }, (_, index) => {
        const number = targetPage * 20 - offset + index;
        const prompt = Array.from({ length: scenario.lines }, (_, line) =>
          `Prompt line ${line}: ${'Review implementation details and preserve the current reading position. '.repeat(1 + line % 4)}`).join('\n');
        return { id: `long-prompt-${number}`, sessionId: 'e2e-main', provider: 'codex', kind: 'text',
          role: number === 19 || number === 20 ? 'user' : 'assistant',
          content: `Long prompt row ${number}\n\n${number === 20 ? prompt : 'Earlier history and conversation content.\n\n'.repeat(5)}`,
          timestamp: new Date(Date.UTC(2026, 11, 11, 0, 0, number)).toISOString() };
      }), total: expectedMessageCount, hasMore: offset < targetPage * 20,
    } } });
  });
  const cdp = await context.newCDPSession(page);
  try {
    await page.goto('/session/e2e-main');
    const pane = page.locator('.chat-messages-pane');
    const settleNativeScroll = () => pane.evaluate(async element => {
      let previous = element.scrollTop; let stable = 0;
      for (let frame = 0; frame < 120; frame++) {
        await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
        stable = Math.abs(element.scrollTop - previous) < 0.5 ? stable + 1 : 0; previous = element.scrollTop;
        if (stable >= 4) return;
      }
      throw new Error('Native scrolling did not settle');
    });
    const prepareGesture = async () => {
      await pane.evaluate(element => { element.scrollTop = 600; });
      // Let lazy content and early buffer updates settle before preparing another native gesture.
      await settleNativeScroll();
      await pane.evaluate(element => { element.scrollTop = 600; });
      await settleNativeScroll();
    };
    const flingUp = async () => {
      const bounds = (await pane.boundingBox())!;
      const drag = Math.min(bounds.height * 0.72, 300);
      const startY = bounds.y + bounds.height * 0.18;
      const timestamp = Date.now() / 1000;
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', timestamp, touchPoints: [{ x: bounds.x + bounds.width / 2, y: startY, id: 1 }] });
      for (let index = 1; index <= 3; index++) {
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', timestamp: timestamp + index * 0.016,
          touchPoints: [{ x: bounds.x + bounds.width / 2, y: startY + drag * index / 3, id: 1 }] });
      }
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', timestamp: timestamp + 0.064, touchPoints: [] });
    };

    await expect(page.getByText(`Long prompt row ${expectedMessageCount - 1}`, { exact: true })).toBeVisible({ timeout: 15_000 });
    // Load preceding pages through actual upward gestures before measuring the target boundary.
    for (let earlierPage = 1; earlierPage < targetPage; earlierPage++) {
      if (olderStarted) break;
      await prepareGesture();
      await flingUp();
      // Early buffering can start the following page before the preceding one is inspected.
      await expect.poll(() => pane.locator('[data-message-ids]').count()).toBeGreaterThanOrEqual((earlierPage + 1) * 20);
      if (!olderStarted) await expect(page.getByText('Loading older messages...', { exact: true })).toHaveCount(0);
      await settleNativeScroll();
    }
    if (!olderStarted) { await prepareGesture(); await flingUp(); }
    await settleNativeScroll();
    await expect.poll(() => olderStarted).toBe(true);
    await expect(page.getByText('Loading older messages...', { exact: true })).toBeVisible();
    await settleNativeScroll();
    const row = pane.locator('[data-message-ids*="long-prompt-20"]');
    await row.evaluate(element => {
      const pane = element.closest('.chat-messages-pane')!;
      pane.scrollTop += element.getBoundingClientRect().top - pane.getBoundingClientRect().top
        - (Number.parseFloat(getComputedStyle(pane).scrollPaddingTop) || 0);
    });
    await expect(row).toHaveAttribute('data-row-mounted', 'true');
    // Position the reader during the paused request; this is test setup, not a simulation of inertial movement.
    await row.evaluate((element, line) => {
      const pane = element.closest('.chat-messages-pane')!;
      const measure = (window as PromptTestWindow).measurePromptLine(element, line);
      if (measure.offset === null) throw new Error('The requested prompt marker is not rendered');
      pane.scrollTop += measure.offset - pane.clientHeight * 0.4;
    }, scenario.line);
    await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    const before = await row.evaluate((element, line) => (window as PromptTestWindow).measurePromptLine(element, line), scenario.line);
    expect(before.offset).not.toBeNull();
    expect(before.offset!).toBeGreaterThanOrEqual(0);
    expect(before.offset!).toBeLessThan(await pane.evaluate(element => element.clientHeight));
    const recording = row.evaluate(async (element, line) => {
      const pane = element.closest('.chat-messages-pane')!;
      const frames: PromptMeasure[] = [];
      const read = () => (window as PromptTestWindow).measurePromptLine(element, line);
      const observer = new ResizeObserver(() => { if (frames.length) frames[frames.length - 1] = read(); });
      observer.observe(pane.querySelector('.chat-content-width')!);
      element.setAttribute('data-recording', 'true');
      for (let frame = 0; frame < 30; frame++) {
        await new Promise<void>(resolve => requestAnimationFrame(() => resolve())); frames.push(read());
      }
      observer.disconnect(); element.removeAttribute('data-recording'); return frames;
    }, scenario.line);
    await expect(row).toHaveAttribute('data-recording', 'true');
    releaseOlder();
    await expect(pane.locator('[data-message-ids]')).toHaveCount(expectedMessageCount);
    const frames = await recording;
    // Sampling must include the actual history commit, not just the paused request.
    expect(frames.some(frame => frame.messageCount === expectedMessageCount)).toBe(true);
    await expect(page.getByText('Loading older messages...', { exact: true })).toHaveCount(0);
    const missingFrames = frames.filter(frame => frame.offset === null).length;
    const drift = Math.max(0, ...frames.filter(frame => frame.offset !== null).map(frame => Math.abs(frame.offset! - before.offset!)));
    console.log(JSON.stringify({ ...scenario, before, missingFrames, drift, frames }));
    expect(missingFrames).toBe(0);
    expect(drift).toBeLessThanOrEqual(2);
    expect(frames.every(frame => frame.width === before.width)).toBe(true);
    expect(historyOffsets).toEqual(Array.from({ length: targetPage + 1 }, (_, index) => index * 20));
    expect(await pane.locator('[data-message-ids]').evaluateAll(rows => new Set(rows.map(row => row.getAttribute('data-message-ids'))).size)).toBe(expectedMessageCount);
  } finally { releaseOlder(); await cdp.detach(); }
});
