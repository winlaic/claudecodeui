import { expect, test } from '@playwright/test';

test.use({ hasTouch: true, isMobile: true });

// The released wide-layout cases intentionally reproduce the current defect; this stage leaves product code unchanged.
for (const { width, height, held } of [
  { width: 390, height: 740, held: false }, { width: 640, height: 480, held: false },
  { width: 768, height: 640, held: false }, { width: 1024, height: 740, held: false },
  { width: 768, height: 640, held: true }, { width: 1024, height: 740, held: true },
]) test(`a visible prompt character remains in place after history loads at ${width}x${height}${held ? ' while held' : ' after release'}`, async ({ page, context, request }) => {
  const credentials = { username: 'codex-e2e', password: 'local-browser-fixture-password' };
  let account = await (await request.post('http://127.0.0.1:3088/api/auth/login', { data: credentials })).json();
  if (!account.success) account = await (await request.post('http://127.0.0.1:3088/api/auth/register', { data: credentials })).json();
  expect(account.success).toBe(true);
  await request.post('http://127.0.0.1:3088/api/user/complete-onboarding', { headers: { Authorization: `Bearer ${account.token}` } });
  await context.addInitScript(token => localStorage.setItem('auth-token', token), account.token);
  await page.route('https://fonts.googleapis.com/**', route => route.fulfill({ contentType: 'text/css', body: '' }));
  await page.setViewportSize({ width, height });
  let releaseOlder!: () => void;
  const pending = new Promise<void>(resolve => { releaseOlder = resolve; });
  let olderStarted = false;
  await page.route('**/api/providers/sessions/e2e-main/messages*', async route => {
    const older = Number(new URL(route.request().url()).searchParams.get('offset') ?? 0) > 0;
    if (older) { olderStarted = true; await pending; }
    await route.fulfill({ json: { success: true, data: {
      messages: Array.from({ length: 20 }, (_, index) => {
        const number = older ? index : index + 20;
        return { id: `text-geometry-${number}`, sessionId: 'e2e-main', provider: 'codex', kind: 'text', role: 'user',
          content: `Text geometry row ${number}\n\n${'A detailed instruction describing the project requirements and the source files that must be reviewed before making any changes. '.repeat(number === 20 ? 100 : 5)}`,
          timestamp: new Date(Date.UTC(2026, 11, 11, 0, 0, number)).toISOString() };
      }), total: 40, hasMore: !older,
    } } });
  });
  const cdp = await context.newCDPSession(page);
  let touching = false;
  try {
    await page.goto('/session/e2e-main');
    const pane = page.locator('.chat-messages-pane');
    await expect(page.getByText('Text geometry row 39', { exact: true })).toBeVisible();
    await pane.evaluate(element => { element.scrollTop = 600; });
    const bounds = (await pane.boundingBox())!;
    const timestamp = Date.now() / 1000;
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', timestamp, touchPoints: [{ x: bounds.x + bounds.width * 0.5, y: bounds.y + bounds.height * 0.18, id: 1 }] });
    for (const [index, fraction] of [0.42, 0.66, 0.9].entries()) {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', timestamp: timestamp + (index + 1) * 0.016,
        touchPoints: [{ x: bounds.x + bounds.width * 0.5, y: bounds.y + bounds.height * fraction, id: 1 }] });
    }
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', timestamp: timestamp + 0.064, touchPoints: [] });
    await expect.poll(() => olderStarted).toBe(true);
    await expect(page.getByText('Loading older messages...', { exact: true })).toBeVisible();
    await pane.evaluate(async element => {
      let previous = element.scrollTop; let stable = 0;
      for (let frame = 0; frame < 120; frame++) {
        await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
        stable = Math.abs(element.scrollTop - previous) < 0.5 ? stable + 1 : 0; previous = element.scrollTop;
        if (stable >= 4) return;
      }
      throw new Error('Native scrolling did not settle');
    });
    const row = pane.locator('[data-message-ids*="text-geometry-20"]');
    const before = await row.evaluate(element => {
      const pane = element.closest('.chat-messages-pane')!;
      const blocks = element.querySelectorAll<HTMLElement>('[data-transcript-block]');
      const paragraph = blocks[1]; const box = paragraph.getBoundingClientRect();
      const line = parseFloat(getComputedStyle(paragraph).lineHeight);
      const y = Math.min(box.top + line * 5.5, pane.getBoundingClientRect().bottom - line * 0.5);
      const caret = document.caretRangeFromPoint(box.left + 1, y)!;
      if (!paragraph.contains(caret.startContainer)) throw new Error('The fixture reading point is outside the long paragraph');
      const text = caret.startContainer as Text;
      let characterOffset = caret.startOffset;
      while (characterOffset < text.length && /\s/.test(text.data[characterOffset])) characterOffset++;
      const prefix = document.createRange(); prefix.setStart(paragraph, 0); prefix.setEnd(text, characterOffset);
      const glyph = document.createRange(); glyph.setStart(text, characterOffset); glyph.setEnd(text, characterOffset + 1);
      const glyphBox = Array.from(glyph.getClientRects()).find(rect => rect.width > 0 && rect.height > 0)!;
      if (!glyphBox) throw new Error('The fixture did not select a visible character');
      return { x: glyphBox.left + glyphBox.width / 2, y: glyphBox.top + glyphBox.height / 2, character: text.data[characterOffset], glyphWidth: glyphBox.width, glyphRects: Array.from(glyph.getClientRects()).map(rect => ({ top: rect.top - pane.getBoundingClientRect().top, width: rect.width, height: rect.height })), textOffset: prefix.toString().length, offset: glyphBox.top - pane.getBoundingClientRect().top,
        paragraphWidth: box.width, rowOffset: element.getBoundingClientRect().top - pane.getBoundingClientRect().top };
    });
    if (held) {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: before.x, y: before.y, id: 2 }] });
      touching = true;
    }
    const recording = row.evaluate(async (element, anchor) => {
      const pane = element.closest('.chat-messages-pane')!;
      const read = () => {
        const paragraph = element.querySelectorAll('[data-transcript-block]')[1];
        const walker = document.createTreeWalker(paragraph, NodeFilter.SHOW_TEXT); let remaining = anchor.textOffset;
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
          if (remaining < (node as Text).length) {
            const glyph = document.createRange(); glyph.setStart(node, remaining); glyph.setEnd(node, remaining + 1);
            const glyphBox = Array.from(glyph.getClientRects()).find(rect => rect.width > 0 && rect.height > 0)!;
            return { offset: glyphBox.top - pane.getBoundingClientRect().top, glyphWidth: glyphBox.width, glyphRects: Array.from(glyph.getClientRects()).map(rect => ({ top: rect.top - pane.getBoundingClientRect().top, width: rect.width, height: rect.height })),
              paragraphWidth: paragraph.getBoundingClientRect().width, rowOffset: element.getBoundingClientRect().top - pane.getBoundingClientRect().top };
          }
          remaining -= (node as Text).length;
        }
        throw new Error('The selected character disappeared');
      };
      const frames: ReturnType<typeof read>[] = [];
      const observer = new ResizeObserver(() => { if (frames.length) frames[frames.length - 1] = read(); });
      observer.observe(pane.querySelector('.chat-content-width')!);
      element.setAttribute('data-recording', 'true');
      for (let frame = 0; frame < 30; frame++) {
        await new Promise<void>(resolve => requestAnimationFrame(() => resolve())); frames.push(read());
      }
      observer.disconnect(); return frames;
    }, before);
    await expect(row).toHaveAttribute('data-recording', 'true');
    releaseOlder();
    await expect(pane.locator('[data-message-ids]')).toHaveCount(40);
    const frames = await recording;
    const drift = Math.max(...frames.map(frame => Math.abs(frame.offset - before.offset)));
    console.log(JSON.stringify({ width, height, held, before, drift, frames }));
    expect(drift).toBeLessThanOrEqual(2);
  } finally { releaseOlder(); if (touching) await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); await cdp.detach(); }
});
