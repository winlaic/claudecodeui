import { expect, test } from '@playwright/test';

test.use({ hasTouch: true, isMobile: true });

for (const width of [280, 320, 390, 430]) for (const height of [640, 740, 900]) test(`Enlarged Chinese loading text keeps the native wall reading position at ${width}x${height}`, async ({ page, context, request }) => {
  const credentials = { username: 'codex-e2e', password: 'local-browser-fixture-password' };
  let account = await (await request.post('http://127.0.0.1:3088/api/auth/login', { data: credentials })).json();
  if (!account.success) account = await (await request.post('http://127.0.0.1:3088/api/auth/register', { data: credentials })).json();
  expect(account.success).toBe(true);
  await request.post('http://127.0.0.1:3088/api/user/complete-onboarding', { headers: { Authorization: `Bearer ${account.token}` } });
  await context.addInitScript(token => {
    localStorage.setItem('auth-token', token);
    localStorage.setItem('user-preferences', JSON.stringify({ userLanguage: 'zh-CN' }));
  }, account.token);
  await page.route('**/api/user/preferences', route => route.fulfill({ json: { preferences: { userLanguage: 'zh-CN' } } }));
  await page.route('https://fonts.googleapis.com/**', route => route.fulfill({ contentType: 'text/css', body: '' }));
  await page.setViewportSize({ width, height });
  let releaseOlder!: () => void;
  const pending = new Promise<void>(resolve => { releaseOlder = resolve; });
  let olderStarted = false;
  await page.route('**/api/providers/sessions/e2e-main/messages*', async route => {
    const older = Number(new URL(route.request().url()).searchParams.get('offset') ?? 0) > 0;
    if (older) { olderStarted = true; await pending; }
    await route.fulfill({ json: { success: true, data: {
      messages: Array.from({ length: 20 }, (_, index) => {
        const number = older ? index : index + 20;
        return { id: `geometry-${number}`, sessionId: 'e2e-main', provider: 'codex', kind: 'text', role: number === 20 ? 'user' : 'assistant',
          content: `Geometry row ${number}\n\n${'完整阅读内容与项目的详细要求。\n'.repeat(number === 20 ? 100 : 5)}`,
          timestamp: new Date(Date.UTC(2026, 11, 11, 0, 0, number)).toISOString() };
      }), total: 40, hasMore: !older,
    } } });
  });
  const cdp = await context.newCDPSession(page);
  try {
    await page.goto('/session/e2e-main');
    const pane = page.locator('.chat-messages-pane');
    await expect(page.getByText('Geometry row 39', { exact: true })).toBeVisible();
    await page.addStyleTag({ content: '.chat-messages-pane + [role="status"] span { font-size: 48px; line-height: 56px; }' });
    await pane.evaluate(element => { element.scrollTop = 600; });
    await pane.evaluate(element => {
      let released = false;
      const wall = () => { if (released && element.scrollTop === 0) element.setAttribute('data-native-wall', 'true'); };
      element.addEventListener('touchend', () => { released = true; wall(); });
      element.addEventListener('scroll', wall);
      // A late loading commit can compensate from native zero before its queued scroll event is delivered.
      const descriptor = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollTop')!;
      Object.defineProperty(element, 'scrollTop', { get: () => descriptor.get!.call(element),
        set: (top: number) => { wall(); descriptor.set!.call(element, top); } });
    });
    const bounds = (await pane.boundingBox())!;
    const x = bounds.x + bounds.width * 0.5;
    const y = (fraction: number) => bounds.y + bounds.height * fraction;
    const timestamp = Date.now() / 1000;
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', timestamp, touchPoints: [{ x, y: y(0.18), id: 1 }] });
    for (const [index, fraction] of [0.42, 0.66, 0.9].entries()) {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', timestamp: timestamp + (index + 1) * 0.016, touchPoints: [{ x, y: y(fraction), id: 1 }] });
    }
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', timestamp: timestamp + 0.064, touchPoints: [] });
    await expect.poll(() => olderStarted).toBe(true);
    const loading = page.getByText('正在加载更早的消息...', { exact: true });
    await expect(loading).toBeVisible();
    await pane.evaluate(async element => {
      let previous = element.scrollTop; let stable = 0;
      for (let frame = 0; frame < 120; frame++) {
        await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
        stable = Math.abs(element.scrollTop - previous) < 0.5 ? stable + 1 : 0;
        previous = element.scrollTop;
        if (stable >= 4) return;
      }
      throw new Error('Native motion did not settle in the fixture');
    });
    await expect(pane).toHaveAttribute('data-native-wall', 'true');
    const row = pane.locator('[data-message-ids*="geometry-20"]');
    const before = await row.evaluate(element => {
      const pane = element.closest('.chat-messages-pane')!;
      return { offset: element.getBoundingClientRect().top - pane.getBoundingClientRect().top, top: pane.scrollTop };
    });
    const loadingRect = await loading.evaluate(element => element.parentElement!.parentElement!.getBoundingClientRect().toJSON());
    const recording = row.evaluate(async element => {
      const pane = element.closest('.chat-messages-pane')!;
      const read = () => element.getBoundingClientRect().top - pane.getBoundingClientRect().top;
      const offsets: number[] = [];
      const observer = new ResizeObserver(() => { if (offsets.length) offsets[offsets.length - 1] = read(); });
      observer.observe(pane.querySelector('.chat-content-width')!);
      element.setAttribute('data-recording', 'true');
      for (let frame = 0; frame < 30; frame++) {
        await new Promise<void>(resolve => requestAnimationFrame(() => resolve())); offsets.push(read());
      }
      observer.disconnect(); element.removeAttribute('data-recording'); return offsets;
    });
    await expect(row).toHaveAttribute('data-recording', 'true');
    releaseOlder();
    await expect(pane.locator('[data-message-ids]')).toHaveCount(40);
    const frames = await recording;
    const drift = Math.max(...frames.map(offset => Math.abs(offset - before.offset)));
    console.log(JSON.stringify({ width, height, paneHeight: bounds.height, loadingRect, before, drift, frames }));
    expect(drift).toBeLessThanOrEqual(2);
  } finally { releaseOlder(); await cdp.detach(); }
});
