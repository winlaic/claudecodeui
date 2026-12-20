import { expect, test } from '@playwright/test';
import type { APIRequestContext, BrowserContext } from '@playwright/test';

async function signIn(request: APIRequestContext, context: BrowserContext) {
  const credentials = { username: 'codex-e2e', password: 'local-browser-fixture-password' };
  let account = await (await request.post('http://127.0.0.1:3088/api/auth/login', { data: credentials })).json();
  if (!account.success) account = await (await request.post('http://127.0.0.1:3088/api/auth/register', { data: credentials })).json();
  expect(account.success).toBe(true);
  await request.post('http://127.0.0.1:3088/api/user/complete-onboarding', { headers: { Authorization: `Bearer ${account.token}` } });
  await context.addInitScript((token) => localStorage.setItem('auth-token', token), account.token);
  await context.route('https://fonts.googleapis.com/**', route => route.fulfill({ contentType: 'text/css', body: '' }));
}

for (const width of [390, 1440]) test(`a short conversation rests above the composer and shares the sidebar scrollbar at ${width}px`, async ({ page, context, request }) => {
  await signIn(request, context); await page.setViewportSize({ width, height: 900 });
  await page.route('**/api/providers/sessions/e2e-main/messages*', route => route.fulfill({ json: { success: true, data: {
    messages: [{ id: 'short-reply', sessionId: 'e2e-main', provider: 'codex', kind: 'text', role: 'assistant', content: 'A short reply.', timestamp: '2026-12-20T00:00:00Z' }],
    total: 1, hasMore: false,
  } } }));
  await page.goto('/session/e2e-main');
  const pane = page.locator('.chat-messages-pane');
  await expect(page.getByText('A short reply.', { exact: true })).toBeVisible();
  for (const dark of [false, true]) {
    await page.evaluate(dark => document.documentElement.classList.toggle('dark', dark), dark);
    const layout = await pane.evaluate(element => {
      const row = element.querySelector<HTMLElement>('[data-message-ids]')!;
      const footer = element.closest('.scroll-overlay-layout')!.querySelector<HTMLElement>('[data-scroll-overlay-footer]')!;
      const sidebar = document.querySelector<HTMLElement>('.sidebar-list-material > div')!;
      const thumb = (target: Element) => {
        const style = getComputedStyle(target, '::-webkit-scrollbar-thumb');
        return { color: style.backgroundColor, radius: style.borderRadius, border: style.borderWidth, clip: style.backgroundClip };
      };
      return { gap: footer.getBoundingClientRect().top - row.getBoundingClientRect().bottom,
        scrollable: element.scrollHeight - element.clientHeight, conversation: thumb(element), sidebar: thumb(sidebar) };
    });
    expect(layout.scrollable).toBeLessThanOrEqual(1);
    expect(layout.gap).toBeGreaterThanOrEqual(0);
    expect(layout.gap).toBeLessThanOrEqual(20);
    expect(layout.conversation).toEqual(layout.sidebar);
    await expect(page.getByRole('button', { name: 'Scroll to bottom', exact: true })).toBeHidden();
    await page.screenshot({ path: `tmp/chat-short-${width}-${dark ? 'dark' : 'light'}.png` });
  }
});

for (const width of [390, 1440]) for (const toolName of ['Edit', 'Write', 'Bash']) {
  test(`${toolName} expands downward and collapses under the same pointer at ${width}px`, async ({ page, context, request }) => {
    await signIn(request, context);
    await page.setViewportSize({ width, height: 900 });
    const toolInput = toolName === 'Bash' ? { command: 'echo ready', description: 'Check disclosure layout' }
      : { file_path: '/repo/layout.ts', old_string: 'before', new_string: 'after', content: 'New file content\n'.repeat(30) };
    const base = { sessionId: 'e2e-main', provider: 'codex', role: 'assistant', timestamp: '2026-12-20T00:00:00Z' };
    await page.route('**/api/providers/sessions/e2e-main/messages*', route => route.fulfill({ json: { success: true, data: {
      messages: [
        ...Array.from({ length: 12 }, (_, index) => ({ ...base, id: `prose-${index}`, kind: 'text',
          content: `Earlier paragraph ${index}\n\n${'A paragraph above the tool card.\n\n'.repeat(3)}` })),
        { ...base, id: 'tool-call', kind: 'tool_use', toolId: 'layout-tool', toolName, toolInput },
        { ...base, id: 'tool-result', kind: 'tool_result', toolId: 'layout-tool', content: 'Command output\n'.repeat(30) },
      ], total: 14, hasMore: false,
    } } }));
    await page.goto('/session/e2e-main');
    const pane = page.locator('.chat-messages-pane');
    const header = pane.locator('.transcript-disclosure-header').last();
    const trigger = toolName === 'Bash' ? header : header.locator('[aria-expanded]');
    await expect(trigger).toHaveAttribute('aria-expanded', 'false');
    await expect.poll(() => pane.evaluate(element => element.scrollHeight - element.clientHeight - element.scrollTop)).toBeLessThan(2);
    const rect = (await header.boundingBox())!;
    const point = { x: rect.x + rect.width * 0.7, y: rect.y + rect.height / 2 };
    await page.mouse.click(point.x, point.y);
    await expect(trigger).toHaveAttribute('aria-expanded', 'true');
    await page.waitForTimeout(350); // Include the grid transition and ResizeObserver callbacks.
    expect(Math.abs((await header.boundingBox())!.y - rect.y)).toBeLessThan(2);
    if (toolName !== 'Bash') {
      const file = header.getByRole('button', { name: 'layout.ts', exact: true });
      expect((await file.boundingBox())!.width).toBeLessThan(rect.width / 2);
      expect(await file.evaluate(element => getComputedStyle(element).textDecorationLine)).toContain('underline');
    }
    await page.mouse.click(point.x, point.y);
    await expect(trigger).toHaveAttribute('aria-expanded', 'false');
    await page.waitForTimeout(350);
    expect(Math.abs((await header.boundingBox())!.y - rect.y)).toBeLessThan(2);
    await expect(page.getByRole('button', { name: 'Scroll to bottom', exact: true })).toBeHidden();
    await pane.locator('[data-message-ids]').last().evaluate(element => {
      const extra = document.createElement('div'); extra.style.height = '120px'; element.appendChild(extra);
    });
    await expect.poll(() => pane.evaluate(element => element.scrollHeight - element.clientHeight - element.scrollTop)).toBeLessThan(2);
  });
}

for (const scrollBack of [0, 1800, 8000, 24000]) test(`switching back paints the saved ${scrollBack ? `${scrollBack}px reading anchor` : 'bottom'} without intermediate scroll positions`, async ({ page, context, request }) => {
  await signIn(request, context);
  for (const session of ['e2e-main', 'e2e-reverted']) await page.route(`**/api/providers/sessions/${session}/messages*`, route => route.fulfill({ json: { success: true, data: {
    messages: Array.from({ length: 160 }, (_, index) => ({ id: `${session}-${index}`, sessionId: session, provider: 'codex', kind: 'text', role: 'assistant',
      content: `${session} anchor ${index}\n\n${'A paragraph for restoring a reader position.\n\n'.repeat(session === 'e2e-main' ? 5 : 2)}`,
      timestamp: new Date(Date.UTC(2026, 11, 11, 0, 0, index)).toISOString() })), total: 160, hasMore: false,
  } } }));
  await page.goto('/session/e2e-main');
  const pane = page.locator('.chat-messages-pane');
  await expect(page.getByText('e2e-main anchor 159', { exact: true })).toBeVisible();
  await expect.poll(() => pane.evaluate(element => element.scrollHeight - element.clientHeight - element.scrollTop)).toBeLessThan(2);
  if (scrollBack) {
    await pane.hover(); await page.mouse.wheel(0, -scrollBack);
    await expect(page.getByRole('button', { name: 'Scroll to bottom', exact: true })).toBeVisible();
    await page.waitForTimeout(300); // Let native input and lazy row mounting settle before choosing A.
  }
  const saved = await pane.evaluate(element => {
    const top = element.getBoundingClientRect().top + Number.parseFloat(getComputedStyle(element).scrollPaddingTop || '0');
    const row = Array.from(element.querySelectorAll<HTMLElement>('[data-message-ids]')).find(row => row.getBoundingClientRect().bottom > top)!;
    return { id: JSON.parse(row.dataset.messageIds!)[0] as string, offset: row.getBoundingClientRect().top - element.getBoundingClientRect().top };
  });
  await page.locator('a[href="/session/e2e-reverted"]').click();
  await expect(page.getByText('e2e-reverted anchor 159', { exact: true })).toBeVisible();
  const samples = await page.evaluate(async ({ saved }) => {
    const samples: { bottom: number; offset: number | null }[] = [];
    const back = document.querySelector<HTMLAnchorElement>('a[href="/session/e2e-main"]')!;
    back.click();
    for (let frame = 0; frame < 120; frame++) {
      await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
      const pane = document.querySelector<HTMLElement>('.chat-messages-pane');
      const row = pane && Array.from(pane.querySelectorAll<HTMLElement>('[data-message-ids]')).find(row => JSON.parse(row.dataset.messageIds!).includes(saved.id));
      // Inspect every frame in which this conversation's content can actually be painted.
      const visibleContent = pane?.textContent?.includes('e2e-main anchor');
      if (pane && visibleContent && getComputedStyle(pane).visibility !== 'hidden') samples.push({
        bottom: pane.scrollHeight - pane.clientHeight - pane.scrollTop,
        offset: row ? row.getBoundingClientRect().top - pane.getBoundingClientRect().top : null,
      });
    }
    return samples;
  }, { saved });
  expect(samples.length).toBeGreaterThan(100);
  const drift = samples.map(sample => scrollBack ? sample.offset === null ? Infinity : Math.abs(sample.offset - saved.offset) : sample.bottom);
  expect(Math.max(...drift), JSON.stringify({ saved, samples })).toBeLessThan(3);
});

for (const delayedLayout of [false, true]) test(`session switching follows the latest row with equal page sizes${delayedLayout ? ' and delayed content layout' : ''}`, async ({ page, context, request }) => {
  await signIn(request, context);
  for (const session of ['e2e-main', 'e2e-reverted']) await page.route(`**/api/providers/sessions/${session}/messages*`, (route) => route.fulfill({ json: { success: true, data: {
    messages: Array.from({ length: 20 }, (_, index) => ({ id: `${session}-${index}`, sessionId: session, provider: 'codex', kind: 'text', role: 'assistant',
      content: `${session} row ${index}\n\n${'A transcript paragraph with enough content to occupy real layout space.\n\n'.repeat(session === 'e2e-main' ? 2 : 6)}`,
      timestamp: new Date(Date.UTC(2026, 11, 11, 0, 0, index)).toISOString() })), total: 20, hasMore: false, historyVersion: 0,
  } } }));
  const pane = page.locator('.chat-messages-pane');
  const metrics = () => pane.evaluate((element) => ({ top: element.scrollTop, height: element.scrollHeight, viewport: element.clientHeight, bottom: element.scrollHeight - element.clientHeight - element.scrollTop }));
  await page.goto('/session/e2e-main');
  await expect(page.getByText('e2e-main row 19', { exact: true })).toBeVisible();
  await expect.poll(async () => (await metrics()).bottom).toBeLessThan(2);
  await pane.hover();
  await page.mouse.wheel(0, -800);
  await expect.poll(async () => (await metrics()).bottom).toBeGreaterThan(300);
  await page.locator('a[href="/session/e2e-reverted"]').click();
  await expect(page.getByText('e2e-reverted row 19', { exact: true })).toBeVisible();
  await page.waitForTimeout(600);
  if (delayedLayout) {
    // A late renderer can expand an already loaded row without adding a message.
    await pane.locator('[data-message-ids]').last().evaluate((element) => {
      const content = document.createElement('div'); content.style.height = '320px'; element.appendChild(content);
    });
    await page.waitForTimeout(200);
  }
  await expect.poll(async () => (await metrics()).bottom).toBeLessThan(2);
  await pane.hover();
  await page.mouse.wheel(0, -100);
  await expect.poll(async () => (await metrics()).bottom).toBeGreaterThan(50);
});

test('near-bottom wheel input does not snap, while overshooting the bottom resumes following', async ({ page, context, request }) => {
  await signIn(request, context);
  await page.route('**/api/providers/sessions/e2e-main/messages*', route => route.fulfill({ json: { success: true, data: {
    messages: Array.from({ length: 20 }, (_, index) => ({ id: `wheel-${index}`, sessionId: 'e2e-main', provider: 'codex', kind: 'text', role: 'assistant',
      content: `Wheel row ${index}\n\n${'A paragraph for reading near the end of a conversation.\n\n'.repeat(4)}`,
      timestamp: new Date(Date.UTC(2026, 11, 11, 0, 0, index)).toISOString() })), total: 20, hasMore: false,
  } } }));
  await page.goto('/session/e2e-main');
  const pane = page.locator('.chat-messages-pane');
  const distance = () => pane.evaluate(element => element.scrollHeight - element.clientHeight - element.scrollTop);
  const jump = page.getByRole('button', { name: 'Scroll to bottom', exact: true });
  await expect(page.getByText('Wheel row 19', { exact: true })).toBeVisible();
  await expect.poll(distance).toBeLessThan(2);
  await pane.evaluate(element => { element.scrollTop -= 70; });
  await expect(jump).toBeVisible();
  await pane.hover();
  await page.mouse.wheel(0, 40);
  await expect.poll(distance).toBeLessThan(40);
  // Let the wheel and any resulting layout commits settle before checking for an unwanted snap.
  await page.waitForTimeout(250);
  expect(await distance()).toBeGreaterThan(20);
  await expect(jump).toBeVisible();
  await page.mouse.wheel(0, 100); // More than the remaining distance must still reach and lock the bottom.
  await expect.poll(distance).toBeLessThan(2);
  await expect(jump).toBeHidden();
  await pane.locator('[data-message-ids]').last().evaluate(element => {
    const extra = document.createElement('div'); extra.style.height = '120px'; element.appendChild(extra);
  });
  await expect.poll(distance).toBeLessThan(2);
});

test('a previous conversation page cannot defer its scroll restoration until the next wheel event', async ({ page, context, request }) => {
  await signIn(request, context);
  let releaseOlder!: () => void;
  const olderReady = new Promise<void>((resolve) => { releaseOlder = resolve; });
  let olderStarted = false;
  const rows = (session: string, start: number, count: number) => Array.from({ length: count }, (_, index) => ({
    id: `${session}-${start + index}`, sessionId: session, provider: 'codex', kind: 'text', role: 'assistant',
    content: `${session} row ${start + index}\n\n${'A paragraph of transcript content.\n\n'.repeat(session === 'e2e-main' ? 2 : 8)}`,
    timestamp: new Date(Date.UTC(2026, 11, 11, 0, 0, start + index)).toISOString(),
  }));
  await page.route('**/api/providers/sessions/e2e-main/messages*', async (route) => {
    const older = Number(new URL(route.request().url()).searchParams.get('offset') ?? 0) > 0;
    if (older) { olderStarted = true; await olderReady; }
    await route.fulfill({ json: { success: true, data: { messages: rows('e2e-main', older ? 0 : 20, 20), total: 40, hasMore: !older } } });
  });
  await page.route('**/api/providers/sessions/e2e-reverted/messages*', (route) => route.fulfill({ json: { success: true, data: {
    messages: rows('e2e-reverted', 0, 20), total: 20, hasMore: false,
  } } }));
  const pane = page.locator('.chat-messages-pane');
  const metrics = () => pane.evaluate((element) => ({ top: element.scrollTop, height: element.scrollHeight, viewport: element.clientHeight, bottom: element.scrollHeight - element.clientHeight - element.scrollTop }));
  await page.goto('/session/e2e-main');
  await expect(page.getByText('e2e-main row 39', { exact: true })).toBeVisible();
  await pane.evaluate((element) => { element.scrollTop = 0; });
  await expect.poll(() => olderStarted).toBe(true);
  await page.locator('a[href="/session/e2e-reverted"]').click();
  await expect(page.getByText('e2e-reverted row 19', { exact: true })).toBeVisible();
  releaseOlder();
  await page.waitForTimeout(600);
  await expect.poll(async () => (await metrics()).bottom).toBeLessThan(2);
  await pane.hover();
  await page.mouse.wheel(0, -60);
  await page.waitForTimeout(200);
  expect((await metrics()).bottom).toBeLessThan(100);
  expect((await metrics()).bottom).toBeGreaterThan(20);
});

test('an unseen conversation fills its short history buffer while staying at the tail', async ({ page, context, request }) => {
  await signIn(request, context);
  let releaseFirst!: () => void;
  const firstReady = new Promise<void>((resolve) => { releaseFirst = resolve; });
  let olderReads = 0;
  for (const session of ['e2e-main', 'e2e-reverted']) await page.route(`**/api/providers/sessions/${session}/messages*`, async (route) => {
    const url = new URL(route.request().url());
    const older = url.searchParams.has('cursor') || Number(url.searchParams.get('offset') ?? 0) > 0;
    if (session === 'e2e-reverted') {
      if (older) olderReads++;
      else await firstReady;
    }
    await route.fulfill({ json: { success: true, data: {
      messages: Array.from({ length: 20 }, (_, index) => ({ id: `${session}-${older ? index : 20 + index}`, sessionId: session, provider: 'codex', kind: 'text', role: 'assistant',
        content: `${session} row ${older ? index : 20 + index}`, timestamp: new Date(Date.UTC(2026, 11, 11, 0, 0, older ? index : 20 + index)).toISOString() })),
      total: 40, hasMore: session === 'e2e-reverted' && !older, cursor: session === 'e2e-reverted' && !older ? 'before-first-page' : null,
    } } });
  });
  const pane = page.locator('.chat-messages-pane');
  await page.goto('/session/e2e-main');
  await expect(page.getByText('e2e-main row 39', { exact: true })).toBeVisible();
  const geometry = await pane.evaluate((element) => ({ height: element.scrollHeight, viewport: element.clientHeight }));
  const viewport = page.viewportSize()!;
  // Keep a short but scrollable initial page: buffering must now replenish it before any upward gesture.
  await page.setViewportSize({ width: viewport.width, height: viewport.height + geometry.height - geometry.viewport - 48 });
  await page.locator('a[href="/session/e2e-reverted"]').click();
  await expect(page.getByText('Loading session messages...', { exact: true })).toBeVisible();
  releaseFirst();
  await expect(page.getByText('e2e-reverted row 39', { exact: true })).toBeVisible();
  await expect.poll(() => olderReads).toBe(1);
  await expect.poll(() => pane.evaluate(element => element.scrollHeight - element.clientHeight - element.scrollTop)).toBeLessThanOrEqual(2);
  const metrics = await pane.evaluate((element) => ({ top: element.scrollTop, bottom: element.scrollHeight - element.clientHeight - element.scrollTop }));
  expect(olderReads).toBe(1);
  expect(metrics.top).toBeGreaterThan(0);
  expect(metrics.bottom).toBeLessThan(2);
  await pane.hover();
  await page.mouse.wheel(0, -80);
  expect(olderReads).toBe(1);
});

for (const scrollBack of [false, true]) test(`older pagination preserves the latest viewport${scrollBack ? ' after the user scrolls back during loading' : ' without further scrolling'}`, async ({ page, context, request }) => {
  await signIn(request, context);
  let releaseOlder!: () => void;
  const olderReady = new Promise<void>((resolve) => { releaseOlder = resolve; });
  let olderStarted = false;
  await page.route('**/api/providers/sessions/e2e-main/messages*', async (route) => {
    const url = new URL(route.request().url());
    const older = url.searchParams.has('cursor') || Number(url.searchParams.get('offset') ?? 0) > 0;
    if (older) { olderStarted = true; await olderReady; }
    await route.fulfill({ json: { success: true, data: {
      messages: Array.from({ length: 20 }, (_, index) => ({ id: `stable-row-${older ? index : 20 + index}`, sessionId: 'e2e-main', provider: 'codex', kind: 'text', role: 'assistant',
        content: `Stable row ${older ? index : 20 + index}\n\n${'A paragraph with enough transcript content to occupy real layout space.\n\n'.repeat(4)}`,
        timestamp: new Date(Date.UTC(2026, 11, 11, 0, 0, older ? index : 20 + index)).toISOString() })),
      total: 40, hasMore: !older,
    } } });
  });
  await page.goto('/session/e2e-main');
  const pane = page.locator('.chat-messages-pane');
  await expect(page.getByText('Stable row 39', { exact: true })).toBeVisible();
  const readViewport = (moveToTop = false) => pane.evaluate((element, move) => {
    if (move) element.scrollTop = 0;
    const top = element.getBoundingClientRect().top;
    const anchor = Array.from(element.querySelectorAll<HTMLElement>('[data-message-ids]')).find(row => row.getBoundingClientRect().bottom > top)!;
    return { timestamp: anchor.getAttribute('data-message-timestamp'), offset: anchor.getBoundingClientRect().top - top, scrollTop: element.scrollTop };
  }, moveToTop);
  await readViewport(true);
  await expect.poll(() => olderStarted).toBe(true);
  await expect(page.getByText('Loading older messages...', { exact: true })).toBeVisible();
  if (scrollBack) {
    await pane.hover();
    await page.mouse.wheel(0, 700);
    await expect.poll(() => pane.evaluate(element => element.scrollTop)).toBeGreaterThan(500);
  }
  // Preserve the current reading position after the loading area has appeared, including when there is no further scrolling.
  const before = await readViewport();
  releaseOlder();
  await expect(pane.locator('[data-message-ids]')).toHaveCount(40);
  await page.waitForTimeout(500);
  const after = await pane.evaluate((element, timestamp) => {
    const row = Array.from(element.querySelectorAll<HTMLElement>('[data-message-ids]')).find(row => row.getAttribute('data-message-timestamp') === timestamp)!;
    return { offset: row.getBoundingClientRect().top - element.getBoundingClientRect().top, scrollTop: element.scrollTop };
  }, before.timestamp);
  console.log(JSON.stringify({ scrollBack, before, after, anchorShift: after.offset - before.offset }));
  expect(Math.abs(after.offset - before.offset)).toBeLessThan(3);
});
