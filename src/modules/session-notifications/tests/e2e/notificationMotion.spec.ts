import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

const record = (sequence: number) => ({ id: `motion-${sequence}`, sequence, sessionId: `conversation-${sequence}`, provider: 'codex',
  projectName: 'Project', sessionName: `Conversation ${sequence}`, event: 'finished', createdAt: '2026-12-27T04:00:00.000Z' });

async function sampleMotion(page: Page, action: () => Promise<unknown>) {
  const samples = page.evaluate(async () => {
    const frames: Record<string, { x: number; y: number; blur: number }>[] = [];
    const start = performance.now();
    while (performance.now() - start < 1100) {
      frames.push(Object.fromEntries([...document.querySelectorAll<HTMLElement>('[data-notification-id]')].map(node => {
        const box = node.getBoundingClientRect();
        return [node.dataset.notificationId!, { x: box.x, y: box.y, blur: Number.parseFloat(getComputedStyle(node).filter.match(/blur\(([^)]+)/)?.[1] ?? '0') }];
      })));
      await new Promise(requestAnimationFrame);
    }
    return frames;
  });
  await action();
  return samples;
}

for (const width of [390, 1440]) for (const reduced of [false, true]) test(`notification stack motion at ${width}px${reduced ? ' with reduced motion' : ''}`, async ({ page, request, context }) => {
  const credentials = { username: 'codex-e2e', password: 'local-browser-fixture-password' };
  let account = await (await request.post('http://127.0.0.1:3088/api/auth/login', { data: credentials })).json();
  if (!account.success) account = await (await request.post('http://127.0.0.1:3088/api/auth/register', { data: credentials })).json();
  await request.post('http://127.0.0.1:3088/api/user/complete-onboarding', { headers: { Authorization: `Bearer ${account.token}` } });
  await context.addInitScript(token => {
    localStorage.setItem('auth-token', token);
    const NativeSocket = window.WebSocket;
    const sockets: WebSocket[] = [];
    (window as unknown as { motionSockets: WebSocket[] }).motionSockets = sockets;
    window.WebSocket = class extends NativeSocket {
      constructor(url: string | URL, protocols?: string | string[]) { super(url, protocols); sockets.push(this); }
    };
  }, account.token);
  await page.route('https://fonts.googleapis.com/**', route => route.fulfill({ contentType: 'text/css', body: '' }));
  await page.route('**/api/settings/notification-preferences', route => route.fulfill({ json: { success: true, preferences: { autoExpand: true } } }));
  await page.route('**/api/user/preferences', route => route.fulfill({ json: { preferences: { theme: width === 390 ? 'light' : 'dark' } } }));
  let records = [6, 5, 4, 3, 2, 1].map(record);
  await page.route('**/api/notifications/history**', route => {
    if (route.request().method() === 'DELETE') {
      const sequence = Number(new URL(route.request().url()).pathname.split('/').at(-1));
      records = records.filter(item => item.sequence !== sequence);
      return route.fulfill({ json: { success: true, data: { removed: true } } });
    }
    return route.fulfill({ json: { success: true, data: { notifications: records, total: records.length, hasMore: false } } });
  });
  await page.setViewportSize({ width, height: 844 });
  await page.emulateMedia({ reducedMotion: reduced ? 'reduce' : 'no-preference' });
  await page.goto('/session/e2e-main');
  const cards = page.locator('.notification-tray .session-notification-card');
  await expect(cards).toHaveCount(6);
  await expect.poll(() => page.locator('.notification-tray').evaluate(node => node.getAnimations({ subtree: true }).filter(animation => animation.playState === 'running').length)).toBe(0);
  const before = (await cards.nth(1).boundingBox())!.y;
  const firstX = (await cards.first().boundingBox())!.x;
  const removal = await sampleMotion(page, () => cards.first().getByRole('button', { name: 'Dismiss notification' }).click());
  const after = (await cards.first().boundingBox())!.y;
  const removalSteps = removal.map(frame => frame['motion-5']?.y).filter(y => y > after + 1 && y < before - 1);
  await expect.poll(() => page.evaluate(() => (window as unknown as { motionSockets: WebSocket[] }).motionSockets.some(socket => socket.readyState === WebSocket.OPEN))).toBe(true);
  const emit = (notice: ReturnType<typeof record>) => page.evaluate(notice => {
    (window as unknown as { motionSockets: WebSocket[] }).motionSockets.filter(socket => socket.readyState === WebSocket.OPEN)
      .forEach(socket => socket.dispatchEvent(new MessageEvent('message', { data: JSON.stringify({ kind: 'session_notification', notice }) })));
  }, notice);
  records = [record(7), ...records];
  const arrival = await sampleMotion(page, () => emit(records[0]));
  const arrivalEnd = (await page.locator('[data-notification-id="motion-5"]').boundingBox())!.y;
  const arrivalSteps = arrival.map(frame => frame['motion-5']?.y).filter(y => y > after + 1 && y < arrivalEnd - 1);
  if (reduced) {
    expect(removalSteps).toHaveLength(0);
    expect(arrivalSteps).toHaveLength(0);
  } else {
    expect(removalSteps.length, 'surviving cards should glide up instead of jumping after removal').toBeGreaterThan(3);
    expect(removal.filter(frame => frame['motion-6']?.blur > .2 && frame['motion-6'].x > firstX + 1
      && frame['motion-5']?.y < before - 1).length, 'outgoing blur, slide and upward reflow must overlap').toBeGreaterThan(3);
    expect(arrivalSteps.length, 'existing cards should glide down as a new notification enters').toBeGreaterThan(3);
    const rapid = await sampleMotion(page, async () => {
      records = [record(8), ...records]; await emit(records[0]);
      await page.waitForTimeout(90);
      records = [record(9), ...records]; await emit(records[0]);
    });
    const steps = rapid.map(frame => frame['motion-5'].y);
    const jumps = steps.slice(1).map((y, index) => Math.abs(y - steps[index]));
    const height = (await cards.first().boundingBox())!.height + 8;
    expect(Math.max(...jumps), 'a second arrival should continue from the moving card, without snapping').toBeLessThan(height * .6);
    await expect.poll(() => page.locator('.notification-tray').evaluate(node => node.getAnimations({ subtree: true }).filter(animation => animation.playState === 'running').length)).toBe(0);
    if (width === 390) {
      const drag = await sampleMotion(page, async () => {
        const top = (await cards.first().boundingBox())!;
        await page.mouse.move(top.x + top.width / 2, top.y + top.height / 2);
        await page.mouse.down();
        await page.mouse.move(top.x + top.width / 2 + 28, top.y + top.height / 2, { steps: 5 });
        await page.waitForTimeout(180);
        await page.mouse.up();
      });
      const linked = drag.filter(frame => frame['motion-9']?.x > firstX + 1 && frame['motion-9']?.blur > 1
        && frame['motion-8']?.y < arrivalEnd - 20);
      expect(linked.length, 'a live horizontal drag should simultaneously blur and lift the following card').toBeGreaterThan(2);
      await expect.poll(() => page.locator('[data-notification-id="motion-9"]').evaluate(node => node.getAnimations().filter(animation => animation.playState === 'running').length)).toBe(0);
    }
    await page.screenshot({ path: `tmp/notification-motion-${width}.png` });
  }
});
