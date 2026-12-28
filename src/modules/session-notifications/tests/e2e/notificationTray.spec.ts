import { expect, test } from '@playwright/test';

for (const width of [320, 390, 820, 1440]) for (const theme of ['light', 'dark'] as const) test(`compact notification stack at ${width}px in ${theme}`, async ({ page, context, request }) => {
  test.setTimeout(90_000);
  page.setDefaultTimeout(8_000);
  const touch = width < 1000;
  const credentials = { username: 'codex-e2e', password: 'local-browser-fixture-password' };
  let account = await (await request.post('http://127.0.0.1:3088/api/auth/login', { data: credentials })).json();
  if (!account.success) account = await (await request.post('http://127.0.0.1:3088/api/auth/register', { data: credentials })).json();
  await request.post('http://127.0.0.1:3088/api/user/complete-onboarding', { headers: { Authorization: `Bearer ${account.token}` } });
  await context.addInitScript(({ token, touch }) => {
    localStorage.setItem('auth-token', token);
    const match = window.matchMedia.bind(window);
    window.matchMedia = query => ['(pointer: coarse)', '(hover: hover)', '(hover: none)'].includes(query)
      ? { matches: query === '(hover: hover)' ? !touch : touch, media: query, onchange: null, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {}, dispatchEvent: () => true }
      : match(query);
  }, { token: account.token, touch });
  await page.route('https://fonts.googleapis.com/**', route => route.fulfill({ contentType: 'text/css', body: '' }));
  await page.route('**/api/user/preferences', route => route.fulfill({ json: { preferences: { theme } } }));
  await page.route('**/api/plugins', route => route.fulfill({ json: { plugins: [] } }));
  let autoExpand = true;
  await page.route('**/api/settings/notification-preferences', route => route.fulfill({ json: { success: true, preferences: { autoExpand } } }));
  let records = Array.from({ length: 18 }, (_, index) => ({ sequence: 18 - index, id: `tray-${18 - index}`, sessionId: 'e2e-main', provider: 'codex',
    projectName: index % 2 ? 'CloudCLI' : 'A project with a longer display name', sessionName: `Conversation ${18 - index}: Review the responsive interface`,
    event: index % 3 === 0 ? 'question' : 'finished', createdAt: '2026-12-26T04:00:00.000Z' }));
  const removed: number[] = [];
  let rejectDeletion = false;
  await page.route('**/api/notifications/history**', route => {
    const url = new URL(route.request().url());
    if (route.request().method() === 'DELETE') {
      if (rejectDeletion) return route.fulfill({ status: 503, json: { error: 'Unavailable' } });
      const sequence = Number(url.pathname.split('/').at(-1));
      if (Number.isFinite(sequence)) { removed.push(sequence); records = records.filter(item => item.sequence !== sequence); }
      else records = [];
      return route.fulfill({ json: { success: true, data: { clearedThrough: 18, removed: true } } });
    }
    const cursor = Number(url.searchParams.get('cursor')) || Infinity;
    const remaining = records.filter(item => item.sequence < cursor);
    const notifications = remaining.slice(0, 6);
    return route.fulfill({ json: { success: true, data: { notifications, total: records.length, hasMore: remaining.length > 6,
      nextCursor: remaining.length > 6 ? notifications.at(-1)!.sequence : undefined } } });
  });
  await page.setViewportSize({ width, height: 844 });
  await page.goto('/session/e2e-main');
  const header = page.locator('.workspace-header');
  const bell = header.getByRole('button', { name: 'Notifications (18)', exact: true });
  await expect(bell).toBeVisible();
  await expect(page.locator('.quick-settings-drawer,.quick-settings-slide')).toHaveCount(0);
  if (touch) await expect(bell).toHaveClass('lg-toolbar-item');
  else await expect(bell).toHaveClass(/lg-button/);
  const tray = page.getByRole('region', { name: 'Notifications', exact: true });
  await expect(tray).toBeVisible();
  await expect(bell).toHaveAttribute('aria-pressed', 'true');
  await expect(bell.locator('.workspace-notification-solid')).toHaveCSS('opacity', '1');
  await expect(bell.locator('.workspace-notification-outline')).toHaveCSS('opacity', '0');
  await page.mouse.move(20, 200);
  const openButton = await bell.evaluate(node => ({ width: node.getBoundingClientRect().width, height: node.getBoundingClientRect().height,
    background: getComputedStyle(node).backgroundColor, badge: node.querySelector('.workspace-notifications-badge')?.textContent ?? node.parentElement?.querySelector('.workspace-notifications-badge')?.textContent }));
  await bell.click();
  await page.mouse.move(20, 200);
  await expect(tray).toHaveCount(0);
  await expect(bell).toHaveAttribute('aria-pressed', 'false');
  await expect(bell.locator('.workspace-notification-outline')).toHaveCSS('opacity', '1');
  await expect(bell.locator('.workspace-notification-solid')).toHaveCSS('opacity', '0');
  await expect.poll(() => bell.evaluate(node => getComputedStyle(node).backgroundColor)).not.toBe(openButton.background);
  const closedButton = await bell.evaluate(node => ({ width: node.getBoundingClientRect().width, height: node.getBoundingClientRect().height,
    badge: node.querySelector('.workspace-notifications-badge')?.textContent ?? node.parentElement?.querySelector('.workspace-notifications-badge')?.textContent }));
  expect(closedButton.width).toBeCloseTo(openButton.width, 1);
  expect(closedButton.height).toBeCloseTo(openButton.height, 1);
  expect(closedButton.badge).toBe(openButton.badge);
  await page.screenshot({ path: `tmp/notification-bell-closed-${width}-${theme}.png` });
  await bell.click();
  await page.mouse.move(20, 200);
  await expect(tray).toBeVisible();
  await expect(bell.locator('.workspace-notification-solid')).toHaveCSS('opacity', '1');
  await expect(tray.locator('.session-notification-card')).toHaveCount(18);
  await expect(tray.getByRole('button', { name: 'Load more notifications', exact: true })).toHaveCount(0);
  await expect.poll(() => tray.evaluate(node => node.getAnimations().some(animation => animation.playState === 'running'))).toBe(false);
  await page.screenshot({ path: `tmp/notification-tray-initial-${width}-${theme}.png` });
  const box = (await tray.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(8);
  expect(box.x + box.width).toBeLessThanOrEqual(width);
  expect(box.y + box.height).toBeLessThanOrEqual(844);
  const toolbar = (await page.locator('.composer-top-toolbar').boundingBox())!;
  expect(box.y).toBeCloseTo(0, 0);
  expect(box.y + box.height).toBeCloseTo(844, 0);
  const topAnchor = touch ? await header.locator('[data-workspace-top-controls]').evaluate(node => node.getBoundingClientRect().bottom)
    : await header.evaluate(node => node.getBoundingClientRect().bottom);
  const showTop = topAnchor + 12;
  expect((await tray.locator('.session-notification-card').first().boundingBox())!.y).toBeCloseTo(showTop, 0);
  expect(toolbar.y - 12).toBeGreaterThan(showTop);
  const card = tray.locator('.session-notification-card').first();
  expect(await card.evaluate(node => getComputedStyle(node).backdropFilter)).toContain('blur(10px)');
  await expect.poll(() => tray.locator('.session-notification-card[data-tray-fade]').count()).toBeGreaterThan(0);
  expect(await tray.locator('.session-notification-card[data-tray-fade]').last().evaluate(node => node.style.maskImage)).toContain('linear-gradient');
  await expect(tray.locator('.lg-scroll-view')).toHaveCSS('mask-image', 'none');
  await expect(tray.locator('.lg-scroller')).toHaveCSS('display', 'none');
  await expect(tray.locator('.notification-tray-scroll')).toHaveCSS('mask-image', 'none');
  const shadowRoom = await card.evaluate(node => {
    const parent = node.closest('.lg-scroll-view')!;
    const cardBounds = node.getBoundingClientRect();
    const scrollBounds = parent.getBoundingClientRect();
    return Math.min(cardBounds.left - scrollBounds.left, scrollBounds.right - cardBounds.right);
  });
  expect(shadowRoom).toBeGreaterThanOrEqual(12);
  const verticalDrag = await (async () => {
    const bounds = (await card.boundingBox())!;
    const x = bounds.x + bounds.width / 2;
    const y = bounds.y + bounds.height / 2;
    const browser = await context.newCDPSession(page);
    await browser.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
    for (let step = 1; step <= 8; step++) await browser.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: y - 120 * step / 8 }] });
    await browser.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await browser.detach();
    return tray.locator('.lg-scroll-view').evaluate(node => ({ top: node.scrollTop, cardTranslate: getComputedStyle(node.querySelector('.session-notification-card')!).translate,
      animations: [...node.querySelectorAll('.session-notification-card')].reduce((count, item) => count + item.getAnimations().filter(animation => animation.playState === 'running').length, 0) }));
  })();
  expect(verticalDrag.top).toBeGreaterThan(0);
  expect(verticalDrag.top).toBeGreaterThan(90);
  expect(verticalDrag.cardTranslate).toBe('none');
  expect(verticalDrag.animations).toBe(0);
  await tray.locator('.lg-scroll-view').evaluate(node => { node.scrollTop = 0; });
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => resolve(undefined))));
  if (!touch) {
    const scroller = tray.locator('.lg-scroll-view');
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.wheel(0, 120);
    await expect.poll(() => scroller.evaluate(node => node.scrollTop)).toBeGreaterThan(0);
    await scroller.evaluate(node => { node.scrollTop = 0; });
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => resolve(undefined))));
  }
  if (touch) {
    await header.getByRole('button', { name: 'Notifications (18)', exact: true }).click();
    await header.getByRole('button', { name: 'Workspace views: Chat', exact: true }).click();
    const picker = header.getByRole('radiogroup', { name: 'Workspace views' });
    await expect(picker).toBeVisible();
    await expect(header.locator('.workspace-view-disclosure')).not.toHaveAttribute('data-picker-transition');
    await picker.getByRole('radio', { name: 'Chat', exact: true }).click();
    await expect(picker).toHaveCount(0);
    await header.getByRole('button', { name: 'Notifications (18)', exact: true }).click();
  }
  const swipe = async (direction: number) => {
    const bounds = (await card.boundingBox())!;
    const x = direction > 0 ? bounds.x + 50 : bounds.x + bounds.width - 50;
    if (width === 320) {
      const browser = await context.newCDPSession(page);
      const point = (x: number) => [{ x, y: bounds.y + bounds.height / 2 }];
      await browser.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: point(x) });
      for (let step = 1; step <= 8; step++) await browser.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: point(x + direction * 105 * step / 8) });
      await browser.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await browser.detach();
      return;
    }
    await page.mouse.move(x, bounds.y + bounds.height / 2);
    await page.mouse.down();
    await page.mouse.move(x + direction * 105, bounds.y + bounds.height / 2, { steps: 8 });
    await page.mouse.up();
  };
  await swipe(-1);
  await expect.poll(() => removed).toEqual([18]);
  await expect(header.getByRole('button', { name: 'Notifications (17)', exact: true })).toBeVisible();
  expect(page.url()).toContain('/session/e2e-main');
  await swipe(1);
  await expect.poll(() => removed).toEqual([18, 17]);
  rejectDeletion = true;
  await card.getByRole('button', { name: 'Dismiss notification', exact: true }).click();
  await expect(tray.getByRole('alert')).toBeVisible();
  await expect(card).not.toHaveAttribute('aria-busy');
  await expect(card).toHaveCSS('opacity', '1');
  rejectDeletion = false;
  await tray.getByRole('button', { name: 'Retry', exact: true }).click();
  await expect(tray.getByRole('alert')).toHaveCount(0);
  await tray.locator('.lg-scroll-view').evaluate(node => { node.scrollTop = node.scrollHeight; node.dispatchEvent(new Event('scroll', { bubbles: true })); });
  await expect.poll(() => tray.locator('.session-notification-card').count()).toBeGreaterThan(6);
  await expect(tray.getByRole('status')).toHaveCount(0);
  await expect.poll(() => tray.evaluate(node => [...node.querySelectorAll('.session-notification-card')]
    .some(card => card.getAnimations().some(animation => animation.playState === 'running')))).toBe(false);
  await tray.locator('.lg-scroll-view').evaluate(node => { node.scrollTop = node.scrollHeight; });
  const lastCard = tray.locator('.session-notification-card').last();
  await expect.poll(async () => {
    const view = await tray.locator('.lg-scroll-view').boundingBox();
    const card = await lastCard.boundingBox();
    const toolbar = await page.locator('.composer-top-toolbar').boundingBox();
    return Boolean(view && card && toolbar && card.y >= view.y && card.y + card.height <= toolbar.y - 12);
  }).toBe(true);
  await expect(lastCard).not.toHaveAttribute('data-tray-fade');
  await page.screenshot({ path: `tmp/notification-tray-${width}-${theme}.png` });
  await header.getByRole('button', { name: 'Notifications (16)', exact: true }).click();
  await expect(tray).toHaveCount(0);
  await header.getByRole('button', { name: 'Notifications (16)', exact: true }).click();
  await page.locator('[data-slot="composer-text-input"]').click();
  await expect(tray).toBeVisible();
  await expect(page.locator('[data-slot="composer-text-input"]')).toBeFocused();
  await page.setViewportSize({ width, height: 600 });
  await expect.poll(async () => {
    const bounds = (await tray.boundingBox())!;
    return bounds.y <= 0 && bounds.height >= 600;
  }).toBe(true);
  await page.locator('[data-slot="composer-text-input"]').fill(Array.from({ length: 14 }, () => 'A longer draft in the composer').join('\n'));
  await expect.poll(async () => {
    const bounds = (await tray.boundingBox())!;
    return bounds.y <= 0 && bounds.height >= 600;
  }).toBe(true);
  await expect(tray.getByRole('button', { name: 'Clear all notifications', exact: true })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(tray).toHaveCount(0);
  if (width === 390 && theme === 'light') {
    await page.reload();
    await expect(tray).toBeVisible();
    autoExpand = false;
    await page.reload();
    await expect(header.getByRole('button', { name: 'Notifications (16)', exact: true })).toBeVisible();
    await expect(tray).toHaveCount(0);
    await header.getByRole('button', { name: 'Notifications (16)', exact: true }).click();
    await expect(tray).toBeVisible();
  }
  records = [];
  await page.reload();
  await expect(header.getByRole('button', { name: 'Notifications', exact: true })).toBeVisible();
  await expect(tray).toHaveCount(0);
  await expect(page.getByText('All caught up', { exact: true })).toHaveCount(0);
  const emptyBell = header.getByRole('button', { name: 'Notifications', exact: true });
  await expect(emptyBell).toHaveAttribute('aria-pressed', String(autoExpand));
  await emptyBell.click();
  await expect(emptyBell).toHaveAttribute('aria-pressed', String(!autoExpand));
  await expect(emptyBell.locator(autoExpand ? '.workspace-notification-outline' : '.workspace-notification-solid')).toHaveCSS('opacity', '1');
  await expect(tray).toHaveCount(0);
  await emptyBell.click();
  await expect(emptyBell).toHaveAttribute('aria-pressed', String(autoExpand));
  await expect(tray).toHaveCount(0);
});
