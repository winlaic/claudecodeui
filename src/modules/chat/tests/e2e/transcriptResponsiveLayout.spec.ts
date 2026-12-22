import { expect, test } from '@playwright/test';

for (const { width, collapsed } of [
  ...[390, 640, 678, 768, 820, 1024, 1180, 1280, 1440, 1600, 1920].map(width => ({ width, collapsed: false })),
  ...[768, 820, 1024].map(width => ({ width, collapsed: true })),
]) {
  test(`transcript and composer use their available width at ${width}px${collapsed ? ' with sidebar collapsed' : ''}`, async ({ page, context, request }) => {
    const credentials = { username: 'codex-e2e', password: 'local-browser-fixture-password' };
    let account = await (await request.post('/api/auth/login', { data: credentials })).json();
    if (!account.success) account = await (await request.post('/api/auth/register', { data: credentials })).json();
    expect(account.success).toBe(true);
    await request.post('/api/user/complete-onboarding', { headers: { Authorization: `Bearer ${account.token}` } });
    await context.addInitScript(token => localStorage.setItem('auth-token', token), account.token);
    await context.route('https://fonts.googleapis.com/**', route => route.fulfill({ contentType: 'text/css', body: '' }));
    await page.setViewportSize({ width, height: 1000 });
    const base = { sessionId: 'e2e-main', provider: 'codex', role: 'assistant', timestamp: '2026-12-20T00:00:00Z' };
    const content = '这段正文用于检查对话区域左右留白是否对称。'.repeat(8);
    const messages = [
      { ...base, id: 'layout-prose', kind: 'text', content },
      { ...base, id: 'layout-bash', kind: 'tool_use', toolId: 'single-bash', toolName: 'Bash', toolInput: { command: 'echo ready' } },
      { ...base, id: 'layout-write', kind: 'tool_use', toolId: 'single-write', toolName: 'Write', toolInput: { file_path: '/repo/layout.ts', content: 'export const ready = true;' } },
      ...[1, 2].map(index => ({ ...base, id: `layout-group-${index}`, kind: 'tool_use', toolId: `group-bash-${index}`, toolName: 'Bash', toolInput: { command: `echo ${index}` } })),
    ];
    await page.route('**/api/providers/sessions/e2e-main/messages*', route => route.fulfill({ json: { success: true, data: { messages, total: messages.length, hasMore: false } } }));
    await page.goto('/session/e2e-main');
    const pane = page.locator('.chat-messages-pane');
    await expect(page.getByText(content, { exact: true })).toBeVisible();
    await expect(pane.locator('.transcript-tool-group')).toHaveCount(1);
    if (width >= 768) {
      const toggle = page.getByRole('button', { name: collapsed ? 'Hide sidebar' : 'Show sidebar', exact: true });
      if (await toggle.isVisible()) await toggle.click();
    }
    const margins = await pane.evaluate(element => {
      const viewport = element.getBoundingClientRect();
      return [...element.querySelectorAll<HTMLElement>('.transcript-prose-inset.prose, .transcript-disclosure-header')].map(block => {
        const rect = block.getBoundingClientRect();
        return { left: rect.left - viewport.left, right: viewport.right - rect.right };
      });
    });
    for (const margin of margins) expect(Math.abs(margin.left - margin.right), JSON.stringify(margin)).toBeLessThan(2);

    const editor = page.locator('[data-slot="composer-text-input"]');
    for (const text of ['', 'A follow-up']) {
      await editor.fill(text);
      const toolbar = page.locator('.composer-toolbar');
      const layout = await toolbar.evaluate(element => ({
        width: element.getBoundingClientRect().width,
        buttons: [...element.querySelectorAll<HTMLButtonElement>('button.lg-button:not([aria-hidden="true"])')]
          .filter(button => button.getBoundingClientRect().width > 0)
          .map(button => { const rect = button.getBoundingClientRect(); return { left: rect.left, right: rect.right, top: Math.round(rect.top) }; }),
      }));
      expect(layout.buttons.length).toBeGreaterThanOrEqual(10);
      expect(new Set(layout.buttons.map(button => button.top)).size).toBe(layout.width >= 640 ? 1 : 2);
      for (const label of await page.locator('.composer-picker-name').all()) {
        if (layout.width >= 900) await expect(label).toBeVisible();
        else await expect(label).toBeHidden();
      }
      for (const button of layout.buttons) {
        expect(button.left).toBeGreaterThanOrEqual(16);
        expect(button.right).toBeLessThanOrEqual(width - 16);
      }
      for (let index = 1; index < layout.buttons.length; index++) {
        const previous = layout.buttons[index - 1];
        const current = layout.buttons[index];
        if (current.top === previous.top) expect(current.left - previous.right).toBeGreaterThanOrEqual(5);
      }
    }
    await editor.clear();
    if (width === 678 || width === 1440) {
      const model = page.locator('.composer-picker > button').first();
      await model.click();
      const menu = page.locator('.composer-picker .lg-menu-card');
      await expect(menu).toHaveAttribute('data-phase', 'open');
      await expect(menu).not.toHaveAttribute('data-morphing');
      const bounds = (await menu.boundingBox())!;
      expect(bounds.x).toBeGreaterThanOrEqual(0);
      expect(bounds.x + bounds.width).toBeLessThanOrEqual(width);
      expect(bounds.y).toBeGreaterThanOrEqual(0);
      expect(bounds.y + bounds.height).toBeLessThanOrEqual(1000);
      await page.screenshot({ path: `tmp/chat-responsive-menu-${width}.png` });
      await page.keyboard.press('Escape');
      await expect(menu).toHaveCount(0);
    }
    await page.screenshot({ path: `tmp/chat-responsive-${width}${collapsed ? '-collapsed' : ''}.png` });
  });
}
