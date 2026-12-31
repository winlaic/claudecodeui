import { expect, type Locator } from '@playwright/test';

/** Exercise native touch routing, including the scroller and the post-swipe click. */
export async function swipeSession(row: Locator, side: 'pin' | 'actions' | 'close' | 'overshoot') {
  const page = row.page();
  const link = row.locator('.sidebar-session-navigation');
  await link.scrollIntoViewIfNeeded();
  const { x, y, width, height } = (await link.boundingBox())!;
  const start = x + width * (side === 'pin' ? .3 : .7);
  const delta = { pin: 72, actions: -96, close: 78, overshoot: 130 }[side];
  const steps = side === 'close' || side === 'overshoot' ? 3 : 6;
  const client = await page.context().newCDPSession(page);
  try {
    for (let step = 0; step <= steps; step++) {
      await client.send('Input.dispatchTouchEvent', {
        type: step ? 'touchMove' : 'touchStart',
        touchPoints: [{ x: start + delta * step / steps, y: y + height / 2 }],
      });
    }
    await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  } finally {
    await client.detach();
  }
  if (side === 'close' || side === 'overshoot') await expect(row).not.toHaveAttribute('data-swipe');
  else await expect(row).toHaveAttribute('data-swipe', side);
  await expect(row).not.toHaveAttribute('data-swiping');
}
