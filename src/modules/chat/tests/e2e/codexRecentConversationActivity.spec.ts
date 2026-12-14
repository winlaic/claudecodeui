import { expect, test } from '@playwright/test';

test('sending into an older conversation moves its existing sidebar row first without reopening the tab', async ({ page, context, request }) => {
  const credentials = { username: 'codex-e2e', password: 'local-browser-fixture-password' };
  let account = await (await request.post('http://127.0.0.1:3088/api/auth/login', { data: credentials })).json();
  if (!account.success) account = await (await request.post('http://127.0.0.1:3088/api/auth/register', { data: credentials })).json();
  expect(account.success).toBe(true);
  await request.post('http://127.0.0.1:3088/api/user/complete-onboarding', { headers: { Authorization: `Bearer ${account.token}` } });
  await context.addInitScript((token) => localStorage.setItem('auth-token', token), account.token);

  // Keep initial feed and project snapshots consistent; live activity comes from the real send and WebSocket path.
  const activity = { 'e2e-main': '2026-12-01T00:01:00.000Z', 'e2e-reverted': '2026-12-01T00:02:00.000Z' };
  await page.route('**/api/projects', async (route) => {
    const projects = await (await route.fetch()).json();
    await route.fulfill({ json: projects.map((project: { sessions?: Array<{ id: string }> }) => ({ ...project,
      sessions: project.sessions?.map(session => ({ ...session, lastActivity: activity[session.id as keyof typeof activity] ?? '2026-12-01T00:00:00.000Z' })),
    })) });
  });
  let recentReads = 0;
  await page.route('**/api/providers/sessions/recent*', async (route) => {
    recentReads++;
    const payload = await (await route.fetch()).json();
    const conversations = ['e2e-reverted', 'e2e-main'].map(sessionId => ({
      ...payload.data.conversations.find((row: { sessionId: string }) => row.sessionId === sessionId),
      lastActivity: activity[sessionId as keyof typeof activity],
    }));
    await route.fulfill({ json: { success: true, data: { conversations, total: 2, hasMore: false } } });
  });
  const upserts: Array<{ lastActivity?: string }> = [];
  page.on('websocket', (socket) => socket.on('framereceived', ({ payload }) => {
    try {
      const event = JSON.parse(String(payload));
      if (event.kind === 'session_upserted' && event.sessionId === 'e2e-main') upserts.push({ lastActivity: event.session?.lastActivity });
    } catch { /* Other frames do not contain sidebar metadata. */ }
  }));
  await page.goto('/session/e2e-main');
  await page.getByRole('button', { name: 'Conversations', exact: true }).click();
  const rows = page.getByTestId('recent-conversation-row');
  await expect(rows).toHaveCount(2);
  await expect(rows.first()).toHaveAttribute('href', '/session/e2e-reverted');
  const originalRow = await page.locator('[data-testid="recent-conversation-row"][href="/session/e2e-main"]').elementHandle();
  await page.locator('[data-testid="recent-conversation-row"][href="/session/e2e-main"]').click();
  const composer = page.locator('[data-slot="composer-text-input"]');
  await composer.fill('Promote this conversation after sending');
  upserts.length = 0;
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect.poll(() => upserts.length).toBeGreaterThan(0);
  await expect(rows.first()).toHaveAttribute('href', '/session/e2e-main');
  expect(await originalRow!.evaluate(element => element.isConnected)).toBe(true);
  expect(recentReads).toBe(1);
  console.log(JSON.stringify({ confirmedActivity: upserts.at(-1)?.lastActivity, firstConversation: await rows.first().getAttribute('href'), recentReads }));
});
