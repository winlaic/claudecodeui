import { expect, test } from '@playwright/test';
import type { Locator } from '@playwright/test';

const prefix = process.env.CLOUDCLI_TEST_PREFIX ?? '';

async function sampleTransition(group: Locator) {
  return group.evaluate(async element => {
    const frames = [];
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 1;
    const paint = canvas.getContext('2d', { willReadFrequently: true })!;
    for (let frame = 0; frame < 24; frame++) {
      const trigger = element.querySelector('.composer-send-menu-trigger')!;
      const primary = element.querySelector('.composer-send-primary')!;
      const primaryColor = getComputedStyle(primary).backgroundColor;
      paint.fillStyle = primaryColor;
      paint.fillRect(0, 0, 1, 1);
      const rgb = Array.from(paint.getImageData(0, 0, 1, 1).data).slice(0, 3).map(channel => {
        const value = channel / 255;
        return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
      });
      frames.push({ width: element.getBoundingClientRect().width,
        primaryWidth: primary.getBoundingClientRect().width,
        hue: Number(getComputedStyle(element).getPropertyValue('--composer-send-hue')),
        primaryColor,
        menuColor: getComputedStyle(trigger).backgroundColor,
        whiteTextContrast: 1.05 / (0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2] + 0.05),
        planeOpacity: Number(getComputedStyle(element.querySelector('[data-action="send"]')!).opacity),
        stopOpacity: Number(getComputedStyle(element.querySelector('[data-action="stop"]')!).opacity),
        menuOpacity: Number(getComputedStyle(trigger).opacity),
        separatorOpacity: Number(getComputedStyle(trigger, '::before').opacity),
        arrowY: new DOMMatrix(getComputedStyle(trigger.querySelector('svg')!).transform).m42 });
      await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
    }
    return frames;
  });
}

async function sampleRotation(arrow: Locator) {
  return arrow.evaluate(async element => {
    const frames = [];
    for (let frame = 0; frame < 20; frame++) {
      frames.push(parseFloat(getComputedStyle(element).rotate));
      await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
    }
    return frames;
  });
}

test('send group keeps its width through send, stop, steer and idle at phone, tablet and desktop widths', async ({ page, request, context }) => {
  test.setTimeout(120_000);
  const credentials = { username: 'codex-e2e', password: 'local-browser-fixture-password' };
  let account = await (await request.post(`${prefix}/api/auth/login`, { data: credentials })).json();
  if (!account.success) account = await (await request.post(`${prefix}/api/auth/register`, { data: credentials })).json();
  expect(account.success).toBe(true);
  await request.post(`${prefix}/api/user/complete-onboarding`, { headers: { Authorization: `Bearer ${account.token}` } });
  await context.addInitScript(token => localStorage.setItem('auth-token', token), account.token);
  await page.route('https://fonts.googleapis.com/**', route => route.fulfill({ contentType: 'text/css', body: '' }));
  let running = false;
  await page.route('**/api/providers/sessions/running', route => route.fulfill({ json: { success: true, data: {
    sessions: running ? [{ sessionId: 'e2e-main', startedAt: Date.now(), canInterrupt: true }] : [],
  } } }));
  await page.routeWebSocket(/\/ws\?/, socket => {
    const server = socket.connectToServer();
    socket.onMessage(message => {
      const frame = JSON.parse(message.toString());
      if (frame.type === 'chat.send' || frame.type === 'chat.subscribe') {
        if (frame.type === 'chat.send') running = true;
        socket.send(JSON.stringify({ kind: 'chat_subscribed', sessionId: 'e2e-main', isProcessing: running,
          activeTurnId: running ? 'geometry-turn' : null, pendingPermissions: [], asyncQuestions: [] }));
      } else if (frame.type === 'chat.abort') {
        running = false;
        socket.send(JSON.stringify({ kind: 'complete', sessionId: 'e2e-main', timestamp: new Date().toISOString() }));
      } else server.send(message);
    });
    server.onMessage(message => socket.send(message));
  });
  await page.goto(`${prefix}/session/e2e-main`, { waitUntil: 'domcontentloaded' });
  const composer = page.locator('[data-slot="composer-text-input"]');
  await expect(composer).toBeVisible();
  const group = page.getByRole('group', { name: 'Send', exact: true });
  for (const width of [320, 360, 820, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await composer.fill('Keep this action group stable');
    await expect(group.getByRole('button', { name: 'Send', exact: true })).toBeEnabled();
    const idle = (await group.boundingBox())!;
    expect(idle.width).toBe(120);
    const enteringFrames = sampleTransition(group);
    await group.getByRole('button', { name: 'Send', exact: true }).click();
    const entering = await enteringFrames;
    await expect(group.getByRole('button', { name: 'Stop', exact: true })).toBeVisible();
    await expect.poll(() => group.locator('.composer-send-primary').evaluate(element => element.getBoundingClientRect().width)).toBe(88);
    await expect.poll(() => group.evaluate(element => Number(getComputedStyle(element).getPropertyValue('--composer-send-hue')))).toBe(385);
    const stop = (await group.boundingBox())!;
    if (width < 768) {
      const rows = await page.locator('[data-slot="prompt-input-footer"]').evaluate(footer => {
        const tops = Array.from(footer.querySelectorAll('button')).map(button => button.getBoundingClientRect())
          .filter(bounds => bounds.width > 0 && bounds.height > 0).map(bounds => Math.round(bounds.top));
        return new Set(tops).size;
      });
      expect(rows).toBeLessThanOrEqual(2);
    }
    await composer.fill('A follow-up');
    await expect(group.getByRole('button', { name: 'Steer', exact: true })).toBeVisible();
    const steer = (await group.boundingBox())!;
    const arrow = group.locator('.composer-send-menu-trigger > svg');
    const openingRotation = sampleRotation(arrow);
    await group.getByRole('button', { name: 'Send options', exact: true }).click();
    await expect(page.getByRole('menu', { name: 'Send options', exact: true })).toBeVisible();
    const opening = await openingRotation;
    await expect.poll(() => arrow.evaluate(element => getComputedStyle(element).rotate)).toBe('180deg');
    const menu = (await group.boundingBox())!;
    const closingRotation = sampleRotation(arrow);
    await page.keyboard.press('Escape');
    const closing = await closingRotation;
    await expect.poll(() => arrow.evaluate(element => getComputedStyle(element).rotate)).toBe('0deg');
    await composer.clear();
    const leavingFrames = sampleTransition(group);
    await group.getByRole('button', { name: 'Stop', exact: true }).click();
    const leaving = await leavingFrames;
    await expect(group.getByRole('button', { name: 'Send options', exact: true })).toHaveCount(0);
    await expect.poll(() => group.locator('.composer-send-primary').evaluate(element => element.getBoundingClientRect().width)).toBe(120);
    const restored = (await group.boundingBox())!;
    console.log(JSON.stringify({ event: 'send-group-geometry', width, idle, stop, steer, menu, restored, entering, leaving, opening, closing }));
    expect(opening.some(angle => angle > 0 && angle < 180)).toBe(true);
    expect(closing.some(angle => angle > 0 && angle < 180)).toBe(true);
    expect([...entering, ...leaving].every(frame => frame.width === idle.width)).toBe(true);
    expect([...entering, ...leaving].every(frame => frame.primaryColor === frame.menuColor)).toBe(true);
    expect([...entering, ...leaving].every(frame => frame.primaryColor.startsWith('oklch(0.55 0.2 '))).toBe(true);
    expect([...entering, ...leaving].every(frame => frame.whiteTextContrast >= 4.5)).toBe(true);
    expect(entering.some(frame => frame.hue > 280 && frame.hue < 350)).toBe(true);
    expect(entering.at(-1)!.hue).toBe(385);
    expect(leaving.at(-1)!.hue).toBe(264);
    expect(entering.some(frame => frame.primaryWidth > 88 && frame.primaryWidth < 120)).toBe(true);
    expect(leaving.some(frame => frame.primaryWidth > 88 && frame.primaryWidth < 120)).toBe(true);
    expect(entering.some(frame => frame.planeOpacity > 0 && frame.planeOpacity < 1 && frame.stopOpacity > 0)).toBe(true);
    expect(leaving.at(-1)!.menuOpacity).toBe(0);
    expect(leaving.at(-1)!.separatorOpacity).toBe(0);
    expect(leaving.at(-1)!.arrowY).toBe(-6);
    for (const bounds of [stop, steer, menu, restored]) {
      expect.soft(bounds.width).toBe(idle.width);
      expect.soft(bounds.height).toBe(idle.height);
      expect.soft(bounds.x).toBe(idle.x);
    }
  }
  await page.emulateMedia({ reducedMotion: 'reduce' });
  expect(await group.locator('.composer-send-primary').evaluate(element => getComputedStyle(element).transitionProperty)).toBe('none');
});
