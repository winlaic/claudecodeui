import { expect, test } from '@playwright/test';

for (const width of [320, 390, 767, 768, 1280]) test(`composer focus respects phone layout at ${width}px`, async ({ browser, request }) => {
  const credentials = { username: 'codex-e2e', password: 'local-browser-fixture-password' };
  let account = await (await request.post('http://127.0.0.1:3088/api/auth/login', { data: credentials })).json();
  if (!account.success) account = await (await request.post('http://127.0.0.1:3088/api/auth/register', { data: credentials })).json();
  await request.post('http://127.0.0.1:3088/api/user/complete-onboarding', { headers: { Authorization: `Bearer ${account.token}` } });
  const phone = width < 768;
  const context = await browser.newContext({ viewport: { width, height: 900 }, hasTouch: phone, isMobile: phone, baseURL: 'http://127.0.0.1:5188' });
  await context.addInitScript(token => localStorage.setItem('auth-token', token), account.token);
  const page = await context.newPage();
  await page.route('https://fonts.googleapis.com/**', route => route.fulfill({ contentType: 'text/css', body: '' }));
  await page.goto('/session/e2e-main');
  const editor = page.locator('[data-slot="composer-text-input"]');
  const layout = page.locator('.composer-input-layout');
  const placeholder = layout.locator('[data-slot="prompt-input-placeholder"]');
  const modelMenu = page.getByRole('button', { name: 'Select model, approval policy and reasoning effort' });
  await expect(editor).toBeVisible();
  await editor.clear();
  await page.getByRole('button', { name: 'Show all commands', exact: true }).focus();
  await expect(layout).toHaveAttribute('data-expanded', 'false');
  await expect(placeholder).toHaveCSS('text-align', 'center');
  if (width === 390) {
    const menuRoot = page.locator('.composer-controls-menu');
    const room = await layout.evaluate(node => {
      const style = getComputedStyle(node);
      const attachment = node.querySelector<HTMLElement>('[data-slot="composer-attachment-trigger"]')!;
      const trailing = node.querySelector<HTMLElement>('.composer-input-trailing')!;
      const controls = [...trailing.children] as HTMLElement[];
      return node.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight) - attachment.offsetWidth
        - controls.filter(control => !control.matches('.composer-controls-menu')).reduce((width, control) => width + control.offsetWidth, 0)
        - parseFloat(style.columnGap) * 2 - parseFloat(getComputedStyle(trailing).columnGap) * (controls.length - 1);
    });
    for (const ratio of [0.39, 0.41, 0.39]) {
      await menuRoot.evaluate((node, width) => { (node as HTMLElement).style.width = `${width}px`; }, room * ratio);
      await expect(menuRoot).toHaveAttribute('data-crowded', String(ratio > 0.4));
      if (ratio > 0.4) await expect(modelMenu).toBeHidden(); else await expect(modelMenu).toBeVisible();
    }
    await modelMenu.click();
    await expect(page.getByRole('menu')).toBeVisible();
    await expect(layout).toHaveAttribute('data-expanded', 'false');
    await page.keyboard.press('Escape');
    await expect(page.getByRole('menu')).toHaveCount(0);
    await menuRoot.evaluate(node => { (node as HTMLElement).style.removeProperty('width'); });
    await expect(menuRoot).toHaveAttribute('data-crowded', String(await menuRoot.evaluate(node => (node as HTMLElement).offsetWidth) > room * 0.4));
  }
  const crowded = phone && await page.locator('.composer-controls-menu').getAttribute('data-crowded') === 'true';
  if (crowded) await expect(modelMenu).toBeHidden(); else await expect(modelMenu).toBeVisible();
  await page.waitForTimeout(500);
  await page.screenshot({ path: `tmp/composer-collapsed-${width}.png` });
  if (phone) await editor.tap(); else await editor.click();
  await expect(editor).toBeFocused();
  await expect(layout).toHaveAttribute('data-expanded', String(phone));
  await expect(placeholder).toHaveCSS('text-align', phone ? 'left' : 'center');
  await expect(modelMenu).toBeVisible();
  await page.keyboard.insertText('字');
  await expect(editor).toHaveText('字');
  await expect(layout).toHaveAttribute('data-expanded', String(phone));
  // A final-state assertion alone misses a collapse immediately undone by ResizeObserver.
  const changes = await layout.evaluateHandle(node => {
    const records: MutationRecord[] = [];
    const observer = new MutationObserver(batch => records.push(...batch));
    observer.observe(node, { attributes: true, attributeFilter: ['data-expanded'] });
    return { observer, records };
  });
  await editor.press('Backspace');
  await expect(placeholder).toBeVisible();
  expect(await changes.evaluate(({ observer, records }) => {
    observer.disconnect();
    return records.length;
  })).toBe(0);
  await changes.dispose();
  await expect(editor).toBeFocused();
  await expect(layout).toHaveAttribute('data-expanded', String(phone));
  await expect(placeholder).toHaveCSS('text-align', phone ? 'left' : 'center');
  await modelMenu.click();
  const menu = page.getByRole('menu');
  await expect(menu).not.toHaveAttribute('data-morphing');
  await expect(layout).toHaveAttribute('data-expanded', String(phone));
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  await editor.focus();
  if (width === 390) {
    await page.setViewportSize({ width: 820, height: 900 });
    await expect(layout).toHaveAttribute('data-expanded', 'false');
    await expect(modelMenu).toBeVisible();
    await page.setViewportSize({ width, height: 900 });
    await expect(layout).toHaveAttribute('data-expanded', 'true');
  }
  await page.screenshot({ path: `tmp/composer-focused-${width}.png` });
  await page.getByRole('button', { name: 'Show all commands', exact: true }).focus();
  await expect(layout).toHaveAttribute('data-expanded', 'false');
  await expect(placeholder).toHaveCSS('text-align', 'center');
  if (crowded) await expect(modelMenu).toBeHidden(); else await expect(modelMenu).toBeVisible();
  if (phone) {
    await editor.tap();
    await expect(modelMenu).toBeVisible();
  }
  await editor.fill('First line\nSecond line');
  await page.getByRole('button', { name: 'Show all commands', exact: true }).focus();
  await expect(layout).toHaveAttribute('data-expanded', 'true');
  await context.close();
});
