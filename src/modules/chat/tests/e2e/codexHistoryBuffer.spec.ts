import { expect, test } from '@playwright/test';
import type { APIRequestContext, BrowserContext, Locator, Page } from '@playwright/test';

test.use({ hasTouch: true, isMobile: true });

async function signIn(request: APIRequestContext, context: BrowserContext) {
  const credentials = { username: 'codex-e2e', password: 'local-browser-fixture-password' };
  let account = await (await request.post('http://127.0.0.1:3088/api/auth/login', { data: credentials })).json();
  if (!account.success) account = await (await request.post('http://127.0.0.1:3088/api/auth/register', { data: credentials })).json();
  expect(account.success).toBe(true);
  await request.post('http://127.0.0.1:3088/api/user/complete-onboarding', { headers: { Authorization: `Bearer ${account.token}` } });
  await context.addInitScript(token => localStorage.setItem('auth-token', token), account.token);
}

async function metrics(page: Page) {
  return page.locator('.chat-messages-pane').evaluate(element => {
    const style = getComputedStyle(element);
    const topInset = Number.parseFloat(style.scrollPaddingTop) || 0;
    const bottomInset = Number.parseFloat(style.scrollPaddingBottom) || 0;
    const first = element.querySelector('[data-message-ids]');
    const readingTop = element.getBoundingClientRect().top + element.clientTop + topInset;
    return { top: element.scrollTop, height: element.scrollHeight, viewport: element.clientHeight,
      readingHeight: element.clientHeight - topInset - bottomInset,
      buffer: first ? Math.max(0, readingTop - first.getBoundingClientRect().top) : 0,
      bottom: element.scrollHeight - element.clientHeight - element.scrollTop };
  });
}

async function captureTextAnchor(pane: Locator) {
  return pane.evaluate(element => {
    const top = element.getBoundingClientRect().top;
    const style = getComputedStyle(element);
    const readingTop = top + (Number.parseFloat(style.scrollPaddingTop) || 0);
    const readingBottom = top + element.clientHeight - (Number.parseFloat(style.scrollPaddingBottom) || 0);
    for (const row of element.querySelectorAll<HTMLElement>('[data-message-ids]')) {
      const rowBox = row.getBoundingClientRect();
      if (row.dataset.rowMounted === 'false' || rowBox.bottom <= readingTop || rowBox.top >= readingBottom) continue;
      for (const [blockIndex, block] of Array.from(row.querySelectorAll('[data-transcript-block],p,pre,li')).entries()) {
        const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
        let textOffset = 0;
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
          const text = node as Text;
          const range = document.createRange(); range.selectNodeContents(text);
          if (text.length && Array.from(range.getClientRects()).some(rect => rect.width > 0 && rect.top >= readingTop && rect.bottom <= readingBottom)) {
            let left = 0; let right = text.length - 1;
            while (left < right) {
              const middle = Math.floor((left + right) / 2);
              range.setStart(text, middle); range.setEnd(text, middle + 1);
              if (range.getBoundingClientRect().top < readingTop) left = middle + 1;
              else right = middle;
            }
            for (let offset = left; offset < text.length; offset++) {
              range.setStart(text, offset); range.setEnd(text, offset + 1);
              const glyph = range.getBoundingClientRect();
              if (glyph.width > 0 && glyph.top >= readingTop && glyph.bottom <= readingBottom) return {
                key: row.dataset.scrollKey!, offset: rowBox.top - top, blockIndex, textOffset: textOffset + offset,
                glyphOffset: glyph.top - top, grouped: row.querySelector('.chat-message')?.classList.contains('grouped'),
                text: text.data.slice(offset, offset + 20),
              };
              if (glyph.top >= readingBottom) break;
            }
          }
          textOffset += text.length;
        }
      }
    }
    return null;
  });
}

for (const viewport of [{ width: 390, height: 900 }, { width: 820, height: 1180 }, { width: 1440, height: 900 }]) {
  for (const longPrompt of [false, true]) test(`history starts before the boundary at ${viewport.width}px with long prompt ${longPrompt}`, async ({ page, request, context }) => {
    await signIn(request, context);
    await page.setViewportSize(viewport);
    await page.route('https://fonts.googleapis.com/**', route => route.fulfill({ contentType: 'text/css', body: '' }));
    let release!: () => void;
    const pending = new Promise<void>(resolve => { release = resolve; });
    const reads: { index: number; geometry: Awaited<ReturnType<typeof metrics>> | null }[] = [];
    await page.route('**/api/providers/sessions/e2e-main/messages*', async route => {
      const cursor = new URL(route.request().url()).searchParams.get('cursor');
      const index = cursor ? Number(cursor.replace('buffer-page-', '')) : 0;
      reads.push({ index, geometry: index ? await metrics(page) : null });
      if (index === 1) await pending;
      const start = (4 - index) * 20;
      await route.fulfill({ json: { success: true, data: {
        messages: Array.from({ length: 20 }, (_, row) => {
          const id = start + row;
          const long = longPrompt && id === 80;
          return { id: `buffer-${id}`, sessionId: 'e2e-main', provider: 'codex', kind: 'text', role: long ? 'user' : 'assistant',
            content: long ? Array.from({ length: 300 }, (_, line) => `Prompt line ${line}: a detailed instruction for a long conversation.`).join('\n')
              : `Buffer row ${id}\n\n${'A paragraph of historical content for continuous reading.\n\n'.repeat(4 + id % 3)}`,
            timestamp: new Date(Date.UTC(2026, 11, 13, 0, 0, id)).toISOString() };
        }), totalKnown: false, hasMore: index < 4, cursor: index < 4 ? `buffer-page-${index + 1}` : null, historyVersion: 0,
      } } });
    });
    await page.goto('/session/e2e-main');
    const pane = page.locator('.chat-messages-pane');
    await expect(pane.locator('[data-message-ids]')).toHaveCount(20);
    await expect.poll(async () => (await metrics(page)).bottom).toBeLessThanOrEqual(2);
    const initial = await metrics(page);
    expect(initial.buffer).toBeGreaterThan(initial.readingHeight);
    await pane.evaluate((element, top) => { element.scrollTop = top; }, Math.round(initial.readingHeight * 1.8));
    try {
      await expect.poll(() => reads.filter(read => read.index === 1).length).toBe(1);
    } finally {
      console.log(JSON.stringify({ event: 'history-buffer-trigger', viewport, longPrompt, initial, current: await metrics(page), reads }));
    }
    expect(reads[1].geometry!.top).toBeGreaterThan(100);
    expect(reads[1].geometry!.buffer).toBeGreaterThan(reads[1].geometry!.readingHeight);
    expect(reads[1].geometry!.buffer).toBeLessThan(reads[1].geometry!.readingHeight * 2);
    // Continue moving while the response is in flight; the eventual prepend must preserve this newer reading position.
    await pane.evaluate((element, top) => { element.scrollTop = top; }, Math.round(initial.readingHeight * 0.4));
    await expect.poll(async () => (await metrics(page)).top).toBeCloseTo(Math.round(initial.readingHeight * 0.4), 0);
    await expect.poll(async () => (await captureTextAnchor(pane)) !== null).toBe(true);
    const anchor = (await captureTextAnchor(pane))!;
    const frames = pane.evaluate(async (element, saved) => {
      element.setAttribute('data-buffer-recording', 'true');
      const drifts = [];
      const glyphDrifts = [];
      const grouped = [];
      for (let frame = 0; frame < 24; frame++) {
        await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
        const row = Array.from(element.querySelectorAll<HTMLElement>('[data-message-ids]')).find(row => row.dataset.scrollKey === saved.key)!;
        drifts.push(Math.abs(row.getBoundingClientRect().top - element.getBoundingClientRect().top - saved.offset));
        grouped.push(row.querySelector('.chat-message')?.classList.contains('grouped'));
        const block = row.querySelectorAll('[data-transcript-block],p,pre,li')[saved.blockIndex];
        const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
        let remaining = saved.textOffset;
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
          const text = node as Text;
          if (remaining < text.length) {
            const range = document.createRange(); range.setStart(text, remaining); range.setEnd(text, remaining + 1);
            glyphDrifts.push(Math.abs(range.getBoundingClientRect().top - element.getBoundingClientRect().top - saved.glyphOffset));
            break;
          }
          remaining -= text.length;
        }
      }
      return { drifts, glyphDrifts, grouped };
    }, anchor);
    await expect(pane).toHaveAttribute('data-buffer-recording', 'true');
    release();
    await expect(pane.locator('[data-message-ids]')).toHaveCount(40);
    const { drifts, glyphDrifts, grouped } = await frames;
    console.log(JSON.stringify({ event: 'history-buffer-prepend', viewport, longPrompt, anchor, drifts, glyphDrifts, grouped, after: await metrics(page), reads }));
    expect(glyphDrifts).toHaveLength(24);
    expect(Math.max(...glyphDrifts)).toBeLessThanOrEqual(2);
    if (!longPrompt && anchor.grouped === false) expect(grouped.some(Boolean)).toBe(true);
    expect((await metrics(page)).buffer).toBeGreaterThanOrEqual(initial.readingHeight * 2);
    expect(reads.map(read => read.index)).toEqual([0, 1]);
    await pane.evaluate((element, top) => { element.scrollTop = top; }, Math.round(initial.readingHeight * 1.8));
    await expect(pane.locator('[data-message-ids]')).toHaveCount(60);
    expect(reads.map(read => read.index)).toEqual([0, 1, 2]);
  });
}

test('a scrollable short buffer advances an empty cursor page without another gesture', async ({ page, request, context }) => {
  await signIn(request, context);
  await page.setViewportSize({ width: 820, height: 1180 });
  await page.route('https://fonts.googleapis.com/**', route => route.fulfill({ contentType: 'text/css', body: '' }));
  let releaseEmpty!: () => void;
  let releaseHistory!: () => void;
  const emptyReady = new Promise<void>(resolve => { releaseEmpty = resolve; });
  const historyReady = new Promise<void>(resolve => { releaseHistory = resolve; });
  const reads: number[] = [];
  await page.route('**/api/providers/sessions/e2e-main/messages*', async route => {
    const cursor = new URL(route.request().url()).searchParams.get('cursor');
    const index = cursor ? Number(cursor.replace('thin-page-', '')) : 0;
    reads.push(index);
    if (index === 1) await emptyReady;
    if (index === 2) await historyReady;
    const count = index === 0 ? 10 : index === 1 ? 0 : 20;
    const start = index === 0 ? 100 : 100 - (index - 1) * 20;
    await route.fulfill({ json: { success: true, data: {
      messages: Array.from({ length: count }, (_, row) => ({ id: `thin-${start + row}`, sessionId: 'e2e-main', provider: 'codex',
        kind: 'text', role: 'assistant', content: `Thin row ${start + row}\n\n${'Historical paragraph for the buffer.\n\n'.repeat(3)}`,
        timestamp: new Date(Date.UTC(2026, 11, 13, 0, 0, start + row)).toISOString() })),
      totalKnown: false, hasMore: index < 3, cursor: index < 3 ? `thin-page-${index + 1}` : null, historyVersion: 0,
    } } });
  });
  await page.goto('/session/e2e-main');
  const pane = page.locator('.chat-messages-pane');
  await expect(pane.locator('[data-message-ids]')).toHaveCount(10);
  await expect.poll(() => reads.includes(1)).toBe(true);
  const initial = await metrics(page);
  expect(initial.height).toBeGreaterThan(initial.viewport);
  expect(initial.buffer).toBeLessThan(initial.readingHeight);
  releaseEmpty();
  await expect.poll(() => reads.includes(2)).toBe(true);
  await expect(pane.locator('[data-message-ids]')).toHaveCount(10);
  releaseHistory();
  await expect(pane.locator('[data-message-ids]')).toHaveCount(30);
  await expect.poll(async () => (await metrics(page)).bottom).toBeLessThanOrEqual(2);
  const after = await metrics(page);
  console.log(JSON.stringify({ event: 'history-buffer-empty-page', initial, after, reads }));
  expect(after.buffer).toBeGreaterThanOrEqual(after.readingHeight * 2);
  expect(reads).toEqual([0, 1, 2]);
});
