import { expect, test } from '@playwright/test';
import type { APIRequestContext, BrowserContext, Page, Locator } from '@playwright/test';

test.use({ hasTouch: true });

async function signIn(request: APIRequestContext, context: BrowserContext) {
  const credentials = { username: 'codex-e2e', password: 'local-browser-fixture-password' };
  let account = await (await request.post('http://127.0.0.1:3088/api/auth/login', { data: credentials })).json();
  if (!account.success) account = await (await request.post('http://127.0.0.1:3088/api/auth/register', { data: credentials })).json();
  expect(account.success).toBe(true);
  await request.post('http://127.0.0.1:3088/api/user/complete-onboarding', { headers: { Authorization: `Bearer ${account.token}` } });
  await context.addInitScript((token) => localStorage.setItem('auth-token', token), account.token);
}

for (const { width, expireAffordance } of [
  { width: 390, expireAffordance: false }, { width: 1280, expireAffordance: false }, { width: 390, expireAffordance: true },
]) test(`the floating history status never enters message flow at ${width}px${expireAffordance ? ' after the load-all affordance expires' : ''}`, async ({ page, context, request }) => {
  await signIn(request, context);
  await page.setViewportSize({ width, height: 900 });
  let releaseOlder!: () => void;
  const olderReady = new Promise<void>((resolve) => { releaseOlder = resolve; });
  let olderStarted = false;
  await page.route('**/api/providers/sessions/e2e-main/messages*', async (route) => {
    const older = Number(new URL(route.request().url()).searchParams.get('offset') ?? 0) > 0;
    if (older) { olderStarted = true; await olderReady; }
    await route.fulfill({ json: { success: true, data: {
      messages: Array.from({ length: 20 }, (_, index) => ({ id: `loading-anchor-${older ? index : 20 + index}`,
        sessionId: 'e2e-main', provider: 'codex', kind: 'text', role: 'assistant',
        content: `Loading anchor row ${older ? index : 20 + index}\n\n${'A paragraph of conversation content.\n\n'.repeat(4)}`,
        timestamp: new Date(Date.UTC(2026, 11, 11, 0, 0, older ? index : 20 + index)).toISOString() })),
      total: 40, hasMore: !older,
    } } });
  });
  await page.goto('/session/e2e-main');
  const pane = page.locator('.chat-messages-pane');
  await expect(page.getByText('Loading anchor row 39', { exact: true })).toBeVisible();
  await page.waitForTimeout(300);
  const idleGeometry = await pane.evaluate(element => {
    element.scrollTop = 0;
    return { scrollHeight: element.scrollHeight, contentHeight: element.querySelector('.chat-content-width')!.getBoundingClientRect().height };
  });
  await expect.poll(() => olderStarted).toBe(true);
  const loading = page.getByText('Loading older messages...', { exact: true });
  await expect(loading).toBeVisible();
  const loadingGeometry = await loading.evaluate(element => {
    const pane = document.querySelector('.chat-messages-pane')!;
    return { scrollHeight: pane.scrollHeight, contentHeight: pane.querySelector('.chat-content-width')!.getBoundingClientRect().height,
      insideScrollContainer: Boolean(element.closest('.chat-messages-pane')) };
  });
  console.log(JSON.stringify({ phase: 'history-status-layout', width, idleGeometry, loadingGeometry,
    addedScrollHeight: loadingGeometry.scrollHeight - idleGeometry.scrollHeight }));
  expect(loadingGeometry.scrollHeight).toBe(idleGeometry.scrollHeight);
  expect(loadingGeometry.contentHeight).toBe(idleGeometry.contentHeight);
  expect(loadingGeometry.insideScrollContainer).toBe(false);
  const status = page.getByRole('status').filter({ has: loading });
  await expect(status).toBeVisible();
  const statusBounds = (await status.boundingBox())!;
  const paneBounds = (await pane.boundingBox())!;
  expect(statusBounds.y).toBeGreaterThan(paneBounds.y);
  expect(statusBounds.y + statusBounds.height).toBeLessThan(paneBounds.y + paneBounds.height);
  expect(await status.evaluate(element => getComputedStyle(element).pointerEvents)).toBe('none');
  if (expireAffordance) {
    const affordance = pane.getByRole('button', { name: /^Load all/ });
    await expect(affordance).toBeVisible();
    await expect(affordance).toHaveCount(0);
  }
  // The status floats above the viewport while the same content remains anchored beneath it.
  const originalRow = pane.locator('[data-message-timestamp="2026-12-11T00:00:20.000Z"]').first();
  const before = await originalRow.evaluate(element => {
    const container = element.closest('.chat-messages-pane')!;
    return { offset: element.getBoundingClientRect().top - container.getBoundingClientRect().top, scrollTop: container.scrollTop };
  });
  const frameRecording = originalRow.evaluate(async element => {
    const container = element.closest('.chat-messages-pane')!;
    const offsets: number[] = [];
    const read = () => element.getBoundingClientRect().top - container.getBoundingClientRect().top;
    // A test observer registered after the application sees the corrected layout before paint.
    const observer = new ResizeObserver(() => { if (offsets.length) offsets[offsets.length - 1] = read(); });
    observer.observe(container.querySelector('.chat-content-width')!);
    element.setAttribute('data-recording', 'true');
    for (let frame = 0; frame < 24; frame++) {
      await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
      offsets.push(read());
    }
    observer.disconnect(); element.removeAttribute('data-recording'); return offsets;
  });
  await expect(originalRow).toHaveAttribute('data-recording', 'true');
  const loadingHeight = statusBounds.height;
  releaseOlder();
  await expect(pane.locator('[data-message-ids]')).toHaveCount(40);
  await expect(loading).toHaveCount(0);
  await page.waitForTimeout(300);
  const paintOffsets = await frameRecording;
  const maxFrameDrift = Math.max(...paintOffsets.map(offset => Math.abs(offset - before.offset)));
  expect(maxFrameDrift).toBeLessThanOrEqual(2);
  const after = await originalRow.evaluate(element => {
    const container = element.closest('.chat-messages-pane')!;
    return { offset: element.getBoundingClientRect().top - container.getBoundingClientRect().top, scrollTop: container.scrollTop };
  });
  console.log(JSON.stringify({ width, expireAffordance, loadingHeight, maxFrameDrift, sampledFrames: paintOffsets.length, before, after, contentShift: after.offset - before.offset }));
  // Status removal and the history commit preserve the same reading content in every sampled frame.
  expect(before.scrollTop).toBeGreaterThanOrEqual(0);
  expect(loadingHeight).toBeGreaterThan(0);
  expect(Math.abs(after.offset - before.offset)).toBeLessThan(3);
});

for (const nativeAnchoring of [true, false]) test(`reading survives delayed history layout with native anchoring ${nativeAnchoring}`, async ({ page, context, request }) => {
  await signIn(request, context);
  await page.setViewportSize({ width: 390, height: 900 });
  let releaseOlder!: () => void;
  const olderReady = new Promise<void>(resolve => { releaseOlder = resolve; });
  let olderStarted = false;
  await page.route('**/api/providers/sessions/e2e-main/messages*', async route => {
    const older = Number(new URL(route.request().url()).searchParams.get('offset') ?? 0) > 0;
    if (older) { olderStarted = true; await olderReady; }
    await route.fulfill({ json: { success: true, data: {
      messages: Array.from({ length: 20 }, (_, index) => ({ id: `dynamic-${older ? index : 20 + index}`,
        sessionId: 'e2e-main', provider: 'codex', kind: 'text', role: 'assistant',
        content: `Dynamic row ${older ? index : 20 + index}\n\n${'A paragraph of Markdown conversation content.\n\n'.repeat(4)}`,
        timestamp: new Date(Date.UTC(2026, 11, 11, 0, 0, older ? index : 20 + index)).toISOString() })),
      total: 40, hasMore: !older,
    } } });
  });
  await page.goto('/session/e2e-main');
  const pane = page.locator('.chat-messages-pane');
  await expect(page.getByText('Dynamic row 39', { exact: true })).toBeVisible();
  await pane.evaluate((element, native) => { element.style.overflowAnchor = native ? 'auto' : 'none'; }, nativeAnchoring);
  await pane.evaluate(element => { element.scrollTop = 0; });
  await expect.poll(() => olderStarted).toBe(true);
  await expect(page.getByText('Loading older messages...', { exact: true })).toBeAttached();
  const originalRow = pane.locator('[data-message-timestamp="2026-12-11T00:00:20.000Z"]').first();
  const before = await originalRow.evaluate(element => element.getBoundingClientRect().top - element.closest('.chat-messages-pane')!.getBoundingClientRect().top);
  releaseOlder();
  await expect(pane.locator('[data-message-ids]')).toHaveCount(40);
  await expect(page.getByText('Dynamic row 19', { exact: true })).toBeAttached();
  await page.waitForTimeout(200);
  const frames = await pane.evaluate(async element => {
    const row = element.querySelector<HTMLElement>('[data-message-timestamp="2026-12-11T00:00:20.000Z"]')!;
    const older = element.querySelector<HTMLElement>('[data-message-timestamp="2026-12-11T00:00:19.000Z"]')!;
    const samples: { frame: number; offset: number; scrollTop: number; scrollHeight: number }[] = [];
    // ResizeObserver runs after rAF layout reads and before paint. The application's observer was registered first.
    const resizeOffsets: number[] = [];
    const observer = new ResizeObserver(() => {
      const offset = row.getBoundingClientRect().top - element.getBoundingClientRect().top;
      resizeOffsets.push(offset);
      if (samples.length) Object.assign(samples[samples.length - 1], { offset, scrollTop: element.scrollTop, scrollHeight: element.scrollHeight });
    });
    observer.observe(older);
    // Emulates an async renderer/image gaining its final dimensions above the reader, after prepend has settled.
    const content = document.createElement('div'); content.style.height = '320px'; older.appendChild(content);
    for (let frame = 0; frame < 12; frame++) {
      await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
      samples.push({ frame, offset: row.getBoundingClientRect().top - element.getBoundingClientRect().top, scrollTop: element.scrollTop, scrollHeight: element.scrollHeight });
    }
    observer.disconnect();
    return { frames: samples, resizeOffsets };
  });
  const maxDrift = Math.max(...frames.frames.map(frame => Math.abs(frame.offset - before)), ...frames.resizeOffsets.map(offset => Math.abs(offset - before)));
  console.log(JSON.stringify({ nativeAnchoring, before, maxDrift, ...frames }));
  expect(maxDrift).toBeLessThanOrEqual(2);
});

async function paginatedHistory(page: Page, count = 60, image = false, extraContent: (index: number) => string = () => '') {
  const offsets: number[] = [];
  await page.route('**/api/providers/sessions/e2e-main/messages*', async route => {
    const offset = Number(new URL(route.request().url()).searchParams.get('offset') ?? 0);
    offsets.push(offset);
    const start = Math.max(0, count - offset - 20);
    await route.fulfill({ json: { success: true, data: {
      messages: Array.from({ length: Math.min(20, count - offset) }, (_, index) => ({
        id: `rich-${start + index}`, sessionId: 'e2e-main', provider: 'codex', kind: 'text', role: 'assistant',
        content: `Rich row ${start + index}\n\n${'A paragraph to read in a long Markdown conversation.\n\n'.repeat(5)}${image && start + index === 39 ? '![Delayed history image](http://127.0.0.1:5188/__scroll-history.svg)' : ''}${extraContent(start + index)}`,
        timestamp: new Date(Date.UTC(2026, 11, 11, 0, 0, start + index)).toISOString(),
      })), total: count, hasMore: start > 0,
    } } });
  });
  return offsets;
}

const rowFor = (pane: Locator, id: string) => pane.locator(`[data-message-ids*='"${id}"']`);
const offsetOf = (row: Locator) => row.evaluate(element => {
  const container = element.closest('.chat-messages-pane');
  return container ? element.getBoundingClientRect().top - container.getBoundingClientRect().top : Number.NaN;
});

test('a delayed Markdown image above the original reading anchor is compensated before paint', async ({ page, context, request }) => {
  await signIn(request, context);
  await page.setViewportSize({ width: 390, height: 900 });
  await paginatedHistory(page, 60, true);
  await page.goto('/session/e2e-main');
  const pane = page.locator('.chat-messages-pane');
  await expect(page.getByText('Rich row 59', { exact: true })).toBeVisible();
  const expectedOffset = await pane.evaluate(element => {
    element.scrollTop = 0;
    const row = Array.from(element.querySelectorAll<HTMLElement>('[data-message-ids]')).find(row => JSON.parse(row.dataset.messageIds!).includes('rich-40'))!;
    return row.getBoundingClientRect().top - element.getBoundingClientRect().top;
  });
  await expect(pane.locator('[data-message-ids]')).toHaveCount(40);
  const original = rowFor(pane, 'rich-40');
  await expect.poll(async () => Math.abs(await offsetOf(original) - expectedOffset)).toBeLessThanOrEqual(2);
  const before = await offsetOf(original);
  const img = page.getByRole('img', { name: 'Delayed history image', exact: true });
  await expect(img).toBeAttached();
  const imageLayout = original.evaluate(async element => {
    const container = element.closest('.chat-messages-pane')!;
    const image = container.querySelector<HTMLImageElement>('img[alt="Delayed history image"]')!;
    return new Promise<number>(resolve => {
      const observer = new ResizeObserver(() => {
        if (image.naturalHeight === 320) {
          observer.disconnect(); resolve(element.getBoundingClientRect().top - container.getBoundingClientRect().top);
        }
      });
      observer.observe(image); image.dataset.observing = 'true';
    });
  });
  await expect(img).toHaveAttribute('data-observing', 'true');
  // Supply the decoded image asynchronously, using a local data fixture so network access cannot affect geometry testing.
  await img.evaluate(element => {
    const image = element as HTMLImageElement; image.loading = 'eager';
    image.src = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="300" height="320"><rect width="300" height="320" fill="blue"/></svg>');
  });
  await expect.poll(() => img.evaluate(element => (element as HTMLImageElement).naturalHeight)).toBe(320);
  const after = await imageLayout;
  console.log(JSON.stringify({ eventType: 'image-loaded', before, after, anchorDrift: Math.abs(after - before) }));
  expect(Math.abs(after - before)).toBeLessThanOrEqual(2);
});

test('F5 reaches the saved message through existing pages and restores an independent conversation position', async ({ page, context, request }) => {
  await signIn(request, context);
  const offsets = await paginatedHistory(page);
  await page.goto('/session/e2e-main');
  const pane = page.locator('.chat-messages-pane');
  await expect(page.getByText('Rich row 59', { exact: true })).toBeVisible();
  await pane.evaluate(element => { element.scrollTop = 0; });
  await expect(pane.locator('[data-message-ids]')).toHaveCount(40);
  await rowFor(pane, 'rich-30').evaluate(element => {
    const container = element.closest('.chat-messages-pane')!;
    container.scrollTop += element.getBoundingClientRect().top - container.getBoundingClientRect().top - 40;
  });
  await expect(rowFor(pane, 'rich-30')).toHaveAttribute('data-row-mounted', 'true');
  await rowFor(pane, 'rich-30').evaluate(element => {
    const container = element.closest('.chat-messages-pane')!;
    container.scrollTop += element.getBoundingClientRect().top - container.getBoundingClientRect().top - 40;
  });
  await expect.poll(() => pane.evaluate(() => Object.keys(sessionStorage).filter(key => key.startsWith('cloudcli:transcript-reading:')).map(key => JSON.parse(sessionStorage.getItem(key)!)).some(position => ['rich-29', 'rich-30'].includes(position.messageId)))).toBe(true);
  const saved = await pane.evaluate(() => Object.keys(sessionStorage).filter(key => key.startsWith('cloudcli:transcript-reading:')).map(key => JSON.parse(sessionStorage.getItem(key)!)));
  console.log(JSON.stringify({ eventType: 'saved-reading', saved }));
  expect(saved.some(position => ['rich-29', 'rich-30'].includes(position.messageId) && !position.isAtBottom)).toBe(true);
  await page.reload();
  await expect(rowFor(pane, 'rich-30')).toBeAttached();
  await expect.poll(async () => Math.abs(await offsetOf(rowFor(pane, 'rich-30')) - 40)).toBeLessThanOrEqual(2);
  await page.locator('a[href="/session/e2e-reverted"]').click();
  await expect(page.getByText('Replacement prompt after revert', { exact: true })).toBeVisible();
  await page.locator('a[href="/session/e2e-main"]').click();
  await expect.poll(async () => Math.abs(await offsetOf(rowFor(pane, 'rich-30')) - 40)).toBeLessThanOrEqual(2);
  console.log(JSON.stringify({ eventType: 'reload-and-switch', offsets, restoredOffset: await offsetOf(rowFor(pane, 'rich-30')) }));
  // The existing initial loader reads a latest page on each visit, so each visit restores exactly one older page.
  expect(offsets).toEqual([0, 20, 0, 20, 0, 20]);
});

test('streaming appends preserve history reading, then follow when the reader returns to the bottom', async ({ page, context, request }) => {
  await signIn(request, context);
  await paginatedHistory(page);
  let emit!: (event: Record<string, unknown>) => void;
  await page.routeWebSocket(/\/ws\?/, socket => {
    const server = socket.connectToServer();
    socket.onMessage(message => server.send(message));
    server.onMessage(message => socket.send(message));
    emit = event => socket.send(JSON.stringify(event));
  });
  await page.goto('/session/e2e-main');
  const pane = page.locator('.chat-messages-pane');
  await expect(page.getByText('Rich row 59', { exact: true })).toBeVisible();
  await expect.poll(() => typeof emit).toBe('function');
  await pane.hover(); await page.mouse.wheel(0, -700);
  // Playwright wheel dispatch returns before compositor scrolling; capture only after the requested input has moved the viewport.
  await expect.poll(() => pane.evaluate(element => element.scrollHeight - element.scrollTop - element.clientHeight)).toBeGreaterThan(500);
  const anchor = await pane.evaluate(element => {
    const top = element.getBoundingClientRect().top;
    const row = Array.from(element.querySelectorAll<HTMLElement>('[data-message-ids]')).find(row => row.getBoundingClientRect().bottom > top)!;
    return { id: JSON.parse(row.dataset.messageIds!)[0] as string, offset: row.getBoundingClientRect().top - top };
  });
  for (let index = 0; index < 4; index++) {
    emit({ kind: 'stream_delta', sessionId: 'e2e-main', provider: 'codex', content: `Stream paragraph ${index}\n\n` });
    await expect(page.getByText(`Stream paragraph ${index}`, { exact: true })).toBeAttached();
    expect(Math.abs(await offsetOf(rowFor(pane, anchor.id)) - anchor.offset)).toBeLessThanOrEqual(2);
  }
  const stream = rowFor(pane, '__streaming_e2e-main');
  await stream.evaluate(element => { element.dataset.testIdentity = 'same-stream-node'; });
  await pane.evaluate(element => { element.scrollTop = element.scrollHeight; });
  emit({ kind: 'stream_delta', sessionId: 'e2e-main', provider: 'codex', content: 'Tail continues\n\n'.repeat(20) });
  await expect(page.getByText('Tail continues', { exact: true }).first()).toBeAttached();
  await expect(stream).toHaveAttribute('data-test-identity', 'same-stream-node');
  await expect.poll(() => pane.evaluate(element => element.scrollHeight - element.scrollTop - element.clientHeight)).toBeLessThanOrEqual(2);
});

test('a background refetch keeps the reading anchor when older loaded Markdown changes height', async ({ page, context, request }) => {
  await signIn(request, context);
  let refreshed = false;
  const offsets = await paginatedHistory(page, 60, false, index => refreshed && index === 44 ? '\n\n```text\n' + 'Updated history line\n'.repeat(30) + '```' : '');
  let emit!: (event: Record<string, unknown>) => void;
  await page.routeWebSocket(/\/ws\?/, socket => {
    const server = socket.connectToServer(); socket.onMessage(message => server.send(message)); server.onMessage(message => socket.send(message));
    emit = event => socket.send(JSON.stringify(event));
  });
  await page.goto('/session/e2e-main');
  const pane = page.locator('.chat-messages-pane');
  await expect(page.getByText('Rich row 59', { exact: true })).toBeVisible();
  await rowFor(pane, 'rich-45').evaluate(element => {
    const container = element.closest('.chat-messages-pane')!;
    container.scrollTop += element.getBoundingClientRect().top - container.getBoundingClientRect().top;
  });
  await expect.poll(async () => Math.abs(await offsetOf(rowFor(pane, 'rich-45')))).toBeLessThanOrEqual(2);
  refreshed = true; emit({ kind: 'history_refresh_required', sessionId: 'e2e-main' });
  await expect.poll(() => offsets.filter(offset => offset === 0).length).toBe(2);
  await expect(pane.getByText('Updated history line', { exact: false }).first()).toBeAttached();
  await expect.poll(async () => Math.abs(await offsetOf(rowFor(pane, 'rich-45')))).toBeLessThanOrEqual(2);
});

test('a paragraph in an oversized Markdown message survives prepend and viewport width changes', async ({ page, context, request }) => {
  await signIn(request, context);
  await page.setViewportSize({ width: 390, height: 900 });
  const longContent = '\n\n' + Array.from({ length: 30 }, (_, index) => `Long block ${index}: ${'Wrapping Markdown text with code and equations to read. '.repeat(8)}`).join('\n\n');
  await paginatedHistory(page, 60, false, index => index === 40 ? longContent : '');
  let releaseOlder!: () => void;
  const pending = new Promise<void>(resolve => { releaseOlder = resolve; });
  // A newer route gates the existing fixture rather than replacing its response.
  await page.route('**/api/providers/sessions/e2e-main/messages*', async route => {
    if (Number(new URL(route.request().url()).searchParams.get('offset') ?? 0) > 0) await pending;
    await route.fallback();
  });
  try {
    await page.goto('/session/e2e-main');
    const pane = page.locator('.chat-messages-pane');
    await expect(page.getByText('Rich row 59', { exact: true })).toBeVisible();
    await pane.evaluate(element => { element.scrollTop = 0; });
    await expect(page.getByText('Loading older messages...', { exact: true })).toBeVisible();
    const paragraph = rowFor(pane, 'rich-40').locator('[data-transcript-block="paragraph"]').filter({ hasText: /^Long block 18:/ });
    await paragraph.evaluate(element => {
      const container = element.closest('.chat-messages-pane')!;
      container.scrollTop += element.getBoundingClientRect().top - container.getBoundingClientRect().top;
    });
    await expect.poll(async () => Math.abs(await offsetOf(paragraph))).toBeLessThanOrEqual(2);
    releaseOlder();
    await expect(pane.locator('[data-message-ids]')).toHaveCount(40);
    await expect.poll(async () => Math.abs(await offsetOf(paragraph))).toBeLessThanOrEqual(2);
    await page.setViewportSize({ width: 640, height: 900 });
    await expect.poll(async () => Math.abs(await offsetOf(paragraph))).toBeLessThanOrEqual(2);
  } finally { releaseOlder(); }
});

test('consecutive full pages keep unique rows while streaming grows during the first history request', async ({ page, context, request }) => {
  await signIn(request, context);
  const offsets = await paginatedHistory(page);
  let releaseOlder!: () => void;
  const pending = new Promise<void>(resolve => { releaseOlder = resolve; });
  await page.route('**/api/providers/sessions/e2e-main/messages*', async route => {
    if (Number(new URL(route.request().url()).searchParams.get('offset') ?? 0) === 20) await pending;
    await route.fallback();
  });
  let emit!: (event: Record<string, unknown>) => void;
  await page.routeWebSocket(/\/ws\?/, socket => {
    const server = socket.connectToServer(); socket.onMessage(message => server.send(message)); server.onMessage(message => socket.send(message));
    emit = event => socket.send(JSON.stringify(event));
  });
  try {
    await page.goto('/session/e2e-main');
    const pane = page.locator('.chat-messages-pane');
    await expect(page.getByText('Rich row 59', { exact: true })).toBeVisible();
    await pane.evaluate(element => { element.scrollTop = 0; });
    await expect(page.getByText('Loading older messages...', { exact: true })).toBeAttached();
    emit({ kind: 'stream_delta', sessionId: 'e2e-main', provider: 'codex', content: 'Concurrent stream output\n\n' });
    // A tail outside the lazy viewport band keeps its wrapper while its Markdown content is deliberately unmounted.
    await expect(rowFor(pane, '__streaming_e2e-main')).toBeAttached();
    releaseOlder();
    await expect(pane.locator('[data-message-ids]')).toHaveCount(41);
    await expect.poll(async () => Math.abs(await offsetOf(rowFor(pane, 'rich-40')) - 56)).toBeLessThanOrEqual(2);
    await pane.evaluate(element => { element.scrollTop = 0; });
    await pane.hover(); await page.mouse.wheel(0, -80);
    await expect(pane.locator('[data-message-ids]')).toHaveCount(61);
    const ids = await pane.locator('[data-message-ids]').evaluateAll(elements => elements.flatMap(element => JSON.parse((element as HTMLElement).dataset.messageIds!) as string[]).filter(id => id.startsWith('rich-')));
    expect(new Set(ids).size).toBe(60);
    expect(offsets).toEqual([0, 20, 40]);
  } finally { releaseOlder(); }
});
