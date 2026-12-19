import { expect, test } from '@playwright/test';
import type { WebSocketRoute } from '@playwright/test';

const prefix = process.env.CLOUDCLI_TEST_PREFIX ?? '';
const owners = [
  { projectId: 'sort-project-a', path: '/sort/claudecodeui', sessionId: 'sort-session-a', nativeId: 'sort-native-a', name: 'claudecodeui' },
  { projectId: 'sort-project-b', path: '/sort/wavlm', sessionId: 'sort-session-b', nativeId: 'sort-native-b', name: 'wavlm' },
];

for (const viewport of [{ width: 390, height: 844 }, { width: 820, height: 1180 }, { width: 1440, height: 900 }]) {
  for (const sort of ['name', 'date']) {
    test(`project activity order remains stable at ${viewport.width}px with ${sort} sorting`, async ({ page, request, context }) => {
      test.setTimeout(90_000);
      const credentials = { username: 'codex-e2e', password: 'local-browser-fixture-password' };
      let account = await (await request.post(`${prefix}/api/auth/login`, { data: credentials })).json();
      if (!account.success) account = await (await request.post(`${prefix}/api/auth/register`, { data: credentials })).json();
      expect(account.success).toBe(true);
      await request.post(`${prefix}/api/user/complete-onboarding`, { headers: { Authorization: `Bearer ${account.token}` } });
      await context.addInitScript(({ token, projectIds }) => {
        localStorage.setItem('auth-token', token);
        localStorage.setItem('cloudcli-expanded-projects', JSON.stringify(projectIds));
      }, { token: account.token, projectIds: owners.map(owner => owner.projectId) });
      await page.setViewportSize(viewport);
      await page.route('https://fonts.googleapis.com/**', route => route.fulfill({ contentType: 'text/css', body: '' }));
      await page.route('**/api/user/preferences', route => route.fulfill({ json: { preferences: {
        projectSortOrder: sort, uiPreferences: { keepProjectsExpanded: true },
      } } }));
      await page.route('**/api/projects', route => route.fulfill({ json: [
        ...owners.map(owner => ({ projectId: owner.projectId, path: owner.path, fullPath: owner.path, displayName: owner.name,
          sessions: [{ id: owner.sessionId, provider: 'codex', summary: `${owner.name} conversation`, lastActivity: '2026-12-16T05:00:00Z' }],
          sessionMeta: { total: 1, hasMore: false } })),
        ...Array.from({ length: 12 }, (_, index) => ({ projectId: `filler-${index}`, path: `/filler-${index}`, fullPath: `/filler-${index}`,
          displayName: `Z Filler ${index}`, sessions: [], sessionMeta: { total: 0, hasMore: false } })),
      ] }));
      let socket: WebSocketRoute | undefined;
      await page.routeWebSocket('**/ws*', route => { socket = route; route.connectToServer(); });
      await page.goto(`${prefix}/`);
      if (viewport.width < 768) await page.getByRole('button', { name: 'Open menu', exact: true }).click();
      const sidebar = page.locator('.sidebar-material');
      await expect(sidebar).toBeVisible();
      await sidebar.getByRole('button', { name: 'Projects', exact: true }).click();
      for (const owner of owners) {
        const row = sidebar.locator(`[data-session-id="${owner.sessionId}"]`);
        if (!await row.isVisible()) await sidebar.locator('.sidebar-project-surface').filter({ hasText: owner.name }).getByRole('button', { name: 'Expand conversations', exact: true }).click();
        await expect(row).toBeVisible();
      }
      await expect.poll(() => Boolean(socket)).toBe(true);

      const readGroups = () => sidebar.locator('[data-testid="project-session-tree"]').evaluateAll(trees => trees.map(tree => {
        const header = tree.closest('.sidebar-project-sessions')?.parentElement?.querySelector('.sidebar-project-surface');
        return { title: header?.textContent, y: header?.getBoundingClientRect().y,
          sessionIds: [...tree.querySelectorAll('[data-session-id]')].map(row => row.getAttribute('data-session-id')) };
      }));
      const initialGroups = await readGroups();
      const snapshots = [];
      for (let update = 0; update < 12; update += 1) {
        const owner = owners[update % 2];
        socket!.send(JSON.stringify({ kind: 'session_upserted', sessionId: owner.sessionId, providerSessionId: owner.nativeId, provider: 'codex',
          session: { id: owner.sessionId, summary: `${owner.name} update ${update}`, lastActivity: new Date(Date.UTC(2026, 11, 16, 6, 0, update)).toISOString() },
          project: { projectId: owner.projectId, path: owner.path, fullPath: owner.path, displayName: owner.name, isStarred: false },
          timestamp: new Date().toISOString() }));
        await expect(sidebar.locator(`[data-session-id="${owner.sessionId}"]`)).toContainText(`${owner.name} update ${update}`);
        const groups = await readGroups();
        expect(groups.map(group => group.sessionIds)).toEqual(initialGroups.map(group => group.sessionIds));
        for (const [index, group] of groups.entries()) {
          expect(group.title).toBe(initialGroups[index].title);
          expect(Math.abs(group.y! - initialGroups[index].y!)).toBeLessThanOrEqual(1);
        }
        snapshots.push({ update, groups });
      }

      // The other project last updated at 06:00:10: exactly three minutes is enough to promote.
      const newer = owners[1];
      socket!.send(JSON.stringify({ kind: 'session_upserted', sessionId: newer.sessionId, provider: 'codex',
        session: { id: newer.sessionId, summary: 'Three-minute lead', lastActivity: '2026-12-16T06:03:10Z' },
        project: { projectId: newer.projectId, path: newer.path, fullPath: newer.path, displayName: newer.name, isStarred: false } }));
      await expect(sidebar.locator(`[data-session-id="${newer.sessionId}"]`)).toContainText('Three-minute lead');
      const promoted = await readGroups();
      expect(promoted.map(group => group.sessionIds)).toEqual((sort === 'date' ? [...owners].reverse() : owners).map(owner => [owner.sessionId]));
      const other = owners[0];
      socket!.send(JSON.stringify({ kind: 'session_upserted', sessionId: other.sessionId, provider: 'codex',
        session: { id: other.sessionId, summary: 'One-second lead', lastActivity: '2026-12-16T06:03:11Z' },
        project: { projectId: other.projectId, path: other.path, fullPath: other.path, displayName: other.name, isStarred: false } }));
      await expect(sidebar.locator(`[data-session-id="${other.sessionId}"]`)).toContainText('One-second lead');
      expect((await readGroups()).map(group => group.sessionIds)).toEqual(promoted.map(group => group.sessionIds));
      console.log(JSON.stringify({ event: 'project-activity-order', viewport, sort, snapshots, promoted }));
    });
  }
}
