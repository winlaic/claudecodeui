import { expect, test } from '@playwright/test';

const prefix = process.env.CLOUDCLI_TEST_PREFIX ?? '';
type MotionWindow = { queueMotionEvents: { center: number; width: number; height: number; fontSize: number }[] };
for (const scenario of [{ width: 390, reduced: false }, { width: 1440, reduced: false }, { width: 1440, reduced: true }]) {
  test(`queue cards become bubbles without replaying history at ${scenario.width}px (reduced motion: ${scenario.reduced})`, async ({ page, request, context }) => {
    test.setTimeout(120_000);
    const credentials = { username: 'codex-e2e', password: 'local-browser-fixture-password' };
    let account = await (await request.post(`${prefix}/api/auth/login`, { data: credentials })).json();
    if (!account.success) account = await (await request.post(`${prefix}/api/auth/register`, { data: credentials })).json();
    expect(account.success).toBe(true);
    await request.post(`${prefix}/api/user/complete-onboarding`, { headers: { Authorization: `Bearer ${account.token}` } });
    await context.addInitScript(token => {
      localStorage.setItem('auth-token', token);
      const state = window as unknown as MotionWindow;
      state.queueMotionEvents = [];
      document.addEventListener('DOMContentLoaded', () => new MutationObserver(records => {
        for (const record of records) for (const node of record.addedNodes) {
          if (node instanceof HTMLElement && node.hasAttribute('data-queued-message-flight')) {
            const bubble = node.querySelector('.transcript-user-bubble')!;
            const origin = bubble.getBoundingClientRect();
            const text = bubble.querySelector('[data-transcript-block="paragraph"]')!;
            const fontSize = parseFloat(getComputedStyle(text).fontSize) * Number(getComputedStyle(bubble).zoom);
            state.queueMotionEvents.push({ center: origin.x + origin.width / 2, width: origin.width, height: origin.height, fontSize });
          }
        }
      }).observe(document.body, { childList: true }));
    }, account.token);
    await page.setViewportSize({ width: scenario.width, height: 1000 });
    await page.emulateMedia({ reducedMotion: scenario.reduced ? 'reduce' : 'no-preference' });
    await page.route('https://fonts.googleapis.com/**', route => route.fulfill({ contentType: 'text/css', body: '' }));
    await page.goto(`${prefix}/session/e2e-main`, { waitUntil: 'domcontentloaded' });
    const editor = page.locator('[data-slot="composer-text-input"]');
    await expect(editor).toBeVisible({ timeout: 90_000 });
    const suffix = `${scenario.width}-${scenario.reduced}`;
    const direct = `Controls ordinary motion ${suffix} — keep this longer prompt left-aligned when its text wraps onto the next line.`;
    const steer = `Controls steer motion ${suffix}`;
    const queued = `Controls native queue motion ${suffix}`;
    const events = () => page.evaluate(() => (window as unknown as MotionWindow).queueMotionEvents);
    const settled = async (prompt: string, count: number) => {
      const bubble = page.locator('.chat-message.user .transcript-user-bubble').filter({ hasText: prompt });
      await expect(bubble).toHaveCount(1, { timeout: 15_000 });
      if (!scenario.reduced) await expect.poll(async () => (await events()).length).toBe(count);
      await expect(page.locator('[data-queued-message-flight]')).toHaveCount(0);
      await expect(bubble).toHaveCSS('opacity', '1');
      const row = await bubble.evaluate(element => {
        const pane = element.closest('.chat-message')!.getBoundingClientRect();
        const rect = element.getBoundingClientRect();
        const text = element.querySelector('[data-transcript-block="paragraph"]')!;
        return { center: pane.x + pane.width / 2, inset: pane.right - rect.right, delivered: rect.x + rect.width / 2,
          width: rect.width, height: rect.height, textAlign: getComputedStyle(text).textAlign, fontSize: getComputedStyle(text).fontSize };
      });
      expect(row.textAlign).toMatch(/^(start|left)$/);
      expect(row.fontSize).toBe('14px');
      expect(Math.abs(row.inset)).toBeLessThan(1);
      expect(row.delivered).toBeGreaterThan(row.center);
      if (!scenario.reduced) {
        const origin = (await events())[count - 1];
        expect(Math.abs(origin.center - row.center)).toBeLessThan(1);
        expect(origin.fontSize).toBeCloseTo(10);
        expect(Math.abs(origin.width - row.width * 10 / 14)).toBeLessThan(1);
        expect(Math.abs(origin.height - row.height * 10 / 14)).toBeLessThan(1);
      }
    };
    await editor.fill(direct); await editor.press('Enter');
    await settled(direct, 1);
    await editor.fill(steer); await editor.press('Enter');
    await settled(steer, 2);
    await editor.fill(queued);
    await page.locator('.composer-send-primary').click({ button: 'right' });
    await page.getByRole('menuitem', { name: /^Queue/ }).click();
    await expect(page.locator('.composer-pending-card').filter({ hasText: queued })).toBeVisible();
    await settled(queued, 3);
    expect((await events()).length).toBe(scenario.reduced ? 0 : 3);
    // The previous turn's completion notification can capture Escape.
    await page.getByRole('button', { name: 'Stop', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Send', exact: true })).toBeVisible();
    await page.reload();
    await expect(page.locator('.chat-message.user .transcript-user-bubble').filter({ hasText: queued })).toBeVisible();
    expect(await events()).toEqual([]);
    await expect(page.locator('[data-queued-message-flight]')).toHaveCount(0);
  });
}
