import { expect, test } from '@playwright/test';

for (const width of [320, 390, 820, 1440]) for (const theme of ['light', 'dark'] as const) {
  test(`control center uses native segments and dismisses outside at ${width}px in ${theme}`, async ({ page, request, context }) => {
    const credentials = { username: 'codex-e2e', password: 'local-browser-fixture-password' };
    let account = await (await request.post('/api/auth/login', { data: credentials })).json();
    if (!account.success) account = await (await request.post('/api/auth/register', { data: credentials })).json();
    expect(account.success).toBe(true);
    await request.post('/api/user/complete-onboarding', { headers: { Authorization: `Bearer ${account.token}` } });
    await context.addInitScript(token => localStorage.setItem('auth-token', token), account.token);
    await page.route('https://fonts.googleapis.com/**', route => route.fulfill({ contentType: 'text/css', body: '' }));
    await page.route('**/api/user/preferences', route => route.fulfill({ json: { preferences: { theme } } }));
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/session/e2e-main');
    await expect(page.locator('[data-slot="composer-text-input"]')).toBeVisible();
    const handle = page.getByRole('button', { name: /^(Open settings panel|Close settings panel)$/ });
    await handle.click();
    const drawer = page.locator('.quick-settings-drawer');
    const picker = drawer.getByRole('radiogroup', { name: 'Side panel', exact: true });
    await expect(picker).toHaveClass(/lg-segmented/);
    await expect(picker.getByRole('radio')).toHaveCount(3);
    await expect(drawer.getByRole('button', { name: 'Close panel', exact: true })).toHaveCount(0);
    await picker.getByRole('radio', { name: 'Settings', exact: true }).click();
    await expect(picker.getByRole('radio', { name: 'Settings', exact: true })).toHaveAttribute('aria-checked', 'true');
    await page.keyboard.press('ArrowRight');
    await expect(picker.getByRole('radio', { name: 'Commands', exact: true })).toHaveAttribute('aria-checked', 'true');
    await picker.getByRole('radio', { name: 'Notifications', exact: true }).click();
    await expect(picker.getByRole('radio', { name: 'Notifications', exact: true })).toHaveAttribute('aria-checked', 'true');
    await expect.poll(() => drawer.evaluate(node => Math.abs(node.getBoundingClientRect().right - innerWidth))).toBeLessThan(1);
    // Wait for the native lens to settle before judging spacing or taking a screenshot.
    await expect(picker).not.toHaveAttribute('data-lifted');
    const geometry = await picker.getByRole('radio').evaluateAll(nodes => nodes.map(node => {
      const box = node.getBoundingClientRect();
      const label = node.querySelector('.lg-tab-text')!;
      const text = label.getBoundingClientRect();
      return { width: box.width, textWidth: text.width, centerOffset: Math.abs(text.y + text.height / 2 - box.y - box.height / 2) };
    }));
    expect(geometry.every(item => item.textWidth <= item.width && item.centerOffset < 2)).toBe(true);
    await drawer.screenshot({ path: `tmp/control-center-${width}-${theme}.png` });
    if (width === 1440) {
      await drawer.getByRole('button', { name: 'Pin panel open', exact: true }).click();
      await expect(drawer.getByRole('button', { name: 'Unpin panel', exact: true })).toHaveAttribute('aria-pressed', 'true');
      await drawer.getByRole('button', { name: 'Unpin panel', exact: true }).click();
    }
    await page.locator('.liquid-main').evaluate(node => {
      node.setAttribute('data-outside-clicks', '0');
      node.addEventListener('click', () => node.setAttribute('data-outside-clicks', '1'), { once: true });
    });
    await page.mouse.click(8, 110);
    await expect(handle).toHaveAttribute('aria-label', 'Open settings panel');
    await expect(page.locator('.liquid-main')).toHaveAttribute('data-outside-clicks', '0');
    await handle.click();
    await expect(handle).toHaveAttribute('aria-label', 'Close settings panel');
    await page.keyboard.press('Escape');
    await expect(handle).toHaveAttribute('aria-label', 'Open settings panel');
  });
}
