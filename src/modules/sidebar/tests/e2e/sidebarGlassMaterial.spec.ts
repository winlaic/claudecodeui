import { expect, test } from '@playwright/test';
import type { Locator } from '@playwright/test';

async function readMaterial(row: Locator) {
  return row.evaluate(element => {
    const style = getComputedStyle(element);
    return { background: style.backgroundColor, gradient: style.backgroundImage, shadow: style.boxShadow,
      filter: style.filter, blur: style.backdropFilter, transform: style.transform,
      height: element.getBoundingClientRect().height };
  });
}

for (const viewport of [{ width: 390, height: 900 }, { width: 820, height: 1180 }, { width: 1440, height: 900 }]) {
  for (const theme of ['light', 'dark'] as const) test(`static sidebar glass keeps lists and controls native at ${viewport.width}px in ${theme}`, async ({ page, request, context }) => {
    test.setTimeout(120_000);
    const credentials = { username: 'codex-e2e', password: 'local-browser-fixture-password' };
    let account = await (await request.post('http://127.0.0.1:3088/api/auth/login', { data: credentials })).json();
    if (!account.success) account = await (await request.post('http://127.0.0.1:3088/api/auth/register', { data: credentials })).json();
    expect(account.success).toBe(true);
    await request.post('http://127.0.0.1:3088/api/user/complete-onboarding', { headers: { Authorization: `Bearer ${account.token}` } });
    await context.addInitScript(token => localStorage.setItem('auth-token', token), account.token);
    await page.setViewportSize(viewport);
    await page.emulateMedia({ colorScheme: theme });
    await page.route('https://fonts.googleapis.com/**', route => route.fulfill({ contentType: 'text/css', body: '' }));
    await page.route('**/api/projects', async route => {
      const projects = await (await route.fetch()).json();
      const reference = projects.find((project: { sessions?: Array<{ id: string }> }) =>
        project.sessions?.some(session => session.id === 'e2e-main'));
      expect(reference).toBeDefined();
      await route.fulfill({ json: [
        { ...reference, displayName: 'Glass reference project' },
        ...Array.from({ length: 60 }, (_, index) => ({ ...reference, projectId: `glass-extra-${index}`,
          displayName: `Glass extra project ${index}`, fullPath: `/glass-fixture/project-${index}`, sessions: [],
          sessionMeta: { total: 0, hasMore: false } })),
      ] });
    });
    await page.route('**/api/providers/sessions/recent*', route => route.fulfill({ json: { success: true, data: {
      conversations: Array.from({ length: 100 }, (_, index) => ({ sessionId: index === 0 ? 'e2e-main' : `glass-conversation-${index}`,
        provider: 'codex', projectId: null, projectDisplayName: 'Glass conversations', sessionTitle: `Glass conversation ${index}`,
        lastActivity: new Date(Date.UTC(2026, 11, 15, 0, 0, index)).toISOString() })),
      total: 100, hasMore: false,
    } } }));
    await page.goto('/session/e2e-main');
    await expect(page.locator('[data-slot="composer-text-input"]')).toBeVisible();
    if (viewport.width < 768) await page.getByRole('button', { name: 'Open menu', exact: true }).click();
    const sidebar = page.locator('.sidebar-material');
    await expect(sidebar).toBeVisible();
    await sidebar.getByRole('button', { name: 'Projects', exact: true }).click();
    const project = sidebar.locator('.sidebar-glass-item').filter({ hasText: 'Glass reference project' }).first();
    await expect(project).toBeVisible();
    const projectMaterial = await readMaterial(project);
    expect(projectMaterial.shadow).not.toBe('none');
    expect(projectMaterial.gradient).toContain('linear-gradient');
    expect(projectMaterial.blur).toBe('none');
    const newSession = sidebar.getByRole('button', { name: 'New Session', exact: true });
    if (!await newSession.isVisible()) await project.click();
    await expect(newSession).toBeVisible();
    const session = sidebar.locator('[data-session-id="e2e-main"] .sidebar-glass-item');
    await expect(session).toBeVisible();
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
    const scroller = sidebar.locator('.overflow-auto').first();
    await scroller.evaluate(element => { element.scrollTop = element.scrollHeight; });
    await expect(rows.last()).toBeInViewport();
    const footer = (await sidebar.locator('.liquid-sidebar-footer').boundingBox())!;
    const lastRow = (await rows.last().boundingBox())!;
    expect(lastRow.y + lastRow.height).toBeLessThanOrEqual(footer.y + 1);
    await scroller.evaluate(element => { element.scrollTop = 0; });
    await expect(rows.first()).toBeInViewport();
    const conversationMaterial = await readMaterial(rows.first());
    await rows.first().click();
    await expect(page).toHaveURL(/\/session\/e2e-main$/);
    console.log(JSON.stringify({ event: 'static-sidebar-material', viewport, theme, projectMaterial, sessionMaterial,
      conversationMaterial, rows: materials.length, rowFilters: 0, rowRefractionLayers: 0, lastRow, footer }));
  });
}
