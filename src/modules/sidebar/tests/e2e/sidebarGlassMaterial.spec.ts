import { expect, test } from '@playwright/test';
import type { Locator } from '@playwright/test';

const prefix = process.env.CLOUDCLI_TEST_PREFIX ?? '';

async function readMaterial(row: Locator) {
  return row.evaluate(element => {
    const style = getComputedStyle(element);
    return { background: style.backgroundColor, foreground: style.color, gradient: style.backgroundImage, shadow: style.boxShadow,
      filter: style.filter, blur: style.backdropFilter, transform: style.transform,
      width: element.getBoundingClientRect().width, height: element.getBoundingClientRect().height };
  });
}

for (const viewport of [{ width: 390, height: 900 }, { width: 820, height: 1180 }, { width: 1440, height: 900 }, { width: 1440, height: 900, sidebarWidth: 220 }]) {
  for (const theme of ['light', 'dark'] as const) test(`solid project headers and glass session lists keep controls native at ${viewport.width}px/sidebar ${'sidebarWidth' in viewport ? viewport.sidebarWidth : 'default'} in ${theme}`, async ({ page, request, context }) => {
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
    const project = sidebar.locator('.sidebar-glass-item').filter({ hasText: 'Glass reference project' }).first();
    await expect(project).toBeVisible();
    const projectMaterial = await readMaterial(project);
    expect(projectMaterial.shadow).not.toBe('none');
    expect(projectMaterial.gradient).toBe('none');
    expect(projectMaterial.blur).toBe('none');
    expect(projectMaterial.foreground).toBe('rgb(255, 255, 255)');
    const newSession = sidebar.getByRole('button', { name: 'New Session', exact: true });
    if (!await newSession.isVisible()) await project.click();
    await expect(newSession).toBeVisible();
    const session = sidebar.locator('[data-session-id="e2e-main"] .sidebar-glass-item');
    await expect(session).toBeVisible();
    const scroller = sidebar.locator('.overflow-auto').first();
    const actionTop = (await newSession.boundingBox())!.y;
    await scroller.evaluate((element, top) => {
      element.scrollTop += top - element.getBoundingClientRect().top - 10;
    }, actionTop);
    const stickyTitle = (await project.boundingBox())!;
    const coveredAction = (await newSession.boundingBox())!;
    expect(coveredAction.y).toBeLessThan(stickyTitle.y + stickyTitle.height);
    expect(coveredAction.y + coveredAction.height).toBeGreaterThan(stickyTitle.y);
    expect((await readMaterial(project)).blur).toBe('none');
    await scroller.evaluate(element => { element.scrollTop = 0; });
    const sessionMaterial = await readMaterial(session);
    expect(sessionMaterial.shadow).not.toBe('none');
    expect(sessionMaterial.blur).toBe('none');
    await sidebar.getByRole('button', { name: 'Conversations', exact: true }).click();
    const rows = sidebar.getByTestId('recent-conversation-row');
    await expect(rows).toHaveCount(100);
    const materials = await rows.evaluateAll(elements => elements.map(element => {
      const style = getComputedStyle(element);
      return { shadow: style.boxShadow, blur: style.backdropFilter, filter: style.filter };
    }));
    expect(materials.every(material => material.shadow !== 'none')).toBe(true);
    expect(materials.every(material => material.blur === 'none' && material.filter === 'none')).toBe(true);
    await expect(sidebar.locator('feDisplacementMap')).toHaveCount(0);
    await scroller.evaluate(element => { element.scrollTop = element.scrollHeight; });
    await expect(rows.last()).toBeInViewport();
    const footer = (await sidebar.locator('.liquid-sidebar-footer').boundingBox())!;
    const lastRow = (await rows.last().boundingBox())!;
    expect(lastRow.y + lastRow.height).toBeLessThanOrEqual(footer.y + 1);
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
    const footerControls = sidebar.locator('.liquid-sidebar-footer :is(button, a):visible');
    const footerMaterials = await Promise.all((await footerControls.all()).map(readMaterial));
    expect(footerMaterials.length).toBeGreaterThanOrEqual(3);
    expect(footerMaterials.every(material => material.gradient === 'none' && material.shadow === 'none' && material.blur === 'none')).toBe(true);
    console.log(JSON.stringify({ event: 'sidebar-control-layout', viewport, theme, primaryMaterials, filterMaterials, filterBoxes, switchBox, footerMaterials, stickyTitle, coveredAction }));
    await rows.first().click();
    await expect(page).toHaveURL(/\/session\/e2e-main$/);
    console.log(JSON.stringify({ event: 'static-sidebar-material', viewport, theme, projectMaterial, sessionMaterial,
      conversationMaterial, rows: materials.length, rowFilters: 0, rowRefractionLayers: 0, lastRow, footer }));
  });
}
