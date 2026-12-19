import { expect, test } from '@playwright/test';
import type { Locator } from '@playwright/test';

const prefix = process.env.CLOUDCLI_TEST_PREFIX ?? '';

async function readMaterial(row: Locator) {
  return row.evaluate(element => {
    const style = getComputedStyle(element);
    return { background: style.backgroundColor, foreground: style.color, gradient: style.backgroundImage, shadow: style.boxShadow,
      border: style.borderBottomStyle, borderColor: style.borderBottomColor,
      filter: style.filter, blur: style.backdropFilter, transform: style.transform,
      width: element.getBoundingClientRect().width, height: element.getBoundingClientRect().height };
  });
}

for (const viewport of [{ width: 390, height: 900 }, { width: 820, height: 1180 }, { width: 1440, height: 900 }, { width: 1440, height: 900, sidebarWidth: 220 }]) {
  for (const theme of ['light', 'dark'] as const) test(`quiet project headings and flat session lists keep controls native at ${viewport.width}px/sidebar ${'sidebarWidth' in viewport ? viewport.sidebarWidth : 'default'} in ${theme}`, async ({ page, request, context }) => {
    test.setTimeout(120_000);
    const credentials = { username: 'codex-e2e', password: 'local-browser-fixture-password' };
    let account = await (await request.post(`${prefix}/api/auth/login`, { data: credentials })).json();
    if (!account.success) account = await (await request.post(`${prefix}/api/auth/register`, { data: credentials })).json();
    expect(account.success).toBe(true);
    await request.post(`${prefix}/api/user/complete-onboarding`, { headers: { Authorization: `Bearer ${account.token}` } });
    await context.addInitScript(({ token, width }) => {
      localStorage.setItem('auth-token', token);
      if (width) localStorage.setItem('sidebar-width', String(width));
    }, { token: account.token, width: 'sidebarWidth' in viewport ? viewport.sidebarWidth : undefined });
    await page.setViewportSize(viewport);
    await page.emulateMedia({ colorScheme: theme });
    await page.route('https://fonts.googleapis.com/**', route => route.fulfill({ contentType: 'text/css', body: '' }));
    await page.route('**/api/projects', async route => {
      const projects = await (await route.fetch()).json();
      const reference = projects.find((project: { sessions?: Array<{ id: string }> }) =>
        project.sessions?.some(session => session.id === 'e2e-main'));
      expect(reference).toBeDefined();
      // Place the reference before the filler projects so its header can reach the sticky edge.
      await route.fulfill({ json: [
        { ...reference, displayName: 'Glass reference project' },
        ...Array.from({ length: 60 }, (_, index) => ({ ...reference, projectId: `glass-extra-${index}`,
          displayName: `Z Glass extra project ${index}`, fullPath: `/glass-fixture/project-${index}`, sessions: [],
          sessionMeta: { total: 0, hasMore: false } })),
      ] });
    });
    await page.route('**/api/providers/sessions/recent*', route => route.fulfill({ json: { success: true, data: {
      conversations: Array.from({ length: 100 }, (_, index) => ({ sessionId: index === 0 ? 'e2e-main' : `glass-conversation-${index}`,
        provider: 'codex', projectId: null, projectDisplayName: 'Glass conversations', sessionTitle: `Glass conversation ${index}`,
        lastActivity: new Date(Date.UTC(2026, 11, 15, 0, 0, index)).toISOString() })),
      total: 100, hasMore: false,
    } } }));
    await page.goto(`${prefix}/session/e2e-main`);
    await expect(page.locator('[data-slot="composer-text-input"]')).toBeVisible();
    if (viewport.width < 768) await page.getByRole('button', { name: 'Open menu', exact: true }).click();
    const sidebar = page.locator('.sidebar-material');
    await expect(sidebar).toBeVisible();
    await sidebar.getByRole('button', { name: 'Projects', exact: true }).click();
    const project = sidebar.locator('.sidebar-project-surface').filter({ hasText: 'Glass reference project' }).first();
    await expect(project).toBeVisible();
    const projectMaterial = await readMaterial(project);
    expect(projectMaterial.shadow).toBe('none');
    expect(projectMaterial.gradient).toBe('none');
    expect(projectMaterial.blur).toBe('none');
    expect(projectMaterial.border).toBe('solid');
    expect(projectMaterial.background).toBe('rgba(0, 0, 0, 0)');
    expect(await project.locator('.sidebar-project-title').evaluate(element => getComputedStyle(element).fontWeight)).toBe('600');
    expect(projectMaterial.foreground).toBe(theme === 'dark' ? 'rgb(238, 241, 245)' : 'rgb(32, 37, 44)');
    const newSession = project.getByRole('button', { name: 'New Session', exact: true });
    await expect(newSession).toBeVisible();
    const expand = project.getByRole('button', { name: 'Expand conversations', exact: true });
    if (await expand.count() > 0) await expand.click();
    const session = sidebar.locator('[data-session-id="e2e-main"] .sidebar-session-surface');
    await expect(session).toBeVisible();
    const scroller = sidebar.locator('.overflow-auto').first();
    await scroller.evaluate(element => { element.scrollTop = 30; });
    const stickyTitle = (await project.boundingBox())!;
    const coveredAction = (await newSession.boundingBox())!;
    expect(coveredAction.y).toBeGreaterThanOrEqual(stickyTitle.y);
    expect(coveredAction.y + coveredAction.height).toBeLessThanOrEqual(stickyTitle.y + stickyTitle.height + 1);
    expect((await readMaterial(project)).blur).toBe('none');
    await scroller.evaluate(element => { element.scrollTop = 0; });
    const sessionMaterial = await readMaterial(session);
    expect(sessionMaterial.shadow).toBe('none');
    expect(sessionMaterial.blur).toBe('none');
    expect(projectMaterial.background).not.toBe(sessionMaterial.background);
    await sidebar.screenshot({ path: test.info().outputPath('project-hierarchy.png') });
    await sidebar.getByRole('button', { name: 'Conversations', exact: true }).click();
    const rows = sidebar.getByTestId('recent-conversation-row');
    await expect(rows).toHaveCount(100);
    const materials = await rows.evaluateAll(elements => elements.map(element => {
      const style = getComputedStyle(element);
      return { shadow: style.boxShadow, blur: style.backdropFilter, filter: style.filter };
    }));
    expect(materials.every(material => material.shadow === 'none')).toBe(true);
    expect(materials.every(material => material.blur === 'none' && material.filter === 'none')).toBe(true);
    await expect(sidebar.locator('feDisplacementMap')).toHaveCount(0);
    await scroller.evaluate(element => { element.scrollTop = element.scrollHeight; });
    await expect(rows.last()).toBeInViewport();
    await expect(sidebar.locator('.liquid-sidebar-footer')).toHaveCount(0);
    const viewportBounds = (await scroller.boundingBox())!;
    const lastRow = (await rows.last().boundingBox())!;
    expect(lastRow.y + lastRow.height).toBeLessThanOrEqual(viewportBounds.y + viewportBounds.height + 1);
    await scroller.evaluate(element => { element.scrollTop = 0; });
    await expect(rows.first()).toBeInViewport();
    const conversationMaterial = await readMaterial(rows.first());
    const switchGroup = sidebar.locator('.sidebar-mode-switch:visible');
    await expect(switchGroup.getByRole('button')).toHaveCount(2);
    const primaryMaterials = await Promise.all((await switchGroup.getByRole('button').all()).map(readMaterial));
    expect(primaryMaterials.every(material => material.gradient === 'none' && material.blur === 'none')).toBe(true);
    const filters = sidebar.locator('.sidebar-mode-filters:visible');
    const filterButtons = filters.getByRole('button');
    await expect(filterButtons).toHaveCount(2);
    const filterMaterials = await Promise.all((await filterButtons.all()).map(readMaterial));
    expect(filterMaterials.every(material => material.width === 32 && material.height === 32 && material.blur.includes('blur(12px)'))).toBe(true);
    const filterBoxes = await Promise.all((await filterButtons.all()).map(button => button.boundingBox()));
    expect(filterBoxes[1]!.x - filterBoxes[0]!.x - filterBoxes[0]!.width).toBe(6);
    const switchBox = (await switchGroup.boundingBox())!;
    expect(filterBoxes[0]!.x - switchBox.x - switchBox.width).toBe(8);
    const sidebarBox = (await sidebar.boundingBox())!;
    expect(filterBoxes[1]!.x + filterBoxes[1]!.width).toBeLessThanOrEqual(sidebarBox.x + sidebarBox.width);
    await expect(sidebar.getByRole('button', { name: 'Settings', exact: true })).toBeVisible();
    console.log(JSON.stringify({ event: 'sidebar-control-layout', viewport, theme, primaryMaterials, filterMaterials, filterBoxes, switchBox, stickyTitle, coveredAction }));
    await rows.first().click();
    await expect(page).toHaveURL(/\/session\/e2e-main$/);
    console.log(JSON.stringify({ event: 'static-sidebar-material', viewport, theme, projectMaterial, sessionMaterial,
      conversationMaterial, rows: materials.length, rowFilters: 0, rowRefractionLayers: 0, lastRow, viewportBounds }));
  });
}
