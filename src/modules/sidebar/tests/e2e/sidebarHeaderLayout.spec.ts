import { expect, test } from '@playwright/test';

const prefix = process.env.CLOUDCLI_TEST_PREFIX ?? '';
for (const width of [320, 390, 820, 1440]) test.describe(`${width}px sidebar`, () => {
  test.use({ hasTouch: width < 768 });

  for (const theme of ['light', 'dark'] as const) {
  test(`sidebar header owns settings and creation at ${width}px in ${theme}`, async ({ page, request, context }) => {
    const credentials = { username: 'codex-e2e', password: 'local-browser-fixture-password' };
    let account = await (await request.post(`${prefix}/api/auth/login`, { data: credentials })).json();
    if (!account.success) account = await (await request.post(`${prefix}/api/auth/register`, { data: credentials })).json();
    await request.post(`${prefix}/api/user/complete-onboarding`, { headers: { Authorization: `Bearer ${account.token}` } });
    await context.addInitScript(token => localStorage.setItem('auth-token', token), account.token);
    let starRequests = 0;
    await page.route('https://api.github.com/**', route => {
      if (new URL(route.request().url()).pathname === '/repos/siteboon/claudecodeui') starRequests++;
      return route.fulfill({ json: { tag_name: 'v1.37.12', name: 'Current version', stargazers_count: 12345 } });
    });
    await page.route('https://fonts.googleapis.com/**', route => route.fulfill({ contentType: 'text/css', body: '' }));
    await page.route('**/api/providers/sessions/recent*', route => route.fulfill({ json: { success: true, data: {
      conversations: Array.from({ length: 80 }, (_, index) => ({ sessionId: `header-${index}`, provider: 'codex', projectId: null,
        projectDisplayName: 'Header test', sessionTitle: `Header conversation ${index}`, lastActivity: new Date().toISOString() })), total: 80, hasMore: false,
    } } }));
    await page.setViewportSize({ width, height: 1000 }); await page.emulateMedia({ colorScheme: theme });
    await page.goto(`${prefix}/session/e2e-main`); await expect(page.locator('[data-slot="composer-text-input"]')).toBeVisible();
    if (width < 768) await page.getByRole('button', { name: 'Open menu', exact: true }).click();
    const sidebar = page.locator('.sidebar-material');
    await expect.poll(() => sidebar.evaluate(node => node.getBoundingClientRect().left)).toBe(0);
    await expect(sidebar.locator('.liquid-sidebar-footer, .scroll-overlay-footer, .scroll-overlay-reserve')).toHaveCount(0);
    await expect(sidebar.locator('[class*="group/star"]')).toHaveCount(0);
    const search = sidebar.locator('.lg-input input');
    const create = sidebar.getByRole('button', { name: 'Create new project', exact: true });
    const settings = sidebar.getByRole('button', { name: 'Settings', exact: true });
    const actionOrder = await settings.locator('..').getByRole('button').evaluateAll(nodes => nodes.map(node => node.getAttribute('aria-label')));
    expect(actionOrder[1]).toBe('Settings');
    for (const name of ['Refresh projects and sessions (Ctrl+R)', 'Settings', 'Create new project']) {
      const button = sidebar.getByRole('button', { name, exact: true });
      const box = await button.boundingBox();
      expect(box?.width).toBe(40);
      expect(box?.height).toBe(40);
      expect(await button.evaluate(node => getComputedStyle(node).borderRadius)).toBe('50%');
    }
    const collapse = page.getByRole('button', { name: 'Hide sidebar', exact: true });
    if (await collapse.isVisible()) {
      const box = await collapse.boundingBox();
      expect(box?.width).toBe(40);
      expect(box?.height).toBe(40);
    }
    const refreshBox = (await sidebar.getByRole('button', { name: 'Refresh projects and sessions (Ctrl+R)', exact: true }).boundingBox())!;
    const settingsBox = (await settings.boundingBox())!;
    expect(settingsBox.x - refreshBox.x - refreshBox.width).toBe(8);
    if (await collapse.isVisible()) {
      const collapseBox = (await collapse.boundingBox())!;
      expect(collapseBox.x - settingsBox.x - settingsBox.width).toBe(8);
      expect(collapseBox.y).toBe(settingsBox.y);
    }
    const modeSegments = sidebar.locator('.sidebar-mode-switch [role="radio"]');
    await expect(modeSegments).toHaveCount(4);
    await expect(sidebar.locator('.sidebar-mode-filters')).toHaveCount(0);
    await expect(modeSegments).toHaveText(['Project', 'Chat', /Running/, 'Archive']);
    const segmentMetrics = await modeSegments.evaluateAll(nodes => nodes.map(node => {
      const segment = node.getBoundingClientRect();
      const label = node.querySelector('.lg-tab-text')!.getBoundingClientRect();
      return { width: segment.width, labelWidth: label.width, center: (segment.left + segment.right) / 2, labelCenter: (label.left + label.right) / 2 };
    }));
    expect(Math.abs(segmentMetrics[0].width - segmentMetrics[1].width)).toBeLessThanOrEqual(0.5);
    const switchWidth = (await sidebar.locator('.sidebar-mode-switch').first().boundingBox())!.width;
    expect(Math.abs(switchWidth - segmentMetrics.reduce((sum, segment) => sum + segment.width, 0))).toBeLessThanOrEqual(1);
    for (const segment of segmentMetrics) {
      expect(Math.abs(segment.center - segment.labelCenter)).toBeLessThanOrEqual(1);
      expect(segment.labelWidth).toBeLessThanOrEqual(segment.width);
      expect(Math.abs(segment.width - segmentMetrics[0].width)).toBeLessThanOrEqual(0.5);
    }
    await expect(search).toBeVisible(); await expect(create).toBeVisible();
    const segmentBox = (await sidebar.locator('.sidebar-mode-switch').first().boundingBox())!;
    const searchBox = (await sidebar.locator('.lg-input').boundingBox())!;
    expect(searchBox.y - segmentBox.y - segmentBox.height).toBe(8);
    const listViewport = sidebar.locator('.lg-sidebar-content');
    const listViewportBox = (await listViewport.boundingBox())!;
    expect(listViewportBox.y - searchBox.y - searchBox.height).toBe(8);
    expect(searchBox.x).toBe(12);

    if (width >= 768) {
      await settings.hover();
      await expect(settings).toHaveAttribute('data-within', '');
      await expect.poll(() => settings.evaluate(node => getComputedStyle(node).backgroundColor)).toBe(
        theme === 'dark' ? 'rgba(255, 255, 255, 0.1)' : 'rgba(255, 255, 255, 0.18)',
      );
      if (await collapse.isVisible()) {
        await collapse.hover();
        expect(await collapse.evaluate(node => getComputedStyle(node).backgroundImage)).toContain(
          theme === 'dark' ? '0.1' : '0.18',
        );
      }
    }
    const { inputBox, buttonBox } = await sidebar.evaluate(node => ({
      inputBox: node.querySelector('.lg-input')!.getBoundingClientRect().toJSON(),
      buttonBox: node.querySelector('button[aria-label="Create new project"]')!.getBoundingClientRect().toJSON(),
    }));
    expect(inputBox.height).toBe(40); expect(buttonBox.height).toBe(inputBox.height);
    expect(buttonBox.y).toBe(inputBox.y); expect(buttonBox.x - inputBox.x - inputBox.width).toBe(8);
    const sidebarBox = (await sidebar.boundingBox())!; expect(buttonBox.x + buttonBox.width).toBeLessThanOrEqual(sidebarBox.x + sidebarBox.width);
    for (const name of ['Chat', 'Running', 'Archive', 'Project', 'Chat']) {
      await sidebar.getByRole('radio', { name, exact: true }).click();
      await expect(sidebar.getByRole('radio', { name, exact: true })).toHaveAttribute('aria-checked', 'true');
      await expect(sidebar.locator('.sidebar-mode-switch [aria-checked="true"]')).toHaveCount(1);
    }
    await page.screenshot({ path: test.info().outputPath(`sidebar-header-${width}-${theme}.png`) });
    const rows = sidebar.getByTestId('recent-conversation-row'); await expect(rows).toHaveCount(80);
    const viewport = sidebar.locator('.lg-sidebar-content'); await viewport.evaluate(node => { node.scrollTop = node.scrollHeight; });
    const listBox = (await viewport.boundingBox())!; const last = (await rows.last().boundingBox())!;
    expect(last.y + last.height).toBeLessThanOrEqual(listBox.y + listBox.height + 1);
    const bottomPadding = await sidebar.evaluate(node => Number.parseFloat(getComputedStyle(node).paddingBottom));
    expect(Math.abs(listBox.y + listBox.height + bottomPadding - sidebarBox.y - sidebarBox.height)).toBeLessThanOrEqual(1);
    expect(await viewport.evaluate(node => Number.parseFloat(getComputedStyle(node, '::-webkit-scrollbar-track').marginBottom))).toBe(0);
    await create.click(); const dialog = page.getByRole('dialog', { name: 'Create New Project', exact: true }); await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: 'Close', exact: true }).click(); await expect(dialog).toHaveCount(0);
    await settings.click(); await expect(page.getByRole('dialog', { name: 'Settings', exact: true })).toBeVisible();
    await expect(page.getByRole('dialog', { name: 'Settings', exact: true }).getByRole('button', { name: 'Chat', exact: true })).toBeVisible();
    expect(starRequests).toBe(0);
    console.log(JSON.stringify({ event: 'sidebar-header-layout', width, theme, inputBox, buttonBox, actionOrder, listBox, last, starRequests }));
  });
  }
});

test('an empty project list keeps creation beside the search input', async ({ page, request, context }) => {
  const credentials = { username: 'codex-e2e', password: 'local-browser-fixture-password' };
  let account = await (await request.post(`${prefix}/api/auth/login`, { data: credentials })).json();
  if (!account.success) account = await (await request.post(`${prefix}/api/auth/register`, { data: credentials })).json();
  await request.post(`${prefix}/api/user/complete-onboarding`, { headers: { Authorization: `Bearer ${account.token}` } });
  await context.addInitScript(token => localStorage.setItem('auth-token', token), account.token);
  await page.route('https://fonts.googleapis.com/**', route => route.fulfill({ contentType: 'text/css', body: '' }));
  await page.route('https://api.github.com/**', route => route.fulfill({ json: { tag_name: 'v1.37.12' } }));
  await page.route('**/api/projects', route => route.fulfill({ json: [] }));
  await page.setViewportSize({ width: 1440, height: 1000 }); await page.goto(`${prefix}/`);
  const sidebar = page.locator('.sidebar-material'); const create = sidebar.getByRole('button', { name: 'Create new project', exact: true });
  await expect(create).toBeVisible(); await expect(sidebar.locator('.lg-input input')).toBeVisible();
  await page.getByRole('button', { name: 'Hide sidebar', exact: true }).click();
  await expect(sidebar).toBeHidden();
  await page.getByRole('button', { name: 'Show sidebar', exact: true }).click();
  await expect(sidebar).toBeVisible();
  await create.click(); await expect(page.getByRole('dialog', { name: 'Create New Project', exact: true })).toBeVisible();
});

for (const width of [320, 820]) test.describe(`${width}px Chinese sidebar`, () => {
  test.use({ hasTouch: width < 768 });

  test(`Chinese sidebar views stay centered at ${width}px`, async ({ page, request, context }) => {
  const credentials = { username: 'codex-e2e', password: 'local-browser-fixture-password' };
  let account = await (await request.post(`${prefix}/api/auth/login`, { data: credentials })).json();
  if (!account.success) account = await (await request.post(`${prefix}/api/auth/register`, { data: credentials })).json();
  await context.addInitScript(token => {
    localStorage.setItem('auth-token', token);
    localStorage.setItem('user-preferences', JSON.stringify({ userLanguage: 'zh-CN' }));
  }, account.token);
  await page.route('**/api/user/preferences', async route => {
    const response = await route.fetch();
    const data = await response.json();
    await route.fulfill({ json: { ...data, preferences: { ...data.preferences, userLanguage: 'zh-CN' } } });
  });
  await page.route('https://fonts.googleapis.com/**', route => route.fulfill({ contentType: 'text/css', body: '' }));
  await page.setViewportSize({ width, height: 900 });
  await page.goto(`${prefix}/session/e2e-main`);
  if (width < 768) await page.getByRole('button', { name: '打开菜单', exact: true }).click();
  const segments = page.locator('.sidebar-mode-switch [role="radio"]');
  await expect(segments).toHaveText(['项目', '对话', /运行中/, '归档']);
  const metrics = await segments.evaluateAll(elements => elements.map(element => {
    const box = element.getBoundingClientRect();
    const label = element.querySelector('.lg-tab-text')!.getBoundingClientRect();
    return { width: box.width, labelWidth: label.width, offset: (box.left + box.right - label.left - label.right) / 2 };
  }));
  for (const metric of metrics) {
    expect(Math.abs(metric.offset)).toBeLessThanOrEqual(1);
    expect(metric.labelWidth).toBeLessThanOrEqual(metric.width);
  }
  await page.screenshot({ path: test.info().outputPath(`sidebar-header-${width}-zh.png`) });
  });
});
