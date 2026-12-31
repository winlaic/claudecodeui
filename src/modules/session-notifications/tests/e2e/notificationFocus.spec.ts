import { expect, test } from '@playwright/test';

const prefix = process.env.CLOUDCLI_TEST_PREFIX ?? '';
for (const touch of [false, true]) test.describe(touch ? 'touch' : 'mouse', () => {
  test.use({ hasTouch: touch, isMobile: touch, viewport: { width: touch ? 390 : 1280, height: 900 } });

  test('only active chat interactions at the tail or resuming follow consume current results', async ({ page, request, context }) => {
    const credentials = { username: 'codex-e2e', password: 'local-browser-fixture-password' };
    let account = await (await request.post(`${prefix}/api/auth/login`, { data: credentials })).json();
    if (!account.success) account = await (await request.post(`${prefix}/api/auth/register`, { data: credentials })).json();
    const headers = { Authorization: `Bearer ${account.token}` };
    await request.post(`${prefix}/api/user/complete-onboarding`, { headers });
    await request.put(`${prefix}/api/settings/notification-preferences`, { headers, data: { channels: { inApp: true, browser: false, webPush: false, desktop: false, sound: false }, events: { actionRequired: true, stop: true, error: true } } });
    await context.addInitScript(token => localStorage.setItem('auth-token', token), account.token);
    // A real fixture turn posts questions into the next test's swipe area.
    let notify!: (notice: Record<string, unknown>) => void;
    let submitted = false;
    await page.routeWebSocket(/\/ws\?/, socket => {
      const server = socket.connectToServer();
      notify = notice => socket.send(JSON.stringify({ kind: 'session_notification', notice }));
      socket.onMessage(message => {
        const frame = JSON.parse(message.toString());
        if (frame.type === 'chat.send') {
          submitted = true;
          socket.send(JSON.stringify({ kind: 'chat_input_outcome', sessionId: 'e2e-main',
            messageId: frame.options.messageId, outcome: 'accepted' }));
        } else server.send(message);
      });
      server.onMessage(message => socket.send(message));
    });
    await page.route('https://fonts.googleapis.com/**', route => route.fulfill({ contentType: 'text/css', body: '' }));
    const records: Array<Record<string, unknown>> = [];
    const deletions: number[] = [];
    let sequence = 0;
    await page.route('**/api/notifications/history**', route => {
      if (route.request().method() === 'DELETE') {
        const removed = Number(route.request().url().split('/').at(-1));
        deletions.push(removed);
        const index = records.findIndex(record => record.sequence === removed);
        if (index !== -1) records.splice(index, 1);
        return route.fulfill({ json: { success: true } });
      }
      return route.fulfill({ json: { data: { notifications: records, total: records.length, hasMore: false } } });
    });
    const messages = Array.from({ length: 18 }, (_, i) => ({ id: 'row-' + i, sessionId: 'e2e-main', provider: 'codex',
      kind: 'text', role: 'assistant', content: `### Section ${i}\n\n${'History entry '.repeat(130)}`, timestamp: new Date(1700000000000 + i * 1000).toISOString() }));
    await page.route('**/api/providers/sessions/e2e-main/messages*', route => route.fulfill({ json: { success: true,
      data: { messages, total: messages.length, hasMore: false, historyVersion: 0 } } }));
    await page.goto(`${prefix}/session/e2e-main`);
    const input = page.locator('[data-slot="composer-text-input"]'); await expect(input).toBeVisible(); await input.click();
    await expect.poll(() => typeof notify).toBe('function');
    // Headless Chrome does not model OS window focus; control this browser API while keeping the real document and chat mounted.
    await page.evaluate(() => Object.defineProperty(document, 'hasFocus', { configurable: true, value: () => false }));
    const emit = async (id: string, sessionId = 'e2e-main', event = 'finished') => {
      const notice = { id, sequence: ++sequence, sessionId, event, projectName: sessionId === 'e2e-main' ? 'Current project' : 'Other project', sessionName: 'Conversation' };
      records.unshift(notice);
      notify(notice);
    };
    for (const event of ['finished', 'question', 'stopped', 'failed']) await emit(`current-${event}`, 'e2e-main', event);
    await emit('other', 'another-conversation');
    const cards = page.locator('.notification-tray .session-notification-card');
    await expect(cards).toHaveCount(5);
    await page.evaluate(() => Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' }));
    await emit('hidden-current', 'e2e-main', 'question'); await expect(cards).toHaveCount(6);
    await page.evaluate(() => { Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' }); document.dispatchEvent(new Event('visibilitychange')); window.dispatchEvent(new Event('focus')); });
    if (touch) await page.getByRole('button', { name: 'Open menu', exact: true }).tap();
    const sidebar = page.locator('.sidebar-material');
    const search = sidebar.getByRole('searchbox');
    await search.fill('test');
    await search.fill('');
    if (touch) {
      await search.blur();
      await page.touchscreen.tap(380, 560);
      await expect(search).not.toBeInViewport();
    }
    await input.focus();
    await expect(cards).toHaveCount(6);
    expect(deletions).toEqual([]);

    await input.fill('A draft that has not been sent');
    await expect(cards).toHaveCount(4);
    expect([...deletions].sort()).toEqual([1, 4]);
    for (const id of ['current-question', 'current-stopped', 'other', 'hidden-current']) {
      await expect(page.locator(`[data-notification-id="${id}"]`)).toHaveCount(1);
    }
    const pane = page.locator('.chat-messages-pane');
    const jump = page.locator('.composer-scroll-bottom-glass');
    const bottom = () => pane.evaluate(el => el.scrollHeight - el.clientHeight - el.scrollTop);
    await input.blur();
    await emit('before-wheel');
    await expect(cards).toHaveCount(5);
    await expect.poll(bottom).toBeLessThan(2);
    await expect.poll(() => pane.evaluate(el => el.scrollTop)).toBeGreaterThan(800);
    if (touch) {
      // Let the drawer, composer and notification stack settle before a native pan.
      await page.evaluate(() => Promise.allSettled(document.getAnimations()
        .filter(animation => animation.effect?.getComputedTiming().endTime !== Infinity)
        .map(animation => animation.finished)));
      await expect.poll(() => pane.evaluate(el => el.contains(document.elementFromPoint(180, 550)))).toBe(true);
      const client = await context.newCDPSession(page);
      try {
        await client.send('Input.synthesizeScrollGesture', {
          x: 180, y: 550, yDistance: 190, speed: 500, preventFling: true, gestureSourceType: 'touch',
        });
      } finally {
        await client.detach();
      }
    } else {
      await page.mouse.move(510, 350);
      await page.mouse.wheel(0, -790);
    }
    await expect(cards).toHaveCount(4);
    await expect.poll(bottom).toBeGreaterThan(100);
    await expect(jump).toBeVisible();
    await pane.evaluate(el => { el.scrollTop -= 750; });
    await expect(jump).toBeVisible();
    await emit('while-reading', 'e2e-main', 'failed');
    await expect(cards).toHaveCount(5);
    await input.fill('Editing while reading older messages');
    await expect.poll(bottom).toBeGreaterThan(400);
    await expect(cards).toHaveCount(5);
    await jump.click();
    await expect.poll(bottom).toBeLessThan(2);
    await expect(cards).toHaveCount(4);

    await emit('after-resuming');
    await expect(cards).toHaveCount(5);
    await page.locator('.composer-token-summary').click();
    await expect(cards).toHaveCount(4);
    await page.keyboard.press('Escape');
    await pane.evaluate(el => { el.scrollTop -= 750; });
    await expect(jump).toBeVisible();
    await emit('before-natural-return');
    await expect(cards).toHaveCount(5);
    await pane.evaluate(el => { el.scrollTop = el.scrollHeight; });
    await expect(cards).toHaveCount(4);
    await pane.evaluate(el => { el.scrollTop -= 750; });
    await expect(jump).toBeVisible();
    await emit('before-send');
    await expect(cards).toHaveCount(5);
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    await expect.poll(bottom).toBeLessThan(2);
    await expect.poll(() => deletions.includes(sequence)).toBe(true);
    await expect.poll(() => submitted).toBe(true);
    expect(deletions).toHaveLength(7);
  });
});
