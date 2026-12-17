import { expect, test } from '@playwright/test';

const prefix = process.env.CLOUDCLI_TEST_PREFIX ?? '';
const scenarios = [
  { name: 'running', working: true, unread: false, pending: false, tone: 'green' },
  { name: 'idle unread', working: false, unread: true, pending: false, tone: 'green' },
  { name: 'running with questions', working: true, unread: true, pending: true, tone: 'orange' },
  { name: 'idle with questions', working: false, unread: true, pending: true, tone: 'orange' },
  { name: 'idle read', working: false, unread: false, pending: false, tone: 'neutral' },
];

test.setTimeout(120_000);
test.beforeEach(async ({ page, request, context }) => {
  const credentials = { username: 'codex-e2e', password: 'local-browser-fixture-password' };
  let account = await (await request.post(`${prefix}/api/auth/login`, { data: credentials })).json();
  if (!account.success) account = await (await request.post(`${prefix}/api/auth/register`, { data: credentials })).json();
  expect(account.success).toBe(true);
  await request.post(`${prefix}/api/user/complete-onboarding`, { headers: { Authorization: `Bearer ${account.token}` } });
  await context.addInitScript(token => localStorage.setItem('auth-token', token), account.token);
  await page.route('https://fonts.googleapis.com/**', route => route.fulfill({ contentType: 'text/css', body: '' }));
});

function readMaterial(element: Element) {
  const row = getComputedStyle(element), halo = getComputedStyle(element, '::before');
  const bounds = element.getBoundingClientRect();
  return { background: row.backgroundColor, shadow: row.boxShadow, border: row.borderColor,
    gradient: row.backgroundImage, animation: row.animationName, transform: row.transform,
    haloShadow: halo.boxShadow, haloAnimation: halo.animationName, haloBackground: halo.backgroundColor,
    titleWeight: getComputedStyle(element.querySelector('.sidebar-session-title')!).fontWeight,
    width: bounds.width, height: bounds.height };
}

for (const theme of ['light', 'dark'] as const) for (const scenario of scenarios) {
  test(`${theme} ${scenario.name}: status tint agrees in both lists and selection adds only a neutral contour`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.emulateMedia({ colorScheme: theme });
    let sendUnread: () => void = () => {};
    await page.routeWebSocket(/\/ws\?/, socket => {
      const server = socket.connectToServer();
      socket.onMessage(message => server.send(message));
      server.onMessage(message => socket.send(message));
      sendUnread = () => socket.send(JSON.stringify({ kind: 'text', sessionId: 'e2e-main', content: 'Unseen status content' }));
    });
    await page.route('**/api/providers/sessions/running', route => route.fulfill({ json: { success: true, data: {
      sessions: scenario.working ? [{ sessionId: 'e2e-main', provider: 'codex', background: true, startedAt: Date.now() - 30_000 }] : [],
      pendingQuestionSessionIds: scenario.pending ? ['e2e-main'] : [],
    } } }));
    await page.goto(`${prefix}/session/e2e-search-typed`, { waitUntil: 'domcontentloaded' });
    const sidebar = page.locator('.sidebar-material');
    await sidebar.getByRole('button', { name: 'Projects', exact: true }).click();
    const title = sidebar.locator('.sidebar-project-surface').first();
    if (await title.locator('.lucide-chevron-right').count() > 0) await title.click();
    const primaryRgb = (await sidebar.getByRole('button', { name: 'New Session', exact: true }).first()
      .evaluate(element => getComputedStyle(element).backgroundColor)).match(/[\d.]+/g)!.slice(0, 3).join(', ');
    await expect.poll(() => title.evaluate(element => getComputedStyle(element).backgroundColor))
      .toBe(`rgb(${primaryRgb})`);
    expect(await title.evaluate(element => getComputedStyle(element).backdropFilter)).toBe('none');
    expect(await title.evaluate(element => getComputedStyle(element).backgroundImage)).toBe('none');
    expect(await title.locator('.truncate.text-sm').first().evaluate(element => getComputedStyle(element).color)).toBe('rgb(255, 255, 255)');
    const project = sidebar.locator('[data-session-id="e2e-main"] .sidebar-session-surface');
    await expect(project).toBeVisible();
    if (scenario.unread) sendUnread();
    await expect(project).toHaveAttribute('data-session-tone', scenario.tone);
    await expect(project).toHaveAttribute('data-session-working', String(scenario.working));
    if (scenario.tone !== 'neutral') {
      const rgb = scenario.tone === 'orange' ? '245, 158, 11' : '34, 197, 94';
      await expect.poll(() => project.evaluate(element => getComputedStyle(element).backgroundColor))
        .toBe(`rgba(${rgb}, ${theme === 'dark' ? '0.14' : '0.1'})`);
    }
    await page.mouse.move(1200, 500);
    const material = await project.evaluate(readMaterial);
    expect(material.titleWeight).toBe('400');
    expect(material.animation).toBe('none');
    expect(material.haloAnimation).toBe(scenario.working ? 'sidebar-session-breath' : 'none');
    expect(material.haloShadow === 'none').toBe(!scenario.working);
    if (scenario.tone !== 'neutral') {
      const rgb = scenario.tone === 'orange' ? '245, 158, 11' : '34, 197, 94';
      expect(material.background).toBe(`rgba(${rgb}, ${theme === 'dark' ? '0.14' : '0.1'})`);
    }
    expect(material.haloShadow).not.toContain('inset');
    await sidebar.getByRole('button', { name: 'Conversations', exact: true }).click();
    const row = sidebar.locator('[data-testid="recent-conversation-row"][href$="/session/e2e-main"]');
    await expect(row).toHaveAttribute('data-session-tone', scenario.tone);
    await expect(row).toHaveAttribute('data-session-selected', 'false');
    await page.mouse.move(1200, 500);
    const unselected = await row.evaluate(readMaterial);
    expect(unselected.background).toBe(material.background);
    expect(unselected.haloShadow).toBe(material.haloShadow);
    expect(unselected.haloAnimation).toBe(material.haloAnimation);
    await row.click();
    await page.mouse.move(1200, 500);
    // Viewing an idle unread session clears unread state; active work and questions retain their tint.
    const selectedTone = scenario.tone === 'green' && !scenario.working ? 'neutral' : scenario.tone;
    await expect(row).toHaveAttribute('data-session-tone', selectedTone);
    await expect(row).toHaveAttribute('aria-current', 'page');
    await expect(row).toHaveAttribute('data-session-selected', 'true');
    await expect.poll(() => row.evaluate(element => getComputedStyle(element).boxShadow)).toMatch(/0px 0px 0px 1px inset/);
    if (selectedTone !== scenario.tone) await expect.poll(() => row.evaluate(element => getComputedStyle(element).backgroundColor)).not.toBe(unselected.background);
    await row.evaluate(async element => {
      await Promise.all(element.getAnimations().filter(animation => animation instanceof CSSTransition)
        .map(animation => animation.finished.catch(() => {})));
    });
    const selected = await row.evaluate(readMaterial);
    expect(selected.titleWeight).toBe('500');
    expect(selected.width).toBe(unselected.width);
    expect(selected.height).toBe(unselected.height);
    expect(selected.border).toBe(unselected.border);
    expect(selected.haloAnimation).toBe(unselected.haloAnimation);
    if (selectedTone === scenario.tone) expect(selected.background).toBe(unselected.background);
    await row.hover();
    expect((await row.evaluate(readMaterial)).background).toBe(selected.background);
    expect((await row.evaluate(readMaterial)).transform).toBe('none');
    await sidebar.getByRole('button', { name: 'Projects', exact: true }).click();
    await expect(project).toHaveAttribute('data-session-selected', 'true');
    expect((await project.evaluate(readMaterial)).titleWeight).toBe('500');
    console.log(JSON.stringify({ event: 'session-row-status-material', theme, scenario, primaryRgb,
      projectBackground: await title.evaluate(element => getComputedStyle(element).backgroundColor), material, unselected, selected }));
  });
}

for (const width of [390, 820]) for (const theme of ['light', 'dark'] as const) {
  test(`${theme} selected question row at ${width}px retains orange tint and a neutral contour`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.emulateMedia({ colorScheme: theme });
    await page.route('**/api/providers/sessions/running', route => route.fulfill({ json: { success: true, data: {
      sessions: [{ sessionId: 'e2e-main', provider: 'codex', background: true, startedAt: Date.now() - 30_000 }],
      pendingQuestionSessionIds: ['e2e-main'],
    } } }));
    await page.goto(`${prefix}/session/e2e-main`, { waitUntil: 'domcontentloaded' });
    await expect(page.locator('[data-slot="composer-text-input"]')).toBeVisible();
    if (width < 768) await page.getByRole('button', { name: 'Open menu', exact: true }).click();
    const sidebar = page.locator('.sidebar-material');
    const title = sidebar.locator('.sidebar-project-surface').first();
    if (await title.locator('.lucide-chevron-right').count() > 0) await title.click();
    const row = sidebar.locator('[data-session-id="e2e-main"] .sidebar-session-surface');
    const primaryRgb = (await sidebar.getByRole('button', { name: 'New Session', exact: true }).first()
      .evaluate(element => getComputedStyle(element).backgroundColor)).match(/[\d.]+/g)!.slice(0, 3).join(', ');
    await expect.poll(() => title.evaluate(element => getComputedStyle(element).backgroundColor))
      .toBe(`rgb(${primaryRgb})`);
    expect(await title.locator('.truncate.text-sm').first().evaluate(element => getComputedStyle(element).color)).toBe('rgb(255, 255, 255)');
    expect(await title.evaluate(element => getComputedStyle(element).backdropFilter)).toBe('none');
    await expect(row).toBeVisible();
    await expect(row).toHaveAttribute('data-session-tone', 'orange');
    await expect(row).toHaveAttribute('aria-current', 'page');
    const material = await row.evaluate(readMaterial);
    expect(material.background).toBe(`rgba(245, 158, 11, ${theme === 'dark' ? '0.14' : '0.1'})`);
    expect(material.shadow).toMatch(/0px 0px 0px 1px inset/);
    expect(material.titleWeight).toBe('500');
    expect(material.haloAnimation).toBe('sidebar-session-breath');
    if (width >= 768) {
      await title.hover();
      await title.getByTitle('Rename project (F2)', { exact: true }).click();
      const input = title.locator('input');
      await expect(input).toBeVisible();
      const colors = await input.evaluate(element => ({ color: getComputedStyle(element).color,
        background: getComputedStyle(element).backgroundColor }));
      expect(colors.color).not.toBe(colors.background);
      await input.press('Escape');
      await expect(input).toHaveCount(0);
    }
  });
}
