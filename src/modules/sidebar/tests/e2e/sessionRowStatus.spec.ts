import { expect, test } from '@playwright/test';

const prefix = process.env.CLOUDCLI_TEST_PREFIX ?? '';
const scenarios = [
  { name: 'running', working: true, unread: false, pending: false, failed: false, status: 'neutral' },
  { name: 'completed unread', working: false, unread: true, pending: false, failed: false, status: 'completed' },
  { name: 'running with questions', working: true, unread: true, pending: true, failed: false, status: 'pending' },
  { name: 'unresolved questions', working: false, unread: true, pending: true, failed: false, status: 'pending' },
  { name: 'failed unread', working: false, unread: true, pending: false, failed: true, status: 'failed' },
  { name: 'idle read', working: false, unread: false, pending: false, failed: false, status: 'neutral' },
  { name: 'background task', working: true, background: true, unread: false, pending: false, failed: false, status: 'neutral' },
];

test.beforeEach(async ({ page, request, context }) => {
  const credentials = { username: 'codex-e2e', password: 'local-browser-fixture-password' };
  let account = await (await request.post(`${prefix}/api/auth/login`, { data: credentials })).json();
  if (!account.success) account = await (await request.post(`${prefix}/api/auth/register`, { data: credentials })).json();
  expect(account.success).toBe(true);
  await request.post(`${prefix}/api/user/complete-onboarding`, { headers: { Authorization: `Bearer ${account.token}` } });
  await context.addInitScript(token => localStorage.setItem('auth-token', token), account.token);
  await page.route('https://fonts.googleapis.com/**', route => route.fulfill({ contentType: 'text/css', body: '' }));
});

function material(element: Element) {
  const row = getComputedStyle(element), dot = getComputedStyle(element, '::before');
  const spinner = element.querySelector('.sidebar-session-spinner');
  return { background: row.backgroundColor, shadow: row.boxShadow, gradient: row.backgroundImage,
    dot: dot.backgroundColor, dotSize: dot.width, dotShadow: dot.boxShadow, dotAnimation: dot.animationName,
    spinnerAnimation: spinner ? getComputedStyle(spinner.firstElementChild!).animationName : null,
    weight: getComputedStyle(element.querySelector('.sidebar-session-title')!).fontWeight };
}

for (const theme of ['light', 'dark'] as const) for (const scenario of scenarios) {
  test(`${theme} ${scenario.name}: flat rows share independent unread, pending, error and running indicators`, async ({ page }) => {
    const backgroundOnly = 'background' in scenario && scenario.background;
    if (backgroundOnly) await page.addInitScript(() => localStorage.setItem('sidebar-width', '220'));
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.emulateMedia({ colorScheme: theme });
    let sendStatus = () => {};
    await page.routeWebSocket(/\/ws\?/, socket => {
      const server = socket.connectToServer();
      socket.onMessage(message => server.send(message));
      server.onMessage(message => socket.send(message));
      sendStatus = () => socket.send(JSON.stringify(scenario.failed
        ? { kind: 'session_notification', sessionId: 'e2e-main', notice: { id: 'failure', sessionId: 'e2e-main', event: 'failed', projectName: 'Project', sessionName: 'Session' } }
        : { kind: 'text', sessionId: 'e2e-main', content: 'Unread completed work' }));
    });
    await page.route('**/api/providers/sessions/running', route => route.fulfill({ json: { success: true, data: {
      sessions: scenario.working ? [{ sessionId: 'e2e-main', provider: 'codex', background: backgroundOnly, canInterrupt: !backgroundOnly, startedAt: Date.now() - 30_000 }] : [],
      pendingQuestionSessionIds: scenario.pending ? ['e2e-main'] : [],
    } } }));
    await page.goto(`${prefix}/session/e2e-search-typed`, { waitUntil: 'domcontentloaded' });
    const sidebar = page.locator('.sidebar-material');
    await sidebar.getByRole('radio', { name: 'Project', exact: true }).click();
    const title = sidebar.locator('.sidebar-project-surface').first();
    const expand = title.locator('.sidebar-project-name[aria-expanded="false"]');
    if (await expand.count() > 0) await expand.click();
    const project = sidebar.locator('[data-session-id="e2e-main"] .sidebar-session-surface');
    await expect(project).toBeVisible();
    if (scenario.unread) sendStatus();
    await expect(project).toHaveAttribute('data-session-status', scenario.status);
    await expect(project).toHaveAttribute('data-session-working', String(scenario.working));
    await page.mouse.move(1300, 900);
    const initial = await project.evaluate(material);
    if (scenario.name === 'running with questions') await page.screenshot({ path: test.info().outputPath('sidebar.png') });
    expect(initial.background).toBe('rgba(0, 0, 0, 0)');
    expect(initial.shadow).toBe('none'); expect(initial.gradient).toBe('none');
    expect(initial.dotShadow).toBe('none'); expect(initial.dotAnimation).toBe('none');
    expect(initial.spinnerAnimation).toBe(scenario.working && !backgroundOnly ? 'lg-spinner' : null);
    await expect(project.locator('.sidebar-session-background')).toHaveCount(backgroundOnly ? 1 : 0);
    await expect(project.locator('.sidebar-session-meta')).toContainText('Codex');
    expect(await project.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
    const dotColors: Record<string, string> = { completed: 'rgba(34, 197, 94, 0.68)', pending: 'rgba(245, 158, 11, 0.76)', failed: 'rgba(239, 68, 68, 0.76)', neutral: 'rgba(0, 0, 0, 0)' };
    expect(initial.dot).toBe(dotColors[scenario.status]);
    await project.hover();
    await expect.poll(async () => (await project.evaluate(material)).background).not.toBe(initial.background);
    await sidebar.getByRole('radio', { name: 'Chat', exact: true }).click();
    const row = sidebar.getByTestId('recent-conversation-row').filter({ hasText: 'Browser fixture' }).first();
    await expect(row).toBeVisible();
    await expect(row).toHaveAttribute('data-session-status', scenario.status);
    await expect(row.locator('.sidebar-session-background')).toHaveCount(backgroundOnly ? 1 : 0);
    await page.mouse.move(1300, 900);
    expect((await row.evaluate(material)).background).toBe('rgba(0, 0, 0, 0)');
    await row.click();
    await expect(page).toHaveURL(/\/session\/e2e-main$/);
    const selectedStatus = scenario.pending ? 'pending' : 'neutral';
    await expect(row).toHaveAttribute('data-session-status', selectedStatus);
    await expect(row).toHaveAttribute('aria-current', 'page');
    const selected = await row.evaluate(material);
    expect(selected.shadow).toBe('none');
    expect(selected.weight).toBe('500');
    await expect.poll(async () => (await row.evaluate(material)).background).not.toBe('rgba(0, 0, 0, 0)');
    await page.emulateMedia({ reducedMotion: 'reduce' });
    // Glisse's progress indicator fades its spokes instead of rotating the glyph.
    if (scenario.working && !backgroundOnly) await expect(row.locator('.sidebar-session-spinner')).toHaveCSS('transform', 'none');
  });
}
