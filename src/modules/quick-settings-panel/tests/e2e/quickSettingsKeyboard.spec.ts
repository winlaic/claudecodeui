import { expect, test } from '@playwright/test';

type TouchProbeButton = HTMLButtonElement & { readTouchProbe: () => { startTarget: string | null; connected: boolean | null; moves: number } };

type KeyboardTestWindow = typeof window & { setKeyboardHeight: (height: number) => void };

test.use({ hasTouch: true, isMobile: true });



for (const viewport of [{ width: 390, height: 900 }, { width: 600, height: 960 }, { width: 768, height: 1024 }, { width: 1024, height: 1366 }, { width: 390, height: 900, edge: true }]) {
  for (const mode of ['visual', 'layout']) test(`quick settings follows the workspace above the ${mode} keyboard at ${viewport.width}x${viewport.height}${viewport.edge ? ' from handle padding' : ''}`, async ({ page, context, request }) => {
    const credentials = { username: 'codex-e2e', password: 'local-browser-fixture-password' };
    let account = await (await request.post('http://127.0.0.1:3088/api/auth/login', { data: credentials })).json();
    if (!account.success) account = await (await request.post('http://127.0.0.1:3088/api/auth/register', { data: credentials })).json();
    expect(account.success).toBe(true);
    await request.post('http://127.0.0.1:3088/api/user/complete-onboarding', { headers: { Authorization: `Bearer ${account.token}` } });
    await context.addInitScript(token => {
      localStorage.setItem('auth-token', token);
      localStorage.setItem('quickSettingsHandlePosition', JSON.stringify({ y: 50 }));
    }, account.token);
    if (mode === 'visual') await context.addInitScript(() => {
      // Desktop headless Chromium has no Android IME. Drive the browser viewport API consumed by the real workspace hook.
      const viewport = new EventTarget();
      Object.assign(viewport, { height: window.innerHeight, width: window.innerWidth, offsetTop: 0, offsetLeft: 0, scale: 1 });
      Object.defineProperty(window, 'visualViewport', { configurable: true, value: viewport });
      (window as KeyboardTestWindow).setKeyboardHeight = height => {
        Object.assign(viewport, { height: window.innerHeight - height });
        viewport.dispatchEvent(new Event('resize'));
      };
    });
    const submissions: Record<string, unknown>[] = [];
    await page.routeWebSocket(/\/ws\?/, socket => {
      const server = socket.connectToServer();
      socket.onMessage(message => {
        const frame = JSON.parse(message.toString()) as Record<string, unknown>;
        // Verify the real client's send frame, without starting unrelated native questions/tasks between geometry cases.
        if (frame.type === 'chat.send') { submissions.push(frame); return; }
        server.send(message);
      });
      server.onMessage(message => socket.send(message));
    });
    await page.route('https://fonts.googleapis.com/**', route => route.fulfill({ contentType: 'text/css', body: '' }));
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await page.goto('/session/e2e-main');
    const composer = page.locator('textarea').last();
    await expect(composer).toBeVisible();
    await composer.fill('Keyboard geometry draft');
    const handle = page.getByRole('button', { name: /^(Open settings panel|Dragging handle|Close settings panel)$/ });
    const send = page.getByRole('button', { name: 'Send', exact: true });
    await expect(handle).toBeVisible(); await expect(send).toBeVisible();
    const beforeHandle = (await handle.boundingBox())!;
    const beforeSend = (await send.boundingBox())!;
    // This keyboard size aligns the old fixed handle with Send, reproducing the reported collision without moving any control.
    const keyboardHeight = Math.round(beforeSend.y + beforeSend.height / 2 - beforeHandle.y - beforeHandle.height / 2);
    expect(keyboardHeight).toBeGreaterThan(0);
    if (mode === 'visual') await page.evaluate(height => (window as KeyboardTestWindow).setKeyboardHeight(height), keyboardHeight);
    else await page.setViewportSize({ width: viewport.width, height: viewport.height - keyboardHeight });
    await expect.poll(() => handle.evaluate(element => {
      let parent = element.parentElement!;
      while (parent.parentElement && getComputedStyle(parent).position !== 'fixed') parent = parent.parentElement;
      return parent.getBoundingClientRect().height;
    })).toBe(viewport.height - keyboardHeight);
    await page.waitForTimeout(200); // Let the existing 150ms handle transition finish before testing its hit target.
    const geometry = await handle.evaluate(element => {
      const box = element.getBoundingClientRect();
      let parent = element.parentElement!;
      while (parent.parentElement && getComputedStyle(parent).position !== 'fixed') parent = parent.parentElement;
      const bounds = parent.getBoundingClientRect();
      return { top: box.top, bottom: box.bottom, center: box.top + box.height / 2, height: box.height,
        workspaceTop: bounds.top, workspaceHeight: bounds.height, workspaceBottom: bounds.bottom,
        position: getComputedStyle(element).position, inlineTop: (element as HTMLElement).style.top, inlineBottom: (element as HTMLElement).style.bottom };
    });
    const afterSend = (await send.boundingBox())!;
    const afterHandle = (await handle.boundingBox())!;
    const overlapsSend = afterHandle.x < afterSend.x + afterSend.width && afterHandle.x + afterHandle.width > afterSend.x
      && afterHandle.y < afterSend.y + afterSend.height && afterHandle.y + afterHandle.height > afterSend.y;
    const expectedCenter = geometry.workspaceTop + geometry.workspaceHeight / 2 - (viewport.width < 768 ? geometry.height / 2 : 0);
    const drift = Math.abs(geometry.center - expectedCenter);
    const hitTarget = await send.evaluate(element => {
      const box = element.getBoundingClientRect();
      const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)?.closest('button');
      return { isSend: hit === element, label: hit?.getAttribute('aria-label') ?? hit?.textContent };
    });
    console.log(JSON.stringify({ viewport, mode, keyboardHeight, beforeHandle, beforeSend, geometry, afterSend, overlapsSend, expectedCenter, drift, hitTarget }));
    expect(drift).toBeLessThanOrEqual(2);
    expect(geometry.top).toBeGreaterThanOrEqual(geometry.workspaceTop);
    expect(geometry.bottom).toBeLessThanOrEqual(geometry.workspaceBottom);
    expect(overlapsSend).toBe(false);
    expect(hitTarget.isSend).toBe(true);

    await handle.evaluate(element => {
      let target: Node | null = null; let moves = 0;
      document.addEventListener('touchstart', event => { target = event.target as Node; }, { capture: true, once: true });
      document.addEventListener('touchmove', () => { moves++; }, { capture: true });
      (element as TouchProbeButton).readTouchProbe = () => ({ startTarget: target?.nodeName ?? null, connected: target?.isConnected ?? null, moves });
    });
    const cdp = await context.newCDPSession(page);
    try {
      const x = afterHandle.x + (viewport.edge ? 3 : afterHandle.width / 2);
      const y = afterHandle.y + afterHandle.height / 2;
      const timestamp = Date.now() / 1000;
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', timestamp, touchPoints: [{ x, y, id: 1 }] });
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', timestamp: timestamp + 0.016, touchPoints: [{ x, y: y + 20, id: 1 }] });
      // Match the reported sequence: the grip icon becomes visible before the finger continues to move.
      await expect(page.getByRole('button', { name: 'Dragging handle', exact: true })).toBeVisible();
      for (let index = 2; index <= 3; index++) await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchMove', timestamp: Date.now() / 1000, touchPoints: [{ x, y: y + index * 20, id: 1 }],
      });
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', timestamp: Date.now() / 1000, touchPoints: [] });
    } finally { await cdp.detach(); }
    console.log(JSON.stringify({ phase: 'touch-drag', viewport, mode, before: afterHandle,
      after: await handle.boundingBox(), touch: await handle.evaluate(element => (element as TouchProbeButton).readTouchProbe()) }));
    await expect.poll(async () => {
      const current = (await handle.boundingBox())!;
      return Math.abs(current.y - afterHandle.y - 60);
    }).toBeLessThanOrEqual(2);

    await expect(handle).toHaveAttribute('aria-label', 'Open settings panel');
    expect(await page.evaluate(() => document.body.style.position)).toBe('');

    const cancelSession = await context.newCDPSession(page);
    try {
      const current = (await handle.boundingBox())!;
      const x = current.x + current.width / 2; const y = current.y + current.height / 2;
      const timestamp = Date.now() / 1000;
      await cancelSession.send('Input.dispatchTouchEvent', { type: 'touchStart', timestamp, touchPoints: [{ x, y, id: 1 }] });
      await cancelSession.send('Input.dispatchTouchEvent', { type: 'touchMove', timestamp: timestamp + 0.016, touchPoints: [{ x, y: y + 20, id: 1 }] });
      await expect(page.getByRole('button', { name: 'Dragging handle', exact: true })).toBeVisible();
      await cancelSession.send('Input.dispatchTouchEvent', { type: 'touchCancel', timestamp: Date.now() / 1000, touchPoints: [] });
    } finally { await cancelSession.detach(); }
    await expect(handle).toHaveAttribute('aria-label', 'Open settings panel');
    expect(await page.evaluate(() => document.body.style.position)).toBe('');
    await handle.click();
    const drawer = page.getByRole('tablist', { name: 'Quick Settings', exact: true }).locator('..').locator('..');
    await expect(drawer).toBeInViewport();
    const drawerBox = (await drawer.boundingBox())!;
    expect(drawerBox.y).toBe(geometry.workspaceTop);
    expect(drawerBox.height).toBe(geometry.workspaceHeight);
    await drawer.getByRole('button', { name: 'Close panel', exact: true }).click();
    await send.click();
    await expect.poll(() => submissions.length).toBe(1);
    expect(submissions[0]).toMatchObject({ type: 'chat.send', sessionId: 'e2e-main', content: 'Keyboard geometry draft' });
    await expect(composer).toHaveValue('');
  });
}
