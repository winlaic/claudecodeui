import { expect, test } from '@playwright/test';

type ConnectionProbe = Window & { connectionProbe: { blocked: boolean; attempts: number; drop(): void } };

for (const width of [320, 390, 820, 1440]) for (const theme of ['light', 'dark'] as const) {
  test(`passive notifications stack and reconnect persists at ${width}px in ${theme}`, async ({ page, context, request }) => {
    const credentials = { username: 'codex-e2e', password: 'local-browser-fixture-password' };
    let account = await (await request.post('http://127.0.0.1:3088/api/auth/login', { data: credentials })).json();
    if (!account.success) account = await (await request.post('http://127.0.0.1:3088/api/auth/register', { data: credentials })).json();
    await request.post('http://127.0.0.1:3088/api/user/complete-onboarding', { headers: { Authorization: `Bearer ${account.token}` } });
    await context.addInitScript(token => {
      localStorage.setItem('auth-token', token);
      const NativeSocket = window.WebSocket;
      let closeLatest: () => void;
      const probe = { blocked: false, attempts: 0, drop() { probe.blocked = true; closeLatest(); } };
      // Refused handshakes exercise retry without briefly reporting a successful connection.
      window.WebSocket = class extends NativeSocket {
        constructor(url: string | URL, protocols?: string | string[]) {
          super(probe.blocked ? 'ws://127.0.0.1:3089/ws' : url, protocols);
          closeLatest = () => this.close();
          if (probe.blocked) probe.attempts++;
        }
      };
      (window as unknown as ConnectionProbe).connectionProbe = probe;
    }, account.token);
    await page.route('https://fonts.googleapis.com/**', route => route.fulfill({ contentType: 'text/css', body: '' }));
    await page.route('**/api/user/preferences', route => route.fulfill({ json: { preferences: { theme } } }));
    let releaseHistory!: () => void;
    const pendingHistory = new Promise<void>(resolve => { releaseHistory = resolve; });
    const messages = Array.from({ length: 20 }, (_, i) => ({ id: `notice-${i}`, sessionId: 'e2e-main', provider: 'codex',
      role: 'assistant', kind: 'text', content: `Message ${i}: ${'Notification layout reference. '.repeat(10)}`, timestamp: '2026-12-20T00:00:00Z' }));
    await page.route('**/api/providers/sessions/e2e-main/messages*', async route => {
      const older = Number(new URL(route.request().url()).searchParams.get('offset')) > 0;
      if (older) await pendingHistory;
      await route.fulfill({ json: { success: true, data: { messages: older ? [] : messages, total: 40, hasMore: !older, offset: older ? 40 : 20 } } });
    });
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/session/e2e-main');
    await expect(page.locator('[data-slot="composer-text-input"]')).toBeVisible();
    const pane = page.locator('.chat-messages-pane');
    await expect(pane.getByText(/^Message 19:/)).toBeVisible();
    await pane.evaluate(element => { element.scrollTop = 0; element.dispatchEvent(new Event('scroll')); });
    const loading = page.locator('.toast-notice[data-toast-type="loading"]');
    await expect(loading).toBeVisible();
    await page.evaluate(() => (window as unknown as ConnectionProbe).connectionProbe.drop());
    const reconnect = page.locator('.toast-notice').filter({ hasText: 'Reconnecting to server…' });
    await expect(reconnect).toBeVisible();
    await expect(reconnect.locator('.lucide-wifi-off')).toBeVisible();
    await expect(page.locator('header .lucide-wifi-off')).toHaveCount(0);
    await reconnect.evaluate(node => { node.setAttribute('data-original-notice', 'true'); });
    await expect.poll(() => page.evaluate(() => (window as unknown as ConnectionProbe).connectionProbe.attempts), { timeout: 12000 }).toBeGreaterThanOrEqual(2);
    await expect(reconnect).toHaveCount(1);
    await expect(reconnect).toHaveAttribute('data-original-notice', 'true');
    await expect.poll(() => reconnect.evaluate(node => node.getAnimations().length)).toBe(0);
    const geometry = await page.locator('.toast-channel').evaluate(element => {
      const bounds = [...element.children].map(node => node.getBoundingClientRect()).sort((a, b) => a.top - b.top);
      const header = document.querySelector('.workspace-header')!.getBoundingClientRect();
      const controls = document.querySelector('[data-workspace-top-controls]')?.getBoundingClientRect();
      return { top: bounds[0].top, center: (bounds[0].top + bounds[0].bottom) / 2,
        controlsCenter: controls ? (controls.top + controls.bottom) / 2 : null,
        arrivalOrder: element.firstElementChild!.getBoundingClientRect().top === bounds[0].top,
        headerBottom: header.bottom, gap: bounds[1].top - bounds[0].bottom,
        passive: [...element.querySelectorAll('*')].every(node => getComputedStyle(node).pointerEvents === 'none'),
        blur: getComputedStyle(element.firstElementChild!).backdropFilter,
        tint: getComputedStyle(element.firstElementChild!).backgroundColor,
        refraction: element.querySelectorAll('.lg-glass, svg filter').length };
    });
    if (width < 768) {
      expect(geometry.center).toBe(geometry.controlsCenter);
      expect(geometry.arrivalOrder).toBe(true);
    }
    else expect(geometry.top).toBe(geometry.headerBottom + 8);
    expect(geometry.gap).toBe(8);
    expect(geometry.passive).toBe(true);
    expect(geometry.blur).toBe('blur(1.5px)');
    expect(geometry.refraction).toBe(0);
    expect(geometry.tint).toBe(theme === 'light' ? 'rgba(255, 255, 255, 0.82)' : 'rgba(25, 29, 38, 0.84)');
    await page.screenshot({ path: `tmp/workspace-notifications-${width}-${theme}.png` });
    // A click through the capsule reaches a real page target and leaves the notices intact.
    const box = (await reconnect.boundingBox())!;
    await page.evaluate(box => {
      const button = document.createElement('button');
      button.dataset.toastProbe = '';
      button.onclick = () => { button.dataset.clicked = 'true'; };
      Object.assign(button.style, { position: 'fixed', left: `${box.x}px`, top: `${box.y}px`, width: `${box.width}px`, height: `${box.height}px`, zIndex: '9998' });
      document.body.append(button);
    }, box);
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await expect(page.locator('[data-toast-probe]')).toHaveAttribute('data-clicked', 'true');
    await page.locator('[data-toast-probe]').evaluate(node => node.remove());
    await expect(reconnect).toBeVisible();
    releaseHistory();
    await expect(loading).toHaveCount(0);
    await page.evaluate(() => { (window as unknown as ConnectionProbe).connectionProbe.blocked = false; });
    await expect(reconnect).toHaveCount(0, { timeout: 10000 });
    await expect(page.locator('.toast-channel > *')).toHaveCount(0);
  });
}
