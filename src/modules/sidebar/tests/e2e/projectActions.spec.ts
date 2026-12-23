import { expect, test } from '@playwright/test';

const prefix = process.env.CLOUDCLI_TEST_PREFIX ?? '';
for (const scenario of [
  { width: 1440, theme: 'light', language: 'en', sidebarWidth: 288 },
  { width: 390, theme: 'light', language: 'zh-CN', sidebarWidth: 288 },
  { width: 390, theme: 'dark', language: 'zh-CN', sidebarWidth: 288 },
  { width: 1440, theme: 'dark', language: 'en', sidebarWidth: 220 },
] as const) {
  test(`project menu, hold selection and duration spacing at ${scenario.width}px in ${scenario.theme}`, async ({ page, request, context }) => {
    const chinese = scenario.language === 'zh-CN';
    const credentials = { username: 'codex-e2e', password: 'local-browser-fixture-password' };
    let account = await (await request.post(`${prefix}/api/auth/login`, { data: credentials })).json();
    if (!account.success) account = await (await request.post(`${prefix}/api/auth/register`, { data: credentials })).json();
    expect(account.success).toBe(true);
    await request.post(`${prefix}/api/user/complete-onboarding`, { headers: { Authorization: `Bearer ${account.token}` } });
    await context.addInitScript(({ token, language, theme, sidebarWidth }) => {
      localStorage.setItem('auth-token', token);
      localStorage.setItem('user-preferences', JSON.stringify({ userLanguage: language, theme }));
      localStorage.setItem('sidebar-width', String(sidebarWidth));
    }, { token: account.token, ...scenario });
    await page.setViewportSize({ width: scenario.width, height: 900 });
    await page.route('https://fonts.googleapis.com/**', route => route.fulfill({ contentType: 'text/css', body: '' }));
    await page.route('**/api/user/preferences', route => route.fulfill({ json: { preferences: { userLanguage: scenario.language, theme: scenario.theme } } }));
    await page.goto(`${prefix}/session/e2e-main`);
    await expect(page.locator('[data-slot="composer-text-input"]')).toBeVisible();
    if (scenario.width < 768) await page.getByRole('button', { name: chinese ? '打开菜单' : 'Open menu', exact: true }).click();
    const sidebar = page.locator('.sidebar-material');
    await sidebar.getByRole('radio', { name: chinese ? '项目' : 'Project', exact: true }).click();
    const heading = sidebar.locator('.sidebar-project-surface').first();
    await expect(heading.getByRole('button')).toHaveCount(3);
    await expect(sidebar.getByRole('button', { name: chinese ? '选择' : 'Select', exact: true })).toHaveCount(0);
    await heading.getByRole('button', { name: chinese ? '项目选项' : 'Project options', exact: true }).click();
    const menu = page.getByRole('menu');
    await expect(menu.getByRole('menuitem')).toHaveCount(3);
    await expect(menu.locator('.lg-menu-content')).toHaveCSS('transform', 'none');
    const material = await menu.evaluate(element => ({ blur: getComputedStyle(element.querySelector('.lg-menu-surface')!).backdropFilter, background: getComputedStyle(element.querySelector('.lg-menu-surface')!).backgroundColor,
      width: element.getBoundingClientRect().width, right: element.getBoundingClientRect().right }));
    expect(material.blur).toContain('blur(');
    expect(material.background).toContain('rgba');
    expect(material.right).toBeLessThanOrEqual(scenario.width - 7);
    await page.screenshot({ path: test.info().outputPath('project-menu.png') });
    await menu.getByRole('menuitem', { name: chinese ? '重命名' : 'Rename', exact: true }).click();
    const rename = heading.getByRole('textbox');
    await expect(rename).toBeFocused();
    await rename.press('Escape');
    const expand = heading.locator('.sidebar-project-name[aria-expanded="false"]');
    if (await expand.count() > 0) await expand.click();
    const disclosure = heading.locator('xpath=../..').locator('.sidebar-project-sessions');
    await expect.poll(() => disclosure.evaluate(element => element.parentElement!.getAnimations().length)).toBe(0);
    const closing = await heading.evaluate(async element => {
      const body = element.closest('[data-state]')!.querySelector('.sidebar-project-sessions')!.parentElement!;
      const fullHeight = body.getBoundingClientRect().height;
      (element.querySelector('button[aria-expanded]:not([aria-haspopup])') as HTMLButtonElement).click();
      await new Promise(requestAnimationFrame);
      body.getBoundingClientRect();
      const animations = body.getAnimations();
      for (const animation of animations) { animation.pause(); animation.currentTime = 80; }
      const middleHeight = body.getBoundingClientRect().height;
      for (const animation of animations) animation.finish();
      return { fullHeight, middleHeight, transitions: animations.length };
    });
    expect(closing.transitions).toBeGreaterThan(0);
    expect(closing.middleHeight).toBeGreaterThan(0);
    expect(closing.middleHeight).toBeLessThan(closing.fullHeight);
    await expect(disclosure).toHaveAttribute('inert', '');
    await heading.locator('.sidebar-project-name').click();
    await expect.poll(() => disclosure.evaluate(element => element.parentElement!.getAnimations().length)).toBe(0);
    const row = sidebar.locator('[data-session-id="e2e-main"] .sidebar-session-surface');
    await row.scrollIntoViewIfNeeded();
    const beforeUrl = page.url();
    const bounds = (await row.boundingBox())!;
    const x = bounds.x + bounds.width / 2, y = bounds.y + bounds.height / 2;
    if (scenario.width < 768) {
      const cdp = await context.newCDPSession(page);
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y, id: 1 }] });
      await expect(row).toHaveAttribute('role', 'checkbox');
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await cdp.detach();
    } else {
      await page.mouse.move(x, y); await page.mouse.down();
      await expect(row).toHaveAttribute('role', 'checkbox');
      await page.mouse.up();
    }
    await expect(row).toHaveAttribute('aria-checked', 'true');
    expect(page.url()).toBe(beforeUrl);
    const toolbar = sidebar.locator('.sidebar-selection-toolbar');
    await expect(toolbar.getByRole('button')).toHaveCount(3);
    const overflow = await toolbar.evaluate(element => element.scrollWidth > element.clientWidth);
    expect(overflow).toBe(false);
    const deletion = toolbar.locator('.sidebar-selection-delete');
    expect(await deletion.evaluate(element => getComputedStyle(element).backgroundColor)).toBe('rgba(0, 0, 0, 0)');
    await page.screenshot({ path: test.info().outputPath('selection.png') });
    await toolbar.getByRole('button', { name: chinese ? '取消' : 'Cancel', exact: true }).click();
    await expect(toolbar).toHaveCount(0);
    await sidebar.getByRole('button', { name: chinese ? '设置' : 'Settings', exact: true }).click();
    const settings = page.getByRole('dialog');
    await settings.getByRole('button', { name: chinese ? '通知' : 'Notifications', exact: true }).click();
    const duration = settings.getByRole('combobox', { name: chinese ? '显示时长' : 'Display duration', exact: true });
    await duration.selectOption('0');
    const spacing = await duration.evaluate(element => {
      const select = element as HTMLSelectElement, style = getComputedStyle(select);
      const context = document.createElement('canvas').getContext('2d')!;
      context.font = style.font;
      return { text: select.selectedOptions[0].text, textWidth: context.measureText(select.selectedOptions[0].text).width,
        available: select.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight), rightPadding: parseFloat(style.paddingRight) };
    });
    expect(spacing.rightPadding).toBeGreaterThanOrEqual(32);
    expect(spacing.textWidth).toBeLessThanOrEqual(spacing.available);
    await page.screenshot({ path: test.info().outputPath('notification-duration.png') });
  });
}
