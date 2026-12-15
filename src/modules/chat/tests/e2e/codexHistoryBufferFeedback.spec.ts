import { expect, test } from '@playwright/test';
import type { APIRequestContext, BrowserContext, Page } from '@playwright/test';

test.use({ hasTouch: true, isMobile: true });

async function signIn(request: APIRequestContext, context: BrowserContext) {
  const credentials = { username: 'codex-e2e', password: 'local-browser-fixture-password' };
  let account = await (await request.post('http://127.0.0.1:3088/api/auth/login', { data: credentials })).json();
  if (!account.success) account = await (await request.post('http://127.0.0.1:3088/api/auth/register', { data: credentials })).json();
  expect(account.success).toBe(true);
  await request.post('http://127.0.0.1:3088/api/user/complete-onboarding', { headers: { Authorization: `Bearer ${account.token}` } });
  await context.addInitScript(token => localStorage.setItem('auth-token', token), account.token);
  await context.route('https://fonts.googleapis.com/**', route => route.fulfill({ contentType: 'text/css', body: '' }));
}

async function metrics(page: Page) {
  return page.locator('.chat-messages-pane').evaluate(element => {
    const style = getComputedStyle(element);
    const topInset = Number.parseFloat(style.scrollPaddingTop) || 0;
    const bottomInset = Number.parseFloat(style.scrollPaddingBottom) || 0;
    const first = element.querySelector('[data-message-ids]')!;
    return { top: element.scrollTop, readingHeight: element.clientHeight - topInset - bottomInset,
      buffer: Math.max(0, element.getBoundingClientRect().top + element.clientTop + topInset - first.getBoundingClientRect().top),
      bottom: element.scrollHeight - element.clientHeight - element.scrollTop };
  });
}

function rows(start: number, count: number, paragraphs = 4) {
  return Array.from({ length: count }, (_, index) => ({ id: `feedback-${start + index}`, sessionId: 'e2e-main', provider: 'codex',
    kind: 'text', role: (start + index) % 2 ? 'assistant' : 'user',
    content: `Buffered row ${start + index}\n\n${'Historical paragraph for the buffer.\n\n'.repeat(paragraphs)}`,
    timestamp: new Date(Date.UTC(2026, 11, 14, 0, 0, start + index)).toISOString() }));
}

test('initial history fills two reading viewports above the visible page at 820px', async ({ page, request, context }) => {
  await signIn(request, context);
  await page.setViewportSize({ width: 820, height: 1180 });
  const reads: number[] = [];
  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/api/providers/sessions/e2e-main/messages*', async route => {
    const index = new URL(route.request().url()).searchParams.has('cursor') ? 1 : 0;
    reads.push(index);
    if (index) await pending;
    return route.fulfill({ json: { success: true, data: { messages: rows(index ? 0 : 12, 12, 3), totalKnown: false,
      hasMore: index === 0, cursor: index === 0 ? 'feedback-older' : null, historyVersion: 0 } } });
  });
  await page.goto('/session/e2e-main');
  const pane = page.locator('.chat-messages-pane');
  await expect(pane.locator('[data-message-ids]')).toHaveCount(12);
  const initial = await metrics(page);
  expect(initial.buffer).toBeGreaterThan(initial.readingHeight);
  expect(initial.buffer).toBeLessThan(initial.readingHeight * 2);
  await expect.poll(() => reads.includes(1)).toBe(true);
  release();
  await expect(pane.locator('[data-message-ids]')).toHaveCount(24);
  const geometry = await metrics(page);
  expect(geometry.buffer).toBeGreaterThanOrEqual(geometry.readingHeight * 2);
  expect(geometry.bottom).toBeLessThanOrEqual(2);
  expect(reads).toEqual([0, 1]);
});

for (const viewport of [{ width: 390, height: 900 }, { width: 820, height: 1180 }, { width: 1440, height: 900 }]) for (const theme of ['light', 'dark'] as const) {
  test(`history loading stays silent until the buffer is exhausted at ${viewport.width}px in ${theme}`, async ({ page, request, context }) => {
    await signIn(request, context);
    await page.setViewportSize(viewport);
    await page.emulateMedia({ colorScheme: theme });
    let release!: () => void;
    const pending = new Promise<void>(resolve => { release = resolve; });
    const reads: number[] = [];
    await page.route('**/api/providers/sessions/e2e-main/messages*', async route => {
      const index = new URL(route.request().url()).searchParams.has('cursor') ? 1 : 0;
      reads.push(index);
      if (index) await pending;
      await route.fulfill({ json: { success: true, data: { messages: rows(index ? 0 : 40, 40), totalKnown: false,
        hasMore: index === 0, cursor: index === 0 ? 'feedback-older' : null, historyVersion: 0 } } });
    });
    await page.goto('/session/e2e-main');
    await expect.poll(() => page.evaluate(() => document.documentElement.classList.contains('dark'))).toBe(theme === 'dark');
    const pane = page.locator('.chat-messages-pane');
    await expect(pane.locator('[data-message-ids]')).toHaveCount(40);
    const initial = await metrics(page);
    expect(initial.buffer).toBeGreaterThan(initial.readingHeight * 2);
    await pane.evaluate((element, top) => { element.scrollTop = top; }, Math.round(initial.readingHeight * 0.5));
    await expect.poll(() => reads.includes(1)).toBe(true);
    const loading = page.getByRole('status').filter({ hasText: 'Loading older messages' });
    await expect(loading).toBeHidden();
    await pane.evaluate(element => { element.scrollTop = 0; });
    await expect(loading).toBeVisible();
    const latest = page.getByRole('button', { name: 'Scroll to bottom', exact: true });
    await expect(latest).toBeVisible();
    const controlMaterial = await latest.evaluate(element => ({
      background: getComputedStyle(element).backgroundColor,
      blur: getComputedStyle(element).backdropFilter,
    }));
    const noticeMaterial = await loading.locator('> div').evaluate(element => {
      const style = getComputedStyle(element);
      return { background: style.backgroundColor, blur: style.backdropFilter };
    });
    const materials = [controlMaterial, noticeMaterial];
    for (const material of materials) {
      const channels = material.background.match(/[\d.]+/g)!.map(Number);
      expect(channels[3] ?? 1).toBeLessThanOrEqual(0.35);
      expect(material.blur).toContain('blur(');
    }
    await expect(page.getByRole('button', { name: /Load all messages/ })).toHaveCount(0);
    await pane.evaluate(element => { element.scrollTop = 100; });
    await expect(loading).toBeHidden();
    await pane.evaluate(element => { element.scrollTop = 0; });
    await expect(loading).toBeVisible();
    const firstParagraph = pane.getByText('Buffered row 40', { exact: true });
    const before = await firstParagraph.evaluate(element => element.getBoundingClientRect().top);
    release();
    await expect(pane.locator('[data-message-ids]')).toHaveCount(80);
    await expect(loading).toHaveCount(0);
    // Lazy rows can mount after the page commit; await the existing ResizeObserver compensation too.
    await expect.poll(async () => Math.abs(
      await firstParagraph.evaluate(element => element.getBoundingClientRect().top) - before,
    )).toBeLessThanOrEqual(2);
    expect(reads).toEqual([0, 1]);
    await latest.click();
    await expect.poll(async () => (await metrics(page)).bottom).toBeLessThanOrEqual(2);
    await expect(latest).toBeHidden();
  });
}
