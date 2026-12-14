import fs from 'node:fs';
import path from 'node:path';

import { expect, test } from '@playwright/test';

for (const width of [1440, 820, 390]) {
  test(`existing project registration warns and presents the same workspace at ${width}px`, async ({ page, context, request }) => {
    const credentials = { username: 'codex-e2e', password: 'local-browser-fixture-password' };
    let account = await (await request.post('http://127.0.0.1:3088/api/auth/login', { data: credentials })).json();
    if (!account.success) account = await (await request.post('http://127.0.0.1:3088/api/auth/register', { data: credentials })).json();
    expect(account.success).toBe(true);
    const headers = { Authorization: `Bearer ${account.token}` };
    await request.post('http://127.0.0.1:3088/api/user/complete-onboarding', { headers });
    await context.addInitScript(token => localStorage.setItem('auth-token', token), account.token);
    await page.setViewportSize({ width, height: 1000 });
    await page.route('https://fonts.googleapis.com/**', route => route.fulfill({ contentType: 'text/css', body: '' }));
    await page.route('**/api/projects', async route => {
      const response = await route.fetch();
      const projects = await response.json();
      await route.fulfill({ json: [...projects, ...Array.from({ length: 35 }, (_, index) => ({
        projectId: `registration-view-${index}`, displayName: `A existing ${index}`, fullPath: `/workspace/existing-${index}`, sessions: [], sessionMeta: { total: 0, hasMore: false },
      }))] });
    });
    const { root } = JSON.parse(fs.readFileSync(path.resolve('tmp/codex-e2e/current.json'), 'utf8'));
    const selectedPath = path.join(root, 'project');
    const before = await (await request.get('http://127.0.0.1:3088/api/projects', { headers })).json();
    const existing = before.find((project: { fullPath: string }) => project.fullPath === selectedPath);
    expect(existing).toBeTruthy();
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto('/session/e2e-main', { waitUntil: 'domcontentloaded' });
    if (width < 768) await page.getByRole('button', { name: 'Open menu', exact: true }).click();
    const viewport = page.locator('.scroll-overlay-scrollbar');
    await viewport.locator('.sticky').last().waitFor();
    for (let attempt = 1; attempt <= 2; attempt++) {
      await viewport.evaluate(element => { element.scrollTop = element.scrollHeight; });
      expect(await viewport.evaluate(element => element.scrollTop)).toBeGreaterThan(0);
      await page.getByRole('button', { name: 'Create new project', exact: true }).click();
      const dialog = page.getByRole('dialog', { name: 'Create New Project', exact: true });
      await dialog.getByRole('textbox', { name: 'Workspace Path', exact: true }).fill(selectedPath);
      const registration = page.waitForResponse(response => response.url().endsWith('/api/projects/create-project') && response.request().method() === 'POST');
      await dialog.getByRole('button', { name: 'Create Project', exact: true }).click();
      const response = await registration;
      const result = await response.json();
      expect(response.status()).toBe(200);
      expect(result.outcome).toBe('existing_active');
      expect(result.project.projectId).toBe(existing.projectId);
      expect(result.project.displayName).toBe(existing.displayName);
      expect(result.project.isStarred).toBe(existing.isStarred);
      await expect(dialog).toHaveCount(0);
      await expect(page.getByRole('status').filter({ hasText: 'already a project' })).toBeVisible();
      await expect(page.getByRole('alert').filter({ hasText: 'Project path already exists' })).toHaveCount(0);
      await expect.poll(() => viewport.locator('.sticky').first().textContent()).toContain(existing.displayName);
      await expect.poll(() => viewport.evaluate(element => element.scrollTop)).toBe(0);
      await expect(page.getByRole('button', { name: 'New Session', exact: true }).last()).toBeVisible();
      await expect.poll(() => page.title()).toContain(existing.displayName);
      console.log(JSON.stringify({ event: 'existing-project-presented', width, attempt, status: response.status(), outcome: result.outcome, projectId: result.project.projectId, scrollTop: await viewport.evaluate(element => element.scrollTop) }));
    }
    const after = await (await request.get('http://127.0.0.1:3088/api/projects', { headers })).json();
    expect(after.filter((project: { fullPath: string }) => project.fullPath === selectedPath)).toHaveLength(1);
    // Opening a live session can refresh its activity metadata; registration must preserve the session identities.
    const sessionIds = (sessions: { id: string }[]) => sessions.map(session => session.id).sort();
    expect(sessionIds(after.find((project: { projectId: string }) => project.projectId === existing.projectId).sessions)).toEqual(sessionIds(existing.sessions));
    expect(errors).toEqual([]);
    await page.unrouteAll({ behavior: 'wait' });
  });
}
