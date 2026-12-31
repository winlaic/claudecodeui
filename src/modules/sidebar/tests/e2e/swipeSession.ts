import { expect, type Locator } from '@playwright/test';

/** Exercise native touch routing, including the scroller and the post-swipe click. */
export async function swipeSession(row: Locator, side: 'pin' | 'actions') {
  const page = row.page();
  const link = row.locator('.sidebar-session-navigation');
  await link.scrollIntoViewIfNeeded();
  const { x, y, width, height } = (await link.boundingBox())!;
  const start = x + width * (side === 'pin' ? .3 : .7);
  const delta = side === 'pin' ? 72 : -96;
  const client = await page.context().newCDPSession(page);
  try {
    for (let step = 0; step <= 6; step++) {
      await client.send('Input.dispatchTouchEvent', {
        type: step ? 'touchMove' : 'touchStart',
        touchPoints: [{ x: start + delta * step / 6, y: y + height / 2 }],
      });
    }
    await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  } finally {
    await client.detach();
  }
  await expect(row).toHaveAttribute('data-swipe', side);
  await expect.poll(() => link.evaluate(el => el.getAnimations().length)).toBe(0);
}
