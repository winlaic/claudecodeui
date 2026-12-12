import { expect, test } from '@playwright/test';
import type { APIRequestContext, BrowserContext, Page } from '@playwright/test';

test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 900 } });

async function signIn(request: APIRequestContext, context: BrowserContext) {
  const credentials = { username: 'codex-e2e', password: 'local-browser-fixture-password' };
  let account = await (await request.post('http://127.0.0.1:3088/api/auth/login', { data: credentials })).json();
  if (!account.success) account = await (await request.post('http://127.0.0.1:3088/api/auth/register', { data: credentials })).json();
  expect(account.success).toBe(true);
  await request.post('http://127.0.0.1:3088/api/user/complete-onboarding', { headers: { Authorization: `Bearer ${account.token}` } });
  await context.addInitScript(token => localStorage.setItem('auth-token', token), account.token);
}

async function readTouchPoint(page: Page, x: number, y: number) {
  return page.locator('.chat-messages-pane').evaluate((container, point) => {
    const hit = document.elementFromPoint(point.x, point.y);
    const row = hit?.closest<HTMLElement>('[data-message-ids]');
    const range = document.caretRangeFromPoint(point.x, point.y);
    const block = range?.startContainer.parentElement?.closest<HTMLElement>('[data-transcript-block]');
    let textOffset: number | null = null;
    if (range && block && row?.contains(block)) {
      const prefix = document.createRange(); prefix.setStart(block, 0); prefix.setEnd(range.startContainer, range.startOffset);
      textOffset = prefix.toString().length;
    }
    return { top: container.scrollTop, height: container.scrollHeight, rowId: row?.dataset.messageIds,
      rowOffset: row ? row.getBoundingClientRect().top - container.getBoundingClientRect().top : null,
      blockText: block?.textContent?.slice(0, 60), textOffset, y: point.y };
  }, { x, y });
}

for (const { longNewestPrompt, nativeStart } of [{ longNewestPrompt: false, nativeStart: true }, { longNewestPrompt: true, nativeStart: true }, { longNewestPrompt: true, nativeStart: false }]) test(`held native touch preserves content through prepend with long ${longNewestPrompt ? 'current' : 'older'} user prompt${nativeStart ? ' and native pagination trigger' : ''}`, async ({ page, context, request }) => {
  await signIn(request, context);
  // Font timing is controlled by the geometry fixture, rather than an external web-font request.
  await page.route('https://fonts.googleapis.com/**', route => route.fulfill({ contentType: 'text/css', body: '' }));
  let releaseOlder!: () => void;
  const pending = new Promise<void>(resolve => { releaseOlder = resolve; });
  let olderStarted = false;
  await page.route('**/api/providers/sessions/e2e-main/messages*', async route => {
    const older = Number(new URL(route.request().url()).searchParams.get('offset') ?? 0) > 0;
    if (older) { olderStarted = true; await pending; }
    await route.fulfill({ json: { success: true, data: {
      messages: Array.from({ length: 20 }, (_, index) => {
        const number = older ? index : index + 20;
        const long = number === (longNewestPrompt ? 20 : 19);
        return { id: `touch-${number}`, sessionId: 'e2e-main', provider: 'codex', kind: 'text', role: long ? 'user' : 'assistant',
          content: long ? Array.from({ length: 100 }, (_, line) => `Prompt line ${line}: a detailed user instruction for the project, including source files and requirements.`).join('\n') : `Touch row ${number}\n\n${'A paragraph of history content.\n\n'.repeat(5)}`,
          timestamp: new Date(Date.UTC(2026, 11, 11, 0, 0, number)).toISOString() };
      }), total: 40, hasMore: !older,
    } } });
  });
  const cdp = await context.newCDPSession(page);
  let touching = false;
  const move = async (type: 'touchStart' | 'touchMove', y: number) => {
    await cdp.send('Input.dispatchTouchEvent', { type, touchPoints: [{ x: 220, y, id: 1 }] });
    touching = true;
    await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
  };
  try {
    await page.goto('/session/e2e-main');
    const pane = page.locator('.chat-messages-pane');
    await expect(page.getByText('Touch row 39', { exact: true })).toBeVisible();
    await pane.evaluate((element, start) => { element.scrollTop = start ? 180 : 0; }, nativeStart);
    await expect(pane.locator('[data-message-ids*="touch-20"]')).toHaveAttribute('data-row-mounted', 'true');
    await move('touchStart', 220);
    await move('touchMove', nativeStart ? 300 : 260);
    await move('touchMove', nativeStart ? 340 : 280);
    await expect.poll(() => olderStarted).toBe(true);
    const startY = nativeStart ? 340 : 280;
    const before = await readTouchPoint(page, 220, startY);
    releaseOlder();
    const duringCommit = [];
    for (const y of [10, 20, 30, 40, 50, 60].map(delta => startY + delta)) {
      await move('touchMove', y);
      duringCommit.push(await readTouchPoint(page, 220, y));
    }
    await expect(pane.locator('[data-message-ids]')).toHaveCount(40);
    await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    const committed = await readTouchPoint(page, 220, startY + 60);
    await move('touchMove', startY + 80);
    const continued = await readTouchPoint(page, 220, startY + 80);
    console.log(JSON.stringify({ longNewestPrompt, nativeStart, before, duringCommit, committed, continued }));
    expect(committed.rowId).toBe(before.rowId);
    if (nativeStart) {
      expect(Math.abs((committed.rowOffset ?? 0) - (before.rowOffset ?? 0) - 60)).toBeLessThanOrEqual(2);
    } else {
      // At the initial wall, native panning has not started yet. Its recognition threshold makes finger displacement differ from scroll displacement.
      // Assert the actual reading identity, which the old viewport handoff lost once the new page became scrollable.
      expect(before.textOffset).not.toBeNull();
      expect(committed.textOffset).toBe(before.textOffset);
      expect(continued.textOffset).toBe(before.textOffset);
    }
    expect(continued.rowId).toBe(before.rowId);
    if (longNewestPrompt) {
      const beforeResize = await readTouchPoint(page, 220, startY + 80);
      // A late font/layout update changes line positions inside one very long prompt, without moving its paragraph origin.
      await pane.locator('[data-message-ids*="touch-20"] [data-transcript-block="paragraph"]').evaluate(element => { element.style.lineHeight = '28px'; });
      await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
      const afterResize = await readTouchPoint(page, 220, startY + 80);
      console.log(JSON.stringify({ beforeResize, afterResize }));
      expect(afterResize.textOffset).toBe(beforeResize.textOffset);
      for (const delta of [100, 120, 140]) {
        await move('touchMove', startY + delta);
        const afterNextMove = await readTouchPoint(page, 220, startY + delta);
        console.log(JSON.stringify({ afterNextMove }));
        expect(afterNextMove.textOffset).toBe(beforeResize.textOffset);
      }
    }
    if (longNewestPrompt && nativeStart) {
      // Reverse the same held gesture to leave the reading point within the latest page's restorable range.
      // A point requiring negative scrollTop after reload is clamped until earlier pages have been loaded.
      const finalY = startY - 60;
      await move('touchMove', finalY);
      await page.waitForTimeout(180); // Hold still before release; exclude a native fling from the restoration check.
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); touching = false;
      const saved = await page.evaluate(() => Object.keys(sessionStorage)
        .filter(key => key.startsWith('cloudcli:transcript-reading:'))
        .map(key => JSON.parse(sessionStorage.getItem(key)!))
        .find(position => position.messageId === 'touch-20'));
      expect(saved.textOffset).toBe(continued.textOffset);
      await page.reload();
      await expect(pane.locator('[data-message-ids*="touch-20"]')).toHaveAttribute('data-row-mounted', 'true');
      // Persistent positions are relative to the transcript viewport, whose top can change after a reload.
      await expect.poll(() => pane.evaluate((element, anchor) => {
        const row = element.querySelector('[data-message-ids*="touch-20"]')!;
        const block = row.querySelectorAll('[data-transcript-block]')[anchor.blockIndex];
        const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
        let remaining = anchor.textOffset;
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
          if (remaining < (node as Text).length) {
            const range = document.createRange(); range.setStart(node, remaining); range.setEnd(node, remaining + 1);
            return Math.abs(range.getBoundingClientRect().top - element.getBoundingClientRect().top - element.clientTop - anchor.offset);
          }
          remaining -= (node as Text).length;
        }
        return Infinity;
      }, saved)).toBeLessThanOrEqual(2);
    }
    if (before.textOffset !== null && continued.textOffset !== null) expect(Math.abs(continued.textOffset - before.textOffset)).toBeLessThanOrEqual(2);
  } finally {
    releaseOlder();
    if (touching) await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await cdp.detach();
  }
});
