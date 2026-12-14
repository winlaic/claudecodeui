import { expect, test } from '@playwright/test';
import type { APIRequestContext, BrowserContext, Page } from '@playwright/test';

test.use({ hasTouch: true, isMobile: true });

async function signIn(request: APIRequestContext, context: BrowserContext) {
  const credentials = { username: 'codex-e2e', password: 'local-browser-fixture-password' };
  let account = await (await request.post('http://127.0.0.1:3088/api/auth/login', { data: credentials })).json();
  if (!account.success) account = await (await request.post('http://127.0.0.1:3088/api/auth/register', { data: credentials })).json();
  expect(account.success).toBe(true);
  await request.post('http://127.0.0.1:3088/api/user/complete-onboarding', { headers: { Authorization: `Bearer ${account.token}` } });
  await context.addInitScript((token) => localStorage.setItem('auth-token', token), account.token);
  await context.route('https://fonts.googleapis.com/**', route => route.fulfill({ contentType: 'text/css', body: '' }));
}

async function shortHistory(page: Page, finalPage: number, finalPageIsLong = true, longPage = finalPage) {
  const reads: number[] = [];
  await page.route('**/api/providers/sessions/e2e-main/messages*', async route => {
    const cursor = new URL(route.request().url()).searchParams.get('cursor');
    const pageIndex = cursor ? Number(cursor.replace('viewport-page-', '')) : 0;
    reads.push(pageIndex);
    await route.fulfill({ json: { success: true, data: {
      messages: Array.from({ length: pageIndex >= longPage && finalPageIsLong ? 12 : 1 }, (_, index) => ({
        id: `viewport-${pageIndex}-${index}`, sessionId: 'e2e-main', provider: 'codex', kind: 'text', role: 'assistant',
        content: `Viewport page ${pageIndex} row ${index}${pageIndex >= longPage && finalPageIsLong ? '\n\nA longer historical paragraph.\n\n'.repeat(4) : ''}`,
        timestamp: new Date(Date.UTC(2026, 11, 11, 0, (10 - pageIndex) * 10, index)).toISOString(),
      })),
      totalKnown: false, hasMore: pageIndex < finalPage,
      cursor: pageIndex < finalPage ? `viewport-page-${pageIndex + 1}` : null, historyVersion: 0,
    } } });
  });
  return reads;
}

async function geometry(page: Page) {
  return page.locator('.chat-messages-pane').evaluate(element => {
    const style = getComputedStyle(element);
    const topInset = Number.parseFloat(style.scrollPaddingTop) || 0;
    const bottomInset = Number.parseFloat(style.scrollPaddingBottom) || 0;
    const first = element.querySelector('[data-message-ids]');
    return {
      scrollTop: element.scrollTop, scrollHeight: element.scrollHeight, clientHeight: element.clientHeight,
      contentHeight: element.querySelector('.chat-content-width')!.getBoundingClientRect().height,
      distanceFromBottom: element.scrollHeight - element.clientHeight - element.scrollTop,
      messageCount: element.querySelectorAll('[data-message-ids]').length,
      readingHeight: element.clientHeight - topInset - bottomInset,
      buffer: first ? Math.max(0, element.getBoundingClientRect().top + element.clientTop + topInset - first.getBoundingClientRect().top) : 0,
    };
  });
}

for (const viewport of [{ width: 768, height: 1024 }, { width: 820, height: 1180 }, { width: 1024, height: 1366 }]) {
  test(`short initial history fills the ${viewport.width}x${viewport.height} viewport without a gesture, including reload`, async ({ page, request, context }) => {
    await signIn(request, context);
    await page.setViewportSize(viewport);
    // History remains available after page 3: the viewport, rather than hasMore=false, must stop automatic loading.
    const reads = await shortHistory(page, 5, true, 3);
    await page.goto('/session/e2e-main');
    await expect(page.getByText('Viewport page 0 row 0', { exact: true })).toBeVisible();
    console.log(JSON.stringify({ event: 'first-short-page', viewport, reads, geometry: await geometry(page) }));
    await expect.poll(async () => { const size = await geometry(page); return size.buffer - size.readingHeight * 2; }).toBeGreaterThanOrEqual(0);
    await expect.poll(async () => (await geometry(page)).scrollHeight - (await geometry(page)).clientHeight).toBeGreaterThan(0);
    await expect.poll(async () => (await geometry(page)).distanceFromBottom).toBeLessThan(2);
    expect(reads.slice(0, 4)).toEqual([0, 1, 2, 3]);
    expect(new Set(reads).size).toBe(reads.length);
    expect(Math.max(...reads)).toBeLessThan(5);
    const loadedPages = [...reads];
    console.log(JSON.stringify({ event: 'viewport-filled', viewport, reads, geometry: await geometry(page) }));
    reads.length = 0;
    await page.reload();
    await expect.poll(() => reads.length).toBe(loadedPages.length);
    await expect.poll(async () => (await geometry(page)).distanceFromBottom).toBeLessThan(2);
    expect(reads).toEqual(loadedPages);
  });
}

test('a genuinely short conversation stops filling when older history is exhausted', async ({ page, context, request }) => {
  await signIn(request, context);
  await page.setViewportSize({ width: 820, height: 1180 });
  const reads = await shortHistory(page, 1, false);
  await page.goto('/session/e2e-main');
  await expect.poll(() => reads.length).toBe(2);
  await expect(page.getByText('Viewport page 1 row 0', { exact: true })).toBeVisible();
  const metrics = await geometry(page);
  expect(metrics.contentHeight).toBeLessThan(metrics.clientHeight);
  await page.setViewportSize({ width: 820, height: 1300 });
  await expect.poll(async () => (await geometry(page)).clientHeight).toBeGreaterThan(metrics.clientHeight);
  expect(reads).toEqual([0, 1]);
  console.log(JSON.stringify({ event: 'short-history-exhausted', reads, geometry: await geometry(page) }));
});

test('an increased tablet viewport resumes filling a previously scrollable page', async ({ page, context, request }) => {
  await signIn(request, context);
  await page.setViewportSize({ width: 820, height: 520 });
  const reads: number[] = [];
  await page.route('**/api/providers/sessions/e2e-main/messages*', async route => {
    const older = new URL(route.request().url()).searchParams.has('cursor');
    reads.push(older ? 1 : 0);
    await route.fulfill({ json: { success: true, data: {
      messages: Array.from({ length: older ? 12 : 4 }, (_, index) => ({
        id: `resized-${older ? 'older' : 'latest'}-${index}`, sessionId: 'e2e-main', provider: 'codex', kind: 'text', role: 'assistant',
        content: `Resized ${older ? 'older' : 'latest'} row ${index}${older ? '\n\nHistorical paragraph.\n\n'.repeat(4) : '\n\nInitial historical paragraph.\n\n'.repeat(5)}`,
        timestamp: new Date(Date.UTC(2026, 11, 11, 0, older ? 0 : 10, index)).toISOString(),
      })), hasMore: !older, cursor: older ? null : 'resized-older', totalKnown: false,
    } } });
  });
  await page.goto('/session/e2e-main');
  await expect(page.getByText('Resized latest row 3', { exact: true })).toBeVisible();
  const before = await geometry(page);
  expect(before.scrollHeight).toBeGreaterThan(before.clientHeight);
  expect(reads).toEqual([0]);
  await page.setViewportSize({ width: 820, height: 1180 });
  await expect.poll(() => reads.length).toBe(2);
  await expect.poll(async () => (await geometry(page)).distanceFromBottom).toBeLessThan(2);
  expect(reads).toEqual([0, 1]);
  console.log(JSON.stringify({ event: 'viewport-resize-fill', before, after: await geometry(page), reads }));
});
