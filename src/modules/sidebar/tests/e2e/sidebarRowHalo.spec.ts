import { expect, test } from '@playwright/test';

for (const width of [390, 1440]) for (const theme of ['light', 'dark'] as const) {
  test(`sidebar halos follow row surfaces and spare running badges at ${width}px in ${theme}`, async ({ page, context, request }) => {
    const credentials = { username: 'codex-e2e', password: 'local-browser-fixture-password' };
    let account = await (await request.post('/api/auth/login', { data: credentials })).json();
    if (!account.success) account = await (await request.post('/api/auth/register', { data: credentials })).json();
    expect(account.success).toBe(true);
    await request.post('/api/user/complete-onboarding', { headers: { Authorization: `Bearer ${account.token}` } });
    await context.addInitScript(token => localStorage.setItem('auth-token', token), account.token);
    await page.route('https://fonts.googleapis.com/**', route => route.fulfill({ contentType: 'text/css', body: '' }));
    await page.route('**/api/user/preferences', route => route.fulfill({ json: { preferences: {
      theme, liquidGlassDesktop: { textHalo: 1 }, liquidGlassMobile: { textHalo: 1 },
    } } }));
    await page.route('**/api/providers/sessions/running', route => route.fulfill({ json: { success: true, data: {
      sessions: [{ sessionId: 'e2e-main', provider: 'codex', startedAt: Date.now() - 30_000 }], pendingQuestionSessionIds: [],
    } } }));
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/session/e2e-main');
    await expect(page.locator('[data-slot="composer-text-input"]')).toBeVisible();
    if (width < 768) await page.getByRole('button', { name: 'Open menu', exact: true }).click();
    const sidebar = page.locator('.sidebar-material');
    await sidebar.getByRole('radio', { name: 'Project', exact: true }).click();
    const row = sidebar.locator('[data-session-id="e2e-main"] .sidebar-session-surface');
    await expect(row).toBeVisible();
    await page.mouse.move(width - 5, 850);
    const read = () => row.evaluate(node => {
      const style = getComputedStyle(node);
      const title = getComputedStyle(node.querySelector('.sidebar-session-title')!);
      const panel = getComputedStyle(node.closest('.lg-sidebar-panel')!);
      const probe = document.createElement('span');
      const layer = document.createElement('span');
      layer.style.color = `rgb(from ${panel.getPropertyValue('--lg-sidebar-glass')} r g b / 1)`;
      document.body.append(layer);
      const base = getComputedStyle(layer).color;
      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d')!;
      ctx.fillStyle = base; ctx.fillRect(0, 0, 1, 1);
      ctx.fillStyle = style.backgroundColor; ctx.fillRect(0, 0, 1, 1);
      const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
      probe.style.textShadow = `0 0 1.5px rgb(from rgb(${r} ${g} ${b}) r g b / .8), 0 0 5px rgb(from rgb(${r} ${g} ${b}) r g b / .5)`;
      document.body.append(probe);
      const expected = getComputedStyle(probe).textShadow;
      probe.remove(); layer.remove();
      return { background: style.backgroundColor, shadow: title.textShadow, expected, base };
    });
    console.log(JSON.stringify({ theme, width, selected: await read() }));
    // Compare channels with a one-level tolerance for CSS mixing versus 8-bit canvas rounding.
    const check = async () => {
      await expect.poll(async () => {
        const { shadow, expected } = await read();
        const actualNumbers = shadow.match(/[\d.]+/g)?.map(Number) ?? [];
        const expectedNumbers = expected.match(/[\d.]+/g)!.map(Number);
        if (actualNumbers.length !== expectedNumbers.length) return Infinity;
        return Math.max(...actualNumbers.map((value, i) => Math.abs(value - expectedNumbers[i])));
      }).toBeLessThanOrEqual(1 / 255 + 0.000001);
    };
    await check();
    await row.hover(); await check();
    await row.evaluate(node => { node.removeAttribute('data-active'); node.setAttribute('data-session-selected', 'false'); });
    await check();
    await page.mouse.move(width - 5, 850); await check();
    await row.evaluate(node => node.setAttribute('data-session-checked', 'true'));
    await check();
    await page.locator('.lg-sidebar-panel').evaluate(node => (node as HTMLElement).style.setProperty('--lg-sidebar-glass', '#65778799'));
    await check();
    await page.locator('.lg-sidebar-panel').evaluate(node => (node as HTMLElement).style.removeProperty('--lg-sidebar-glass'));
    await row.evaluate(node => { node.setAttribute('data-session-selected', 'true'); node.removeAttribute('data-session-checked'); node.setAttribute('data-active', ''); });
    const badges = sidebar.locator('.sidebar-mode-switch .bg-emerald-500');
    await expect.poll(() => badges.count()).toBeGreaterThan(0);
    for (const badge of await badges.all()) await expect(badge).toHaveCSS('text-shadow', 'none');
    await sidebar.screenshot({ path: `tmp/sidebar-row-halo-${width}-${theme}.png` });
  });
}
