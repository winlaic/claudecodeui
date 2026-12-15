import fs from 'node:fs';
import path from 'node:path';

import { expect, test } from '@playwright/test';

test.use({ hasTouch: true, isMobile: true });

for (const viewport of [{ width: 360, height: 780 }, { width: 820, height: 1180 }, { width: 1440, height: 900 }]) {
  for (const theme of ['light', 'dark'] as const) {
    test(`glass workspace retains native controls at ${viewport.width}px in ${theme}`, async ({ page, context, request }) => {
      const credentials = { username: 'codex-e2e', password: 'local-browser-fixture-password' };
      let account = await (await request.post('http://127.0.0.1:3088/api/auth/login', { data: credentials })).json();
      if (!account.success) account = await (await request.post('http://127.0.0.1:3088/api/auth/register', { data: credentials })).json();
      expect(account.success).toBe(true);
      await request.post('http://127.0.0.1:3088/api/user/complete-onboarding', { headers: { Authorization: `Bearer ${account.token}` } });
      await context.addInitScript(token => localStorage.setItem('auth-token', token), account.token);
      await page.emulateMedia({ colorScheme: theme });
      await page.setViewportSize(viewport);
      await page.route('https://fonts.googleapis.com/**', route => route.fulfill({ contentType: 'text/css', body: '' }));
      await page.route('**/api/providers/sessions/e2e-main/messages*', route => route.fulfill({ json: { success: true, data: {
        messages: [
          { role: 'user', content: '检查工程的结构，给出清晰的改进建议。' },
          { role: 'assistant', content: '已经梳理了工程。界面、状态和服务各自承担清晰的职责。\n\n```text\nsrc/\n  modules/   功能模块\n  shared/    共享组件\nserver/       服务接口\n```\n\n可以先从共享视觉层开始，保留会话和工具的原有交互。' },
          { role: 'user', content: '先保留现有功能，优化界面和阅读体验。' },
          { role: 'assistant', content: '第一版会统一背景、玻璃表面和层次。\n\n- **导航**：柔和光边，清晰的选中状态。\n- **浮层**：轻盈的磨砂玻璃与细边框。\n- **阅读**：正文和代码保持清晰。' },
        ].map((message, index) => ({ ...message, id: `glass-preview-${index}`, sessionId: 'e2e-main', provider: 'codex', kind: 'text',
          timestamp: new Date(Date.UTC(2026, 11, 13, 0, 0, index)).toISOString() })), total: 4, hasMore: false, historyVersion: 0,
      } } }));
      const pageErrors: string[] = [];
      page.on('pageerror', error => pageErrors.push(error.message));
      await page.goto('/session/e2e-main');
      await expect(page.locator('.liquid-workspace')).toBeVisible();
      await expect(page.locator('.liquid-input')).toBeVisible();
      await expect.poll(() => page.evaluate(() => document.documentElement.classList.contains('dark'))).toBe(theme === 'dark');
      const composer = page.locator('[data-slot="composer-text-input"]');
      await composer.fill('让视觉更轻盈，文字更清晰。');
      const handle = page.getByRole('button', { name: /^(Open settings panel|Dragging handle|Close settings panel)$/ });
      const accent = handle.locator('[data-liquid-surface]');
      await expect(accent).toBeAttached();
      const geometry = await handle.evaluate(button => {
        const rect = button.getBoundingClientRect();
        const layer = button.querySelector('[data-liquid-surface]')!;
        const warp = layer.querySelector('.glass__warp')!;
        const workspace = document.querySelector('.liquid-main')!;
        const form = document.querySelector('.liquid-input')!;
        const material = getComputedStyle(form);
        const editor = form.querySelector('[data-slot="composer-text-input"]')!;
        const footer = form.querySelector('[data-slot="prompt-input-footer"]')!;
        const sidebar = document.querySelector('.liquid-sidebar')!;
        const sidebarScroller = sidebar.querySelector('.overflow-auto')!;
        const sidebarFooterStyle = getComputedStyle(sidebar.querySelector('.liquid-sidebar-footer')!);
        const header = document.querySelector('.liquid-header')!;
        const headerStyle = getComputedStyle(header);
        const buttonStyle = getComputedStyle(button);
        const glassStyle = getComputedStyle(button.querySelector('.glass')!);
        return { button: rect.toJSON(), accent: layer.getBoundingClientRect().toJSON(),
          handleCorners: { left: buttonStyle.borderTopLeftRadius, right: buttonStyle.borderTopRightRadius,
            bottomRight: buttonStyle.borderBottomRightRadius, glassRight: glassStyle.borderTopRightRadius },
          header: { bounds: header.getBoundingClientRect().toJSON(), background: headerStyle.backgroundColor, blur: headerStyle.backdropFilter },
          events: getComputedStyle(layer).pointerEvents, filter: getComputedStyle(warp).filter,
          workspace: workspace.getBoundingClientRect().toJSON(), radius: getComputedStyle(workspace).borderRadius,
          workspaceMargin: getComputedStyle(workspace).margin,
          contentMargin: getComputedStyle(workspace.firstElementChild!).margin,
          background: getComputedStyle(document.querySelector('.liquid-workspace')!).backgroundImage,
          input: { background: material.backgroundColor, blur: material.backdropFilter, opacity: material.opacity,
            editorBackground: getComputedStyle(editor).backgroundColor,
            footerBackground: getComputedStyle(footer).backgroundColor },
          sidebarFooter: { background: sidebarFooterStyle.backgroundColor, blur: sidebarFooterStyle.backdropFilter },
          overlap: { inputBottom: form.getBoundingClientRect().bottom,
            transcriptBottom: document.querySelector('.chat-messages-pane')!.getBoundingClientRect().bottom,
            sidebarBottom: sidebar.getBoundingClientRect().bottom,
            sidebarScrollBottom: sidebarScroller.getBoundingClientRect().bottom } };
      });
      console.log(JSON.stringify({ theme, viewport, geometry }));
      expect(Number(geometry.header.background.match(/,\s*([\d.]+)\)$/)?.[1] ?? 1)).toBeLessThanOrEqual(0.25);
      expect(geometry.header.blur).toContain('blur(12px)');
      expect(geometry.handleCorners.left).toBe('16px');
      expect(geometry.handleCorners.right).toBe('0px');
      expect(geometry.handleCorners.bottomRight).toBe('0px');
      expect(geometry.handleCorners.glassRight).toBe('0px');
      expect(geometry.overlap.transcriptBottom).toBeGreaterThanOrEqual(geometry.overlap.inputBottom);
      expect(Math.abs(geometry.overlap.sidebarBottom - geometry.overlap.sidebarScrollBottom)).toBeLessThanOrEqual(1);
      expect(Number(geometry.input.background.match(/,\s*([\d.]+)\)$/)?.[1] ?? 1)).toBeLessThanOrEqual(0.25);
      expect(geometry.input.blur).toBe('none');
      await expect(page.locator('.liquid-input [data-liquid-surface="panel"] feDisplacementMap').first()).toHaveAttribute('scale', '-100');
      expect(Number(geometry.sidebarFooter.background.match(/,\s*([\d.]+)\)$/)?.[1] ?? 1)).toBeLessThanOrEqual(0.25);
      expect(geometry.sidebarFooter.blur).toContain('blur(12px)');
      expect(geometry.input.opacity).toBe('1');
      expect(geometry.input.editorBackground).toBe('rgba(0, 0, 0, 0)');
      expect(geometry.input.footerBackground).toBe('rgba(0, 0, 0, 0)');
      expect(geometry.button.width).toBe(40); expect(geometry.button.height).toBe(40);
      expect(geometry.events).toBe('none'); expect(geometry.filter).not.toBe('none');
      expect(geometry.accent.left).toBeGreaterThanOrEqual(geometry.button.left);
      expect(geometry.accent.right).toBeLessThanOrEqual(geometry.button.right);
      expect(geometry.workspace.left).toBeGreaterThanOrEqual(0);
      expect(geometry.workspace.right).toBe(viewport.width);
      expect(geometry.workspace.top).toBe(0);
      expect(geometry.workspace.bottom).toBe(viewport.height);
      expect(geometry.workspaceMargin).toBe('0px');
      expect(geometry.contentMargin).toBe('0px');
      expect(geometry.background).toContain('radial-gradient');
      expect(Number.parseFloat(geometry.radius)).toBe(0);
      await handle.click();
      const drawer = page.locator('.liquid-drawer');
      await expect.poll(async () => Math.abs((await drawer.boundingBox())!.x - (viewport.width - 256))).toBeLessThanOrEqual(1);
      const closeTarget = await handle.evaluate(button => {
        const rect = button.getBoundingClientRect();
        const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
        return { reachesHandle: hit === button || button.contains(hit), hitClass: hit?.getAttribute('class'), z: getComputedStyle(button).zIndex };
      });
      console.log(JSON.stringify({ theme, viewport, closeTarget }));
      expect(closeTarget.reachesHandle).toBe(true);
      await handle.click();
      const model = page.getByRole('button', { name: /^Select model/ });
      await model.click();
      const menu = page.getByRole('menu', { name: /^Select model/ });
      await expect(menu).toBeVisible();
      const bounds = (await menu.boundingBox())!;
      expect(bounds.x).toBeGreaterThanOrEqual(7.5);
      expect(bounds.x + bounds.width).toBeLessThanOrEqual(viewport.width - 7.5);
      await page.keyboard.press('Escape');
      await expect(menu).toHaveCount(0);
      await expect(composer).toHaveText('让视觉更轻盈，文字更清晰。');
      await page.getByRole('tab', { name: 'Files', exact: true }).click();
      const workspaceFrame = page.locator('.liquid-main > .scroll-overlay-layout');
      await expect(workspaceFrame).toHaveAttribute('data-overlay-header', 'false');
      const fileContent = workspaceFrame.locator(':scope > .scroll-overlay-content > div');
      await expect.poll(async () => {
        const contentBounds = (await fileContent.boundingBox())!;
        const titleBounds = (await page.locator('.liquid-header').boundingBox())!;
        return Math.abs(contentBounds.y - titleBounds.y - titleBounds.height);
      }).toBeLessThanOrEqual(1);
      await page.getByRole('tab', { name: 'Chat', exact: true }).click();
      await expect(workspaceFrame).toHaveAttribute('data-overlay-header', 'true');
      await expect(composer).toHaveText('让视觉更轻盈，文字更清晰。');
      expect(pageErrors).toEqual([]);
      fs.mkdirSync(path.resolve('tmp/liquid-glass-screenshots'), { recursive: true });
      await page.screenshot({ path: path.resolve(`tmp/liquid-glass-screenshots/${viewport.width}-${theme}.png`) });
    });
  }
}
