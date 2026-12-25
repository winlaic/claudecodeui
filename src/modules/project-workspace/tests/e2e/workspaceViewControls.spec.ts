import { expect, test } from '@playwright/test';

for (const width of [820, 1280, 1600]) for (const theme of ['light', 'dark'] as const) {
  test(`workspace segmented navigation and saved visibility at ${width}px in ${theme}`, async ({ page, context, request }) => {
    const credentials = { username: 'codex-e2e', password: 'local-browser-fixture-password' };
    let account = await (await request.post('/api/auth/login', { data: credentials })).json();
    if (!account.success) account = await (await request.post('/api/auth/register', { data: credentials })).json();
    const headers = { Authorization: `Bearer ${account.token}` };
    await request.post('/api/user/complete-onboarding', { headers });
    const preferencesUrl = '/api/user/preferences';
    const original = (await (await request.get(preferencesUrl, { headers })).json()).preferences;
    await request.patch(preferencesUrl, { headers, data: { uiPreferences: { ...original?.uiPreferences, hiddenWorkspaceViews: null } } });
    await context.addInitScript(token => {
      localStorage.setItem('auth-token', token);
      localStorage.removeItem('user-preferences');
      localStorage.setItem('activeTab', 'chat');
    }, account.token);
    await page.route('https://fonts.googleapis.com/**', route => route.fulfill({ contentType: 'text/css', body: '' }));
    await page.route('**/api/plugins', route => route.fulfill({ json: { plugins: [{ name: 'terminal-test', displayName: 'Terminal', enabled: true, icon: 'icon.svg' }] } }));
    await page.route('**/api/plugins/terminal-test/assets/icon.svg', route => route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path d="m5 5 7 7-7 7" fill="none" stroke="currentColor"/></svg>' }));
    const messages = [{ id: 'view-test', sessionId: 'e2e-main', provider: 'codex', role: 'assistant', kind: 'text', content: 'Workspace view test', timestamp: '2026-12-20T00:00:00Z' }];
    await page.route('**/api/providers/sessions/e2e-main/messages*', route => route.fulfill({ json: { success: true, data: { messages, total: 1, hasMore: false } } }));
    await page.setViewportSize({ width, height: 950 });
    await page.emulateMedia({ colorScheme: theme });
    try {
      await page.goto('/session/e2e-main');
      const header = page.locator('header.workspace-header');
      const control = header.getByRole('radiogroup', { name: 'Workspace views' });
      await header.getByRole('button', { name: 'Workspace views: Chat' }).click();
      await expect(control).toHaveClass(/lg-segmented/);
      await expect(control.getByRole('radio', { name: 'Terminal' })).toBeVisible();
      await expect(control.getByRole('radio', { name: 'Shell', exact: true })).toHaveCount(0);
      await page.setViewportSize({ width: 820, height: 950 });
      await expect(control.getByRole('radio', { name: 'Chat', exact: true })).toBeVisible();
      await page.setViewportSize({ width: 1600, height: 950 });
      await expect(control).not.toHaveAttribute('data-compact');
      await page.setViewportSize({ width, height: 950 });
      await expect.poll(() => control.evaluate(node => node.getAnimations().filter(animation => animation.playState === 'running').length)).toBe(0);
      const compact = await control.getAttribute('data-compact') !== null;
      const metrics = await control.getByRole('radio').evaluateAll(elements => elements.map(element => {
        const box = element.getBoundingClientRect();
        const label = element.querySelector('.workspace-view-label')!.getBoundingClientRect();
        return { width: box.width, height: box.height, labelWidth: label.width, offset: (box.left + box.right - label.left - label.right) / 2, verticalOffset: (box.top + box.bottom - label.top - label.bottom) / 2, icons: element.querySelectorAll('svg').length };
      }));
      for (const metric of metrics) {
        expect(metric.height).toBe(40);
        expect(metric.width).toBeGreaterThanOrEqual(metric.labelWidth + (compact ? 24 : 28));
        expect(Math.abs(metric.offset)).toBeLessThanOrEqual(1);
        expect(Math.abs(metric.verticalOffset)).toBeLessThanOrEqual(1);
        expect(metric.icons).toBe(1);
      }
      const controlBox = (await control.boundingBox())!;
      expect(controlBox.x).toBeGreaterThanOrEqual(0);
      expect(controlBox.x + controlBox.width).toBeLessThanOrEqual(width);
      await expect(header.getByRole('button', { name: /Scroll tabs/ })).toHaveCount(0);
      const positions = await control.getByRole('radio').evaluateAll(elements => elements.map(element => element.getBoundingClientRect().x));
      await control.hover();
      await page.mouse.wheel(240, 0);
      await page.mouse.wheel(0, 240);
      await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
      expect(await control.getByRole('radio').evaluateAll(elements => elements.map(element => element.getBoundingClientRect().x))).toEqual(positions);
      await expect(control.getByRole('radio', { name: 'Chat', exact: true })).toHaveAttribute('aria-checked', 'true');
      const exportButton = page.getByRole('button', { name: 'Export conversation', exact: true });
      await expect(exportButton).toHaveClass(/lg-glass/);
      await expect(exportButton).toHaveCSS('border-radius', '50%');
      expect((await exportButton.boundingBox())!.width).toBe(32);
      await page.keyboard.press('Escape');
      await exportButton.click();
      await expect(page.getByText('Export as', { exact: true })).toBeVisible();
      await page.keyboard.press('Escape');
      await header.getByRole('button', { name: 'Workspace views: Chat' }).click();
      await expect.poll(() => control.evaluate(node => node.getAnimations().filter(animation => animation.playState === 'running').length)).toBe(0);
      const selected = control.getByRole('radio', { name: 'Chat', exact: true });
      await selected.hover();
      await page.mouse.down();
      await page.waitForTimeout(800);
      const lens = control.locator('.lg-tab-lens');
      await expect(control).toHaveAttribute('data-lifted', '');
      expect(await lens.evaluate(element => {
        const lens = element.getBoundingClientRect();
        for (let parent = element.parentElement; parent; parent = parent.parentElement) {
          const css = getComputedStyle(parent);
          const box = parent.getBoundingClientRect();
          if (css.overflowX !== 'visible' && (lens.left < box.left - 1 || lens.right > box.right + 1)) return false;
          if (css.overflowY !== 'visible' && (lens.top < box.top - 1 || lens.bottom > box.bottom + 1)) return false;
        }
        return true;
      })).toBe(true);
      await page.screenshot({ path: `tmp/workspace-pressed-${width}-${theme}.png` });
      await page.mouse.up();
      await expect(control).toHaveCount(0);
      await expect.poll(() => header.locator('.workspace-view-switch').evaluate(node => node.getAnimations().filter(animation => animation.playState === 'running').length)).toBe(0);
      await page.screenshot({ path: `tmp/workspace-views-${width}-${theme}.png` });

      await page.keyboard.press('Escape');
      await page.getByRole('button', { name: 'Settings', exact: true }).click();
      const dialog = page.getByRole('dialog', { name: 'Settings', exact: true });
      await dialog.getByRole('button', { name: 'Appearance', exact: true }).click();
      await expect(dialog.getByRole('switch', { name: 'Chat', exact: true })).toBeDisabled();
      const shell = dialog.getByRole('switch', { name: 'Terminal (built-in)', exact: true });
      const plugin = dialog.getByRole('switch', { name: 'Terminal', exact: true });
      await expect(shell).toHaveAttribute('aria-checked', 'false');
      await expect(plugin).toHaveAttribute('aria-checked', 'true');
      await shell.click();
      await plugin.click();
      await page.screenshot({ path: `tmp/workspace-view-settings-${width}-${theme}.png` });
      await expect.poll(async () => (await (await request.get(preferencesUrl, { headers })).json()).preferences.uiPreferences.hiddenWorkspaceViews).toEqual(['plugin:terminal-test']);
      await page.keyboard.press('Escape');
      await header.getByRole('button', { name: 'Workspace views: Chat' }).click();
      await expect(control.getByRole('radio', { name: 'Shell', exact: true })).toBeVisible();
      await expect(control.getByRole('radio', { name: 'Terminal' })).toHaveCount(0);
      await page.reload();
      await header.getByRole('button', { name: 'Workspace views: Chat' }).click();
      await expect(header.getByRole('radio', { name: 'Shell', exact: true })).toBeVisible();
      await expect(header.getByRole('radio', { name: 'Terminal' })).toHaveCount(0);
      await page.keyboard.press('Escape');
      await page.setViewportSize({ width: 390, height: 844 });
      await expect(header.getByRole('button', { name: 'Open menu', exact: true })).toBeVisible();
      await expect(header.locator('.workspace-view-trigger')).toBeVisible();
      await header.getByRole('button', { name: 'Workspace views: Chat' }).click();
      await expect(page.getByRole('radio', { name: 'Shell', exact: true })).toBeVisible();
      await expect(page.getByRole('radio', { name: 'Terminal' })).toHaveCount(0);
    } finally {
      await request.patch(preferencesUrl, { headers, data: { uiPreferences: original?.uiPreferences ?? {} } });
    }
  });
}
