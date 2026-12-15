import { expect, test } from '@playwright/test';
import type { APIRequestContext, BrowserContext } from '@playwright/test';

// Native scrollbar tests need the real scrollbar, which Playwright normally hides in headless mode.
test.use({ hasTouch: true, isMobile: true, launchOptions: { executablePath: process.env.CHROMIUM_EXECUTABLE,
  args: ['--no-sandbox', '--disable-dev-shm-usage'], ignoreDefaultArgs: ['--hide-scrollbars'] } });

async function signIn(request: APIRequestContext, context: BrowserContext) {
  const credentials = { username: 'codex-e2e', password: 'local-browser-fixture-password' };
  let account = await (await request.post('http://127.0.0.1:3088/api/auth/login', { data: credentials })).json();
  if (!account.success) account = await (await request.post('http://127.0.0.1:3088/api/auth/register', { data: credentials })).json();
  expect(account.success).toBe(true);
  await request.post('http://127.0.0.1:3088/api/user/complete-onboarding', { headers: { Authorization: `Bearer ${account.token}` } });
  await context.addInitScript(token => localStorage.setItem('auth-token', token), account.token);
}

test.describe('native sidebar scrollbar bounds', () => {
  test.use({ hasTouch: false, isMobile: false });
  for (const viewport of [{ width: 360, height: 780 }, { width: 820, height: 1180 }, { width: 1440, height: 900 }]) {
    for (const theme of ['light', 'dark'] as const) test(`native scrollbar stops above the sidebar overlay at ${viewport.width}px in ${theme}`, async ({ page, context, request }) => {
      await signIn(request, context);
      await page.setViewportSize(viewport);
      await page.emulateMedia({ colorScheme: theme });
      await page.route('https://fonts.googleapis.com/**', route => route.fulfill({ contentType: 'text/css', body: '' }));
      await page.route('**/api/providers/sessions/recent*', route => route.fulfill({ json: { success: true, data: {
        conversations: Array.from({ length: 80 }, (_, index) => ({ sessionId: `scrollbar-${index}`, provider: 'codex', projectId: null,
          projectDisplayName: 'Scrollbar project', sessionTitle: `Scrollbar conversation ${index}`, lastActivity: new Date().toISOString() })),
        total: 80, hasMore: false,
      } } }));
      await page.goto('/session/e2e-main');
      await expect(page.locator('[data-slot="composer-text-input"]')).toBeVisible();
      if (viewport.width < 768) await page.getByRole('button', { name: 'Open menu', exact: true }).click();
      await page.getByRole('button', { name: 'Conversations', exact: true }).click();
      const rows = page.getByTestId('recent-conversation-row');
      await expect(rows).toHaveCount(80);
      const scroller = page.locator('.liquid-sidebar .overflow-auto');
      const footer = page.locator('.liquid-sidebar-footer');
      const dragToVisibleEnd = async () => {
        await scroller.evaluate(element => { element.scrollTop = 0; });
        const area = (await scroller.boundingBox())!;
        const footerBounds = (await footer.boundingBox())!;
        const geometry = await scroller.evaluate(element => ({ gutter: (element as HTMLElement).offsetWidth - element.clientWidth,
          trackEndInset: getComputedStyle(element, '::-webkit-scrollbar-track').marginBottom, height: element.clientHeight, total: element.scrollHeight }));
        expect(geometry.gutter).toBeGreaterThan(0);
        const x = area.x + area.width - geometry.gutter / 2;
        await page.mouse.move(x, area.y + 8);
        await page.mouse.down();
        await page.mouse.move(x, footerBounds.y - 2, { steps: 20 });
        await page.mouse.up();
        const after = await scroller.evaluate(element => ({ top: element.scrollTop, gap: element.scrollHeight - element.clientHeight - element.scrollTop }));
        console.log(JSON.stringify({ event: 'native-sidebar-scrollbar-drag', viewport, theme, geometry, footerBounds, after }));
        expect(Number.parseFloat(geometry.trackEndInset)).toBeCloseTo(footerBounds.height, 0);
        await expect.poll(() => scroller.evaluate(element => element.scrollHeight - element.clientHeight - element.scrollTop)).toBeLessThanOrEqual(2);
        expect((await rows.last().boundingBox())!.y + (await rows.last().boundingBox())!.height).toBeLessThanOrEqual(footerBounds.y + 1);
      };
      await dragToVisibleEnd();
      const previousHeight = (await footer.boundingBox())!.height;
      await footer.evaluate(element => { element.style.paddingBottom = '40px'; });
      await expect.poll(async () => Number.parseFloat(await scroller.evaluate(element => getComputedStyle(element, '::-webkit-scrollbar-track').marginBottom)))
        .toBeGreaterThan(previousHeight);
      await dragToVisibleEnd();
    });
  }
});

for (const viewport of [{ width: 360, height: 780 }, { width: 820, height: 1180 }, { width: 1440, height: 900 }]) {
  test(`scrolling extends behind overlays and preserves reading at ${viewport.width}px`, async ({ page, request, context }) => {
    await signIn(request, context);
    await page.setViewportSize(viewport);
    await page.route('https://fonts.googleapis.com/**', route => route.fulfill({ contentType: 'text/css', body: '' }));
    await page.route('**/api/providers/sessions/e2e-main/messages*', route => route.fulfill({ json: { success: true, data: {
      messages: Array.from({ length: 20 }, (_, index) => ({ id: `overlay-${index}`, sessionId: 'e2e-main', provider: 'codex', kind: 'text',
        role: index % 2 ? 'assistant' : 'user', content: `Overlay message ${index}\n\n${'A long paragraph for reading while the translucent composer floats above the transcript.\n\n'.repeat(8)}`,
        timestamp: new Date(Date.UTC(2026, 11, 13, 0, 0, index)).toISOString() })), total: 20, hasMore: false, historyVersion: 0,
    } } }));
    await page.route('**/api/providers/sessions/recent*', route => route.fulfill({ json: { success: true, data: {
      conversations: Array.from({ length: 40 }, (_, index) => ({ sessionId: `overlay-list-${index}`, provider: 'codex', projectId: null,
        projectDisplayName: 'Overlay project', sessionTitle: `Overlay conversation ${index}`, lastActivity: new Date().toISOString() })),
      total: 40, hasMore: false,
    } } }));
    await page.goto('/session/e2e-main', { waitUntil: 'domcontentloaded' });
    const pane = page.locator('.chat-messages-pane');
    const input = page.locator('[data-slot="composer-text-input"]');
    await expect(input).toBeVisible();
    await expect(pane.locator('[data-message-ids]')).toHaveCount(20);
    const header = page.locator('.liquid-header');
    const headerBounds = (await header.boundingBox())!;
    const mainBounds = (await page.locator('.liquid-main').boundingBox())!;
    const paneBounds = (await pane.boundingBox())!;
    console.log(JSON.stringify({ event: 'header-overlay-geometry', viewport, headerBounds, mainBounds, paneBounds }));
    expect(paneBounds.y - mainBounds.y).toBeLessThanOrEqual(1);
    expect(await page.evaluate(({ x, y }) => document.elementsFromPoint(x, y).some(element => element.classList.contains('chat-messages-pane')),
      { x: headerBounds.x + headerBounds.width / 2, y: headerBounds.y + headerBounds.height / 2 })).toBe(true);
    await pane.evaluate(element => { element.scrollTop = 0; });
    await expect.poll(async () => (await pane.locator('[data-message-ids]').first().boundingBox())!.y).toBeGreaterThanOrEqual(headerBounds.y + headerBounds.height);
    await pane.evaluate(element => { element.scrollTop = element.scrollHeight; });
    const metrics = () => pane.evaluate(element => ({ top: element.scrollTop,
      gap: element.scrollHeight - element.clientHeight - element.scrollTop,
      reserve: getComputedStyle(element.closest('.scroll-overlay-layout')!).getPropertyValue('--scroll-overlay-height') }));
    await expect.poll(async () => (await metrics()).gap).toBeLessThanOrEqual(2);
    const frames = pane.evaluate(async element => {
      const samples: number[] = [];
      element.setAttribute('data-overlay-recording', 'true');
      for (let frame = 0; frame < 24; frame++) {
        await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
        samples.push(element.scrollHeight - element.clientHeight - element.scrollTop);
      }
      element.removeAttribute('data-overlay-recording');
      return samples;
    });
    await expect(pane).toHaveAttribute('data-overlay-recording', 'true');
    await page.locator('.scroll-overlay-footer').filter({ has: input }).evaluate(footer => { footer.style.paddingTop = '40px'; });
    const gaps = await frames;
    console.log(JSON.stringify({ event: 'overlay-resize-follow', viewport, gaps, after: await metrics() }));
    expect(Math.max(...gaps)).toBeLessThanOrEqual(2);
    const tail = pane.locator('[data-message-ids*="overlay-19"]');
    expect((await tail.boundingBox())!.y + (await tail.boundingBox())!.height).toBeLessThanOrEqual((await page.locator('.liquid-input').boundingBox())!.y);

    await pane.evaluate(element => { element.scrollTop -= 700; });
    await expect.poll(async () => (await metrics()).gap).toBeGreaterThan(600);
    const anchor = await pane.evaluate(element => {
      const top = element.getBoundingClientRect().top;
      const readingTop = top + Number.parseFloat(getComputedStyle(element).scrollPaddingTop);
      const row = Array.from(element.querySelectorAll<HTMLElement>('[data-message-ids]')).find(row => row.getBoundingClientRect().bottom > readingTop + 30)!;
      return { key: row.dataset.scrollKey, offset: row.getBoundingClientRect().top - top };
    });
    await input.fill(Array.from({ length: 200 }, (_, index) => `Expanded prompt line ${index}`).join('\n'));
    await expect.poll(() => pane.evaluate((element, saved) => {
      const row = Array.from(element.querySelectorAll<HTMLElement>('[data-message-ids]')).find(row => row.dataset.scrollKey === saved.key)!;
      return Math.abs(row.getBoundingClientRect().top - element.getBoundingClientRect().top - saved.offset);
    }, anchor)).toBeLessThanOrEqual(2);
    await header.evaluate(element => { element.style.paddingBottom = '40px'; });
    await expect.poll(async () => Number.parseFloat(await pane.evaluate(element => getComputedStyle(element).scrollPaddingTop)))
      .toBeGreaterThan(headerBounds.height);
    await expect.poll(() => pane.evaluate((element, saved) => {
      const row = Array.from(element.querySelectorAll<HTMLElement>('[data-message-ids]')).find(row => row.dataset.scrollKey === saved.key)!;
      return Math.abs(row.getBoundingClientRect().top - element.getBoundingClientRect().top - saved.offset);
    }, anchor)).toBeLessThanOrEqual(2);
    const inputBounds = (await page.locator('.liquid-input').boundingBox())!;
    const behindInput = await page.evaluate(({ x, y }) => document.elementsFromPoint(x, y).some(element => element.classList.contains('chat-messages-pane')),
      { x: inputBounds.x + inputBounds.width / 2, y: inputBounds.y + 12 });
    expect(behindInput).toBe(true);
    const edgeHit = await pane.evaluate(element => {
      const rect = element.getBoundingClientRect();
      // Stay above the workspace's rounded corner while probing the vertical scrollbar region.
      const hit = document.elementFromPoint(rect.right - 2, rect.bottom - 48);
      return { reachesViewport: hit === element || element.contains(hit), hitClass: hit?.getAttribute('class') };
    });
    console.log(JSON.stringify({ event: 'overlay-edge-scroll-hit', viewport, edgeHit }));
    expect(edgeHit.reachesViewport).toBe(true);

    if (viewport.width < 768) await page.getByRole('button', { name: 'Open menu', exact: true }).click();
    await page.getByRole('button', { name: 'Conversations', exact: true }).click();
    const sidebarScroller = page.locator('.liquid-sidebar .overflow-auto');
    const sidebarFooter = page.locator('.liquid-sidebar-footer');
    const rows = page.getByTestId('recent-conversation-row');
    await expect(rows).toHaveCount(40);
    await sidebarScroller.evaluate(element => { element.scrollTop = element.scrollHeight; });
    expect((await rows.last().boundingBox())!.y + (await rows.last().boundingBox())!.height).toBeLessThanOrEqual((await sidebarFooter.boundingBox())!.y + 1);
    await sidebarScroller.evaluate(element => { element.scrollTop = 400; });
    const before = (await rows.first().boundingBox())!.y;
    await sidebarFooter.evaluate(element => { element.style.paddingBottom = '40px'; });
    await expect.poll(async () => Math.abs((await rows.first().boundingBox())!.y - before)).toBeLessThanOrEqual(2);
    const footerBounds = (await sidebarFooter.boundingBox())!;
    expect(await page.evaluate(({ x, y }) => document.elementsFromPoint(x, y).some(element => element.classList.contains('overflow-auto')),
      { x: footerBounds.x + footerBounds.width / 2, y: footerBounds.y + 12 })).toBe(true);
    expect((await sidebarScroller.boundingBox())!.y + (await sidebarScroller.boundingBox())!.height).toBeLessThanOrEqual(viewport.height);
    const sidebarEdge = await sidebarScroller.evaluate(element => {
      const rect = element.getBoundingClientRect();
      // Desktop's native sidebar resize handle owns its own edge; probe the scroll margin just inside it.
      const resizeHandle = element.closest('.liquid-sidebar-frame')?.querySelector('[role="separator"]');
      const x = Math.min(rect.right - 2, resizeHandle ? resizeHandle.getBoundingClientRect().left - 2 : rect.right - 2);
      const hit = document.elementFromPoint(x, rect.bottom - 48);
      return { reachesViewport: hit === element || element.contains(hit), hitClass: hit?.getAttribute('class') };
    });
    console.log(JSON.stringify({ event: 'sidebar-overlay-edge-scroll-hit', viewport, sidebarEdge }));
    expect(sidebarEdge.reachesViewport).toBe(true);
  });
}
