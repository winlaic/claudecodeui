import { expect, test } from '@playwright/test';
import type { APIRequestContext, BrowserContext, Locator } from '@playwright/test';

async function signIn(request: APIRequestContext, context: BrowserContext) {
  const credentials = { username: 'codex-e2e', password: 'local-browser-fixture-password' };
  let account = await (await request.post('http://127.0.0.1:3088/api/auth/login', { data: credentials })).json();
  if (!account.success) account = await (await request.post('http://127.0.0.1:3088/api/auth/register', { data: credentials })).json();
  expect(account.success).toBe(true);
  await request.post('http://127.0.0.1:3088/api/user/complete-onboarding', { headers: { Authorization: `Bearer ${account.token}` } });
  await context.addInitScript((token) => localStorage.setItem('auth-token', token), account.token);
}

async function checkToolbarGeometry(button: Locator, state: string, width: number) {
  await expect(button).toBeVisible();
  const geometry = await button.evaluate((element) => {
    const rect = element.getBoundingClientRect();
    const peers = Array.from(element.parentElement!.querySelectorAll('button')).filter(peer => peer !== element)
      .map(peer => ({ label: peer.getAttribute('aria-label') || peer.textContent?.trim(), height: peer.getBoundingClientRect().height, top: peer.getBoundingClientRect().top }))
      .filter(peer => peer.height > 0);
    return { height: rect.height, top: rect.top, peers };
  });
  console.log(JSON.stringify({ state, width, geometry }));
  expect(geometry.height).toBe(32);
  expect(geometry.peers.length).toBeGreaterThan(0);
  expect(geometry.peers.every(peer => peer.height === 32 && Math.abs(peer.top - geometry.top) < 1)).toBe(true);
}

test('send, steering menu and stop align with the native toolbar on desktop and mobile', async ({ page, context, request }) => {
  await signIn(request, context);
  await page.goto('/session/e2e-main');
  const composer = page.locator('textarea').last();
  await expect(composer).toBeVisible();
  await composer.fill('Original long task');
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await checkToolbarGeometry(page.getByRole('button', { name: 'Send', exact: true }), 'send', width);
  }
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Stop', exact: true }).last()).toBeVisible();
  await composer.fill('A follow-up draft');
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await checkToolbarGeometry(page.getByRole('button', { name: 'Send options', exact: true }), 'steering menu', width);
  }
  await composer.clear();
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await checkToolbarGeometry(page.getByRole('button', { name: 'Stop', exact: true }).last(), 'stop', width);
  }
  await page.getByRole('button', { name: 'Stop', exact: true }).last().click();
});

test('upward gestures keep paging a short switched conversation without the loaded-count banner', async ({ page, context, request }) => {
  await signIn(request, context);
  await page.setViewportSize({ width: 1280, height: 6000 });
  let olderReads = 0;
  await page.route('**/api/providers/sessions/e2e-main/messages*', (route) => route.fulfill({ json: { success: true, data: {
    messages: [{ id: 'initial-conversation', sessionId: 'e2e-main', provider: 'codex', kind: 'text', role: 'assistant', content: 'Initial conversation', timestamp: '2026-12-11T00:00:00.000Z' }],
    total: 1, hasMore: false,
  } } }));
  await page.route('**/api/providers/sessions/e2e-reverted/messages*', (route) => {
    const cursor = new URL(route.request().url()).searchParams.get('cursor');
    const start = cursor === 'before-40' ? 20 : cursor === 'before-20' ? 0 : 40;
    if (cursor) olderReads++;
    return route.fulfill({ json: { success: true, data: {
      messages: Array.from({ length: 20 }, (_, index) => ({ id: `short-conversation-${start + index}`, sessionId: 'e2e-reverted', provider: 'codex', kind: 'text', role: 'assistant',
        content: `Short conversation row ${start + index}`, timestamp: new Date(Date.UTC(2026, 11, 11, 0, 0, start + index)).toISOString() })),
      total: 60, totalKnown: false, hasMore: start > 0, cursor: start > 0 ? `before-${start}` : null,
    } } });
  });
  await page.goto('/session/e2e-main');
  await expect(page.getByText('Initial conversation', { exact: true })).toBeVisible();
  await page.locator('a[href="/session/e2e-reverted"]').click();
  await expect(page.getByText('Short conversation row 59', { exact: true })).toBeVisible();
  const pane = page.locator('.chat-messages-pane');
  expect(olderReads).toBe(0);
  await page.waitForTimeout(300);
  console.log(JSON.stringify({ beforeFirstUpwardGesture: await pane.evaluate(element => ({ top: element.scrollTop, height: element.scrollHeight, viewport: element.clientHeight })) }));
  await pane.hover();
  await page.mouse.wheel(0, -80);
  await expect(pane.locator('[data-message-ids]')).toHaveCount(40);
  const afterFirstPage = await pane.evaluate(element => ({ top: element.scrollTop, height: element.scrollHeight, viewport: element.clientHeight,
    hasHint: /Loaded 40 messages|Scroll up to load more/.test(element.textContent ?? '') }));
  expect(olderReads).toBe(1);
  await page.mouse.wheel(0, -80);
  await page.waitForTimeout(200);
  console.log(JSON.stringify({ afterFirstPage, olderReadsAfterNextUpwardGesture: olderReads }));
  await expect.poll(() => olderReads).toBe(2);
  await expect(pane.locator('[data-message-ids]')).toHaveCount(60);
  expect(afterFirstPage.top).toBe(0);
  expect(afterFirstPage.height).toBeLessThanOrEqual(afterFirstPage.viewport);
  expect(afterFirstPage.hasHint).toBe(false);
  await page.mouse.wheel(0, -80);
  await page.waitForTimeout(100);
  expect(olderReads).toBe(2);
});
