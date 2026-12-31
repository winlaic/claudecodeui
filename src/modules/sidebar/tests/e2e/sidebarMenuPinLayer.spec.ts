import { expect, test } from '@playwright/test';
import sharp from 'sharp';

import { swipeSession } from '@/modules/sidebar/tests/e2e/swipeSession';

test.use({ isMobile: true, hasTouch: true, viewport: { width: 390, height: 900 } });

test.beforeEach(async ({ page, request, context }) => {
  const credentials = { username: 'codex-e2e', password: 'local-browser-fixture-password' };
  let account = await (await request.post('http://127.0.0.1:3088/api/auth/login', { data: credentials })).json();
  if (!account.success) account = await (await request.post('http://127.0.0.1:3088/api/auth/register', { data: credentials })).json();
  await request.post('http://127.0.0.1:3088/api/user/complete-onboarding', { headers: { Authorization: `Bearer ${account.token}` } });
  await context.addInitScript(token => localStorage.setItem('auth-token', token), account.token);
  await page.route('https://fonts.googleapis.com/**', route => route.fulfill({ contentType: 'text/css', body: '' }));
});

test('hidden actions never intercept taps or show through while a pin request is pending', async ({ page }) => {
  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/api/providers/sessions/*/pin', async route => {
    await pending;
    await route.abort();
  });
  await page.goto('/session/e2e-main');
  await page.getByRole('button', { name: 'Open menu', exact: true }).tap();
  const sidebar = page.locator('.sidebar-material');
  await expect.poll(() => sidebar.evaluate(node => node.getBoundingClientRect().left)).toBe(0);
  const row = sidebar.locator('[data-session-id="e2e-main"] .sidebar-session-row');
  const hits = () => row.evaluate(node => {
    const { x, y, width, height } = node.getBoundingClientRect();
    return [22, width - 66, width - 22].map(dx =>
      Boolean(document.elementFromPoint(x + dx, y + height / 2)?.closest('.sidebar-session-navigation')));
  });
  const pins = sidebar.locator('.sidebar-session-options > .lg-sidebar-menu-action');
  await expect(pins.first()).toBeEnabled();
  expect(await hits()).toEqual([true, true, true]);
  await swipeSession(row, 'pin');
  expect(await hits()).toEqual([false, true, true]);
  try {
    await row.locator('.lg-sidebar-menu-action').tap();
    await expect(pins.first()).toBeDisabled();
    await expect(row).not.toHaveAttribute('data-swipe');
    expect(await pins.count()).toBeGreaterThan(1);
    for (const pin of await pins.all()) await expect(pin).toHaveCSS('opacity', '0');
    expect(await hits()).toEqual([true, true, true]);
  } finally {
    release();
  }
});

test('fast closing keeps the actions masked through release and never switches to pin', async ({ page }) => {
  await page.goto('/session/e2e-main');
  await page.getByRole('button', { name: 'Open menu', exact: true }).tap();
  const sidebar = page.locator('.sidebar-material');
  await expect.poll(() => sidebar.evaluate(node => node.getBoundingClientRect().left)).toBe(0);
  const row = sidebar.locator('[data-session-id="e2e-main"] .sidebar-session-row');
  await swipeSession(row, 'actions');
  const [violations] = await Promise.all([
    row.evaluate(node => new Promise<string[]>(resolve => {
      const options = node.querySelector('.sidebar-session-options')!;
      const button = options.querySelector('.sidebar-swipe-delete')!;
      const errors: string[] = [];
      const sample = () => {
        const style = getComputedStyle(button);
        if (getComputedStyle(options).clipPath === 'none' && Number(style.opacity) > 0) errors.push('unmasked');
        if (node.hasAttribute('data-swiping') && style.pointerEvents !== 'none') errors.push('clickable');
        if (!node.hasAttribute('data-swipe')) resolve(errors);
        else requestAnimationFrame(sample);
      };
      sample();
    })),
    swipeSession(row, 'close'),
  ]);
  expect(violations).toEqual([]);
  await swipeSession(row, 'actions');
  await swipeSession(row, 'overshoot');
  await expect(row.locator('.lg-sidebar-menu-action')).toHaveCSS('opacity', '0');
});

test('touch rows show live activity, keep running sessions safe and confirm deletion of idle sessions', async ({ page }) => {
  await page.route('**/api/providers/sessions/running', route => route.fulfill({ json: { success: true, data: {
    sessions: [{ sessionId: 'e2e-main', provider: 'codex', canInterrupt: true, startedAt: Date.now() - 30_000 }],
  } } }));
  await page.goto('/session/e2e-search-typed');
  await page.getByRole('button', { name: 'Open menu', exact: true }).tap();
  const sidebar = page.locator('.sidebar-material');
  await expect.poll(() => sidebar.evaluate(node => node.getBoundingClientRect().left)).toBe(0);
  const busy = sidebar.locator('[data-session-id="e2e-main"] .sidebar-session-row');
  const idle = sidebar.locator('[data-session-id="e2e-search-typed"] .sidebar-session-row');
  await expect(busy.locator('.sidebar-session-spinner')).toBeVisible();
  await expect(busy.locator('.sidebar-session-indicator')).toHaveCSS('opacity', '1');
  await swipeSession(busy, 'actions');
  await expect(busy.locator('.sidebar-swipe-delete')).toHaveCount(0);
  await expect(busy.locator('.sidebar-action-menu > button')).toHaveCSS('opacity', '1');
  await swipeSession(idle, 'actions');
  await expect(busy).not.toHaveAttribute('data-swipe');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await idle.locator('.sidebar-swipe-delete').tap();
  await expect(page.getByRole('button', { name: 'Delete permanently' })).toBeVisible();
  await page.getByRole('button', { name: 'Cancel', exact: true }).tap();
  await expect(idle).not.toHaveAttribute('data-swipe');
  await expect(page).toHaveURL(/\/session\/e2e-search-typed$/);
});

for (const theme of ['light', 'dark']) for (const preset of ['full', 'low']) test(`swiped menus cover and frost session rows in ${theme}/${preset}`, async ({ page }) => {
  const sessionTitle = (index: number) => `Layer conversation ${index}${index === 3 ? ' · 一个很长的对话标题用于验证省略号按钮的触摸区域和文字截断行为' : ''}`;
  await page.route('**/api/user/preferences', route => route.fulfill({ json: { preferences: { theme, liquidGlassMobile: { preset } } } }));
  await page.route('**/api/projects', async route => {
    const projects = await (await route.fetch()).json();
    const reference = projects.find((project: { sessions?: { id: string }[] }) => project.sessions?.some(session => session.id === 'e2e-main'));
    await route.fulfill({ json: [{ ...reference,
      sessions: [reference.sessions.find((session: { id: string }) => session.id === 'e2e-main'), ...Array.from({ length: 8 }, (_, i) => ({ id: `layer-${i}`, provider: 'codex', summary: sessionTitle(i), lastActivity: '2026-12-23T05:00:00Z' }))],
      sessionMeta: { total: 9, hasMore: false } }] });
  });
  await page.goto('/session/e2e-main');
  await page.getByRole('button', { name: 'Open menu', exact: true }).tap();
  const sidebar = page.locator('.sidebar-material');
  await expect.poll(() => sidebar.evaluate(node => node.getBoundingClientRect().left)).toBe(0);
  const row = sidebar.locator('[data-session-id="e2e-main"] .sidebar-session-row');
  const card = row.locator('.sidebar-session-navigation');
  const title = row.locator('.sidebar-session-title');
  const initialCard = (await card.boundingBox())!;
  const initialTitle = (await title.boundingBox())!;
  await expect(row.locator('.sidebar-session-indicator')).toHaveCSS('opacity', '1');
  await expect(row.locator('.sidebar-action-menu > button')).toHaveCSS('opacity', '0');
  await swipeSession(row, 'pin');
  expect((await title.boundingBox())!.x - initialTitle.x).toBeCloseTo(44, 0);
  await expect(row.locator('.lg-sidebar-menu-action')).toHaveCSS('opacity', '1');
  await expect(row.locator('.lg-sidebar-menu-action svg').first()).toHaveCSS('filter', 'none');
  await row.locator('.sidebar-session-title').tap();
  await expect(row).not.toHaveAttribute('data-swipe');
  await swipeSession(row, 'actions');
  expect((await title.boundingBox())!.x - initialTitle.x).toBeCloseTo(-88, 0);
  expect((await card.boundingBox())!.width).toBeCloseTo(initialCard.width, 0);
  await expect(row.locator('.sidebar-swipe-delete')).toHaveCSS('opacity', '1');
  await expect(row.locator('.sidebar-swipe-delete svg')).toHaveCSS('filter', 'none');
  await row.getByRole('button', { name: 'Session options for Browser fixture', exact: true }).tap();
  const menu = page.getByRole('menu');
  await expect(menu).not.toHaveAttribute('data-morphing');
  await expect(menu.locator('.lg-menu-content')).toHaveCSS('transform', 'none');
  await page.screenshot({ path: `tmp/sidebar-pin-layer-${theme}-${preset}.png` });
  // Sample two cycles of the 4px test pattern through the gap between the
  // menu icon and its label, without counting foreground text as leakage.
  // Glisse also renders a decorative SVG outside the menu items.
  const firstIcon = (await menu.getByRole('menuitem').first().locator('svg.lucide').boundingBox())!;
  for (const name of ['Browser fixture', 'Layer conversation 1']) {
    const title = sidebar.locator('.sidebar-session-title').filter({ hasText: name });
    const bounds = (await title.boundingBox())!;
    // The swiped title extends beyond the clip. Sample the part under the menu.
    const point = { x: firstIcon.x + firstIcon.width + 5, y: bounds.y + bounds.height / 2 };
    const hit = await menu.evaluate((node, point) => node.contains(document.elementFromPoint(point.x, point.y)), point);
    await title.evaluate(node => {
      (node as HTMLElement).style.setProperty('background', 'repeating-linear-gradient(90deg,#000 0 2px,#fff 2px 4px)', 'important');
      (node as HTMLElement).style.color = 'transparent';
    });
    const clip = { x: Math.ceil(point.x - 4), y: Math.ceil(point.y - 7), width: 8, height: 14 };
    const pixels = await sharp(await page.screenshot({ clip })).removeAlpha().raw().toBuffer();
    const values = Array.from(pixels).filter((_, i) => i % 3 === 0);
    const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
    const contrast = Math.sqrt(values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / values.length);
    expect(hit).toBe(true);
    expect(contrast).toBeLessThan(35);
    await title.evaluate(node => { (node as HTMLElement).style.removeProperty('background'); (node as HTMLElement).style.removeProperty('color'); });
  }
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  for (const index of [0, 3, 7]) {
    const conversation = sidebar.locator(`[data-session-id="layer-${index}"] .sidebar-session-row`);
    const trigger = conversation.getByRole('button', { name: `Session options for ${sessionTitle(index)}`, exact: true });
    await swipeSession(conversation, 'actions');
    const title = conversation.locator('.sidebar-session-title');
    const width = (await title.boundingBox())!.width;
    await trigger.tap();
    await expect(trigger).toHaveAttribute('aria-expanded', 'true');
    await expect(menu).toBeVisible();
    await expect(menu).not.toHaveAttribute('data-morphing');
    expect((await title.boundingBox())!.width).toBeCloseTo(width, 0);
    await page.keyboard.press('Escape');
    await expect(menu).toHaveCount(0);
    await expect(trigger).toHaveAttribute('aria-expanded', 'false');
  }
});
