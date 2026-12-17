import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

const prefix = process.env.CLOUDCLI_TEST_PREFIX ?? '';
const record = (sequence: number) => ({ id: `presentation-${sequence}`, sequence, createdAt: `2026-12-17T09:${String(sequence).padStart(2, '0')}:00.000Z`,
  sessionId: 'e2e-notification-source', provider: 'codex', projectName: `Project ${sequence}`, sessionName: 'A conversation with a long title '.repeat(10), event: 'finished' });

async function emit(page: Page, sequence: number) {
  await page.evaluate(notice => {
    const sockets = (window as unknown as { notificationTestSockets: WebSocket[] }).notificationTestSockets;
    sockets.filter(socket => socket.readyState === WebSocket.OPEN).forEach(socket => socket.dispatchEvent(new MessageEvent('message', {
      data: JSON.stringify({ kind: 'session_notification', notice }),
    })));
  }, record(sequence));
}

for (const width of [1440, 390]) test(`new notices move older cards smoothly without clipping shadows at width ${width}`, async ({ page, request, context }) => {
  await page.setViewportSize({ width, height: 844 });
  const credentials = { username: 'codex-e2e', password: 'local-browser-fixture-password' };
  let account = await (await request.post(`${prefix}/api/auth/login`, { data: credentials })).json();
  if (!account.success) account = await (await request.post(`${prefix}/api/auth/register`, { data: credentials })).json();
  const headers = { Authorization: `Bearer ${account.token}` };
  await request.post(`${prefix}/api/user/complete-onboarding`, { headers });
  await request.put(`${prefix}/api/settings/notification-preferences`, { headers, data: { channels: { inApp: true, browser: false, webPush: false, desktop: false, sound: false }, events: { actionRequired: true, stop: true, error: true } } });
  await context.addInitScript(token => {
    localStorage.setItem('auth-token', token);
    const NativeSocket = window.WebSocket;
    const sockets: WebSocket[] = [];
    (window as unknown as { notificationTestSockets: WebSocket[] }).notificationTestSockets = sockets;
    window.WebSocket = class extends NativeSocket {
      constructor(url: string | URL, protocols?: string | string[]) { super(url, protocols); sockets.push(this); }
    };
  }, account.token);
  const records: ReturnType<typeof record>[] = [];
  await page.route(`**${prefix}/api/notifications/history*`, route => route.fulfill({ json: { success: true, data: { notifications: [...records].reverse(), hasMore: false } } }));
  await page.route('https://fonts.googleapis.com/**', route => route.fulfill({ contentType: 'text/css', body: '' }));
  await page.goto(`${prefix}/session/e2e-main`);
  await expect(page.locator('[data-slot="composer-text-input"]')).toBeVisible();
  await expect.poll(() => page.evaluate(() => (window as unknown as { notificationTestSockets: WebSocket[] }).notificationTestSockets.some(socket => socket.readyState === WebSocket.OPEN))).toBe(true);
  await page.getByRole('button', { name: 'Open settings panel', exact: true }).click();
  const center = page.locator('.notification-center'); await expect(center).toBeVisible();
  records.push(record(1)); await emit(page, 1);
  await expect(center.locator('.session-notification-card')).toHaveCount(1);
  await expect(page.locator('.session-notifications .session-notification-card')).toHaveCount(1);
  const old = '[data-notification-id="presentation-1"]';
  const before = await page.locator(`.session-notifications ${old}`).evaluate(node => node.getBoundingClientRect().top);
  await page.evaluate(selector => {
    const samples: { toast: number; center: number }[] = [];
    (window as unknown as { notificationFrames: typeof samples }).notificationFrames = samples;
    const start = performance.now();
    const sample = () => {
      samples.push({ toast: document.querySelector(`.session-notifications ${selector}`)!.getBoundingClientRect().top, center: document.querySelector(`.notification-center-list ${selector}`)!.getBoundingClientRect().top });
      if (performance.now() - start < 650) requestAnimationFrame(sample);
    };
    sample();
  }, old);
  records.push(record(2)); await emit(page, 2);
  await expect(center.locator('.session-notification-card')).toHaveCount(2);
  await expect.poll(() => page.evaluate(() => document.querySelector('.session-notifications [data-notification-id="presentation-1"]')!.getAnimations().length)).toBe(0);
  const frames = await page.evaluate(() => (window as unknown as { notificationFrames: { toast: number; center: number }[] }).notificationFrames);
  const after = await page.locator(`.session-notifications ${old}`).evaluate(node => node.getBoundingClientRect().top);
  expect(frames.some(frame => frame.toast > before + 1 && frame.toast < after - 1)).toBe(true);
  const centerBefore = frames[0].center;
  const centerAfter = await center.locator(old).evaluate(node => node.getBoundingClientRect().top);
  expect(frames.some(frame => frame.center > centerBefore + 1 && frame.center < centerAfter - 1)).toBe(true);
  const evidence = await page.locator('.session-notifications').evaluate(node => {
    const root = node.getBoundingClientRect(); const cards = [...node.querySelectorAll('.session-notification-card')]; const first = cards[0].getBoundingClientRect(); const last = cards.at(-1)!.getBoundingClientRect();
    return { shadowLeftRoom: first.left - root.left, shadowBottomRoom: root.bottom - last.bottom,
      right: first.right, top: root.top, order: cards.map(card => card.querySelector('.session-notification-project')!.textContent),
      timestamps: cards.map(card => card.querySelector('time')!.getAttribute('datetime')), shadow: getComputedStyle(cards[0]).boxShadow };
  });
  expect(evidence.shadowLeftRoom).toBeGreaterThanOrEqual(48); expect(evidence.shadowBottomRoom).toBeGreaterThanOrEqual(48);
  expect(evidence.top).toBe(0); expect(evidence.right).toBeLessThanOrEqual(width); expect(evidence.order).toEqual(['Project 2', 'Project 1']);
  expect(evidence.timestamps).toEqual([record(2).createdAt, record(1).createdAt]);
  expect(await center.locator('.session-notification-project').allTextContents()).toEqual(evidence.order);
  console.log(JSON.stringify({ event: 'notification-presentation', width, before, after, frames, ...evidence }));
  // Rapid inserts exercise in-flight animation retargeting, and a long stack still scrolls inside the viewport.
  for (const sequence of [3, 4, 5, 6, 7, 8]) { records.push(record(sequence)); await emit(page, sequence); }
  await expect(center.locator('.session-notification-card')).toHaveCount(8);
  await expect(page.locator('.session-notifications .session-notification-card')).toHaveCount(8);
  await page.locator('.session-notifications').evaluate(node => { node.scrollTop = node.scrollHeight; });
  expect(await page.locator('.session-notifications').evaluate(node => node.scrollTop)).toBeGreaterThan(0);
  await page.emulateMedia({ reducedMotion: 'reduce' }); records.push(record(9)); await emit(page, 9);
  await expect(center.locator('.session-notification-card')).toHaveCount(9);
  expect(await page.locator('.session-notifications .is-transient').first().evaluate(node => getComputedStyle(node).animationName)).toBe('none');
});
