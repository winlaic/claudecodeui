import sharp from 'sharp';
import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';

async function verifyMaterialMotion(page: Page, panel: Locator, form: Locator, input: Locator, width: number, theme: string) {
  await page.mouse.move(5, 5);
  await expect.poll(async () => {
    const { transform } = await readGlass(panel);
    return Math.max(Math.abs(transform[0] - 1), Math.abs(transform[3] - 1));
  }).toBeLessThan(0.0001);
  const bounds = (await form.boundingBox())!;
  const inputBounds = await input.boundingBox();
  const initial = await readGlass(panel);
  const clip = { x: bounds.x + 20, y: bounds.y + 20, width: Math.floor(bounds.width - 40), height: Math.floor(bounds.height - 40) };
  await page.mouse.move(bounds.x + bounds.width * 0.15, bounds.y + 12);
  await expect.poll(async () => Math.abs((await readGlass(panel)).transform[4] - initial.transform[4])).toBeGreaterThan(0.5);
  await expect.poll(async () => Math.max(...(await readGlass(panel)).transform.slice(0, 4).map((value, index) => Math.abs(value - initial.transform[index])))).toBeGreaterThan(0.002);
  const left = await readGlass(panel);
  const firstImage = await page.screenshot({ clip, animations: 'disabled' });
  await page.mouse.move(bounds.x + bounds.width * 0.85, bounds.y + 12);
  await expect.poll(async () => (await readGlass(panel)).transform[4]).toBeGreaterThan(initial.transform[4] + 0.5);
  const right = await readGlass(panel);
  const secondImage = await page.screenshot({ clip, animations: 'disabled' });
  const first = await sharp(firstImage).ensureAlpha().raw().toBuffer();
  const second = await sharp(secondImage).ensureAlpha().raw().toBuffer();
  let difference = 0;
  for (let index = 0; index < first.length; index++) if (index % 4 !== 3) difference += Math.abs(first[index] - second[index]);
  const interiorDifference = difference / (first.length * 0.75);
  console.log(JSON.stringify({ event: 'material-motion-and-refraction', width, theme, initial, left, right, interiorDifference }));
  expect(interiorDifference).toBeGreaterThan(0.5);
  expect(await form.boundingBox()).toEqual(bounds);
  expect(await input.boundingBox()).toEqual(inputBounds);
  await page.mouse.move(5, 5);
  await expect.poll(async () => Math.max(...(await readGlass(panel)).transform.map((value, index) => Math.abs(value - initial.transform[index])))).toBeLessThan(0.25);
}

async function verifyRefraction(page: Page, panel: Locator, form: Locator, width: number, theme: string) {
  await page.waitForLoadState('networkidle');
  await panel.evaluate(async element => {
    const image = new Image(); image.src = element.querySelector('feImage')!.getAttribute('href')!;
    await image.decode();
  });
  const texture = '<svg xmlns="http://www.w3.org/2000/svg" width="1000" height="1200"><defs><pattern id="p" width="160" height="160" patternUnits="userSpaceOnUse"><rect width="80" height="160" fill="#1565c0"/><rect x="80" width="80" height="160" fill="#fdd835"/></pattern></defs><rect width="100%" height="100%" fill="url(#p)"/></svg>';
  await page.evaluate(async source => {
    const image = document.createElement('img'); image.src = source;
    image.style.cssText = 'position:fixed;inset:0;width:100vw;height:100vh;object-fit:cover;pointer-events:none;z-index:0';
    document.body.prepend(image); await image.decode();
  }, 'data:image/svg+xml;base64,' + Buffer.from(texture).toString('base64'));
  await page.addStyleTag({ content: '.liquid-workspace,.liquid-main{background:transparent!important}' });
  const bounds = (await form.boundingBox())!;
  const clip = { x: bounds.x + 3, y: bounds.y + 3, width: Math.floor(bounds.width - 6), height: Math.floor(bounds.height - 6) };
  const warp = (await panel.locator('.glass__warp').elementHandle())!;
  const filter = await warp.evaluate(element => getComputedStyle(element).filter);
  const firstImage = await page.screenshot({ clip, animations: 'disabled' });
  const maps = await panel.locator('feDisplacementMap').elementHandles();
  const scales = await Promise.all(maps.map(map => map.getAttribute('scale')));
  for (const map of maps) await map.evaluate(element => (element as SVGElement).setAttribute('scale', '0'));
  const secondImage = await page.screenshot({ clip, animations: 'disabled' });
  expect(await warp.evaluate(element => element.isConnected)).toBe(true);
  for (const map of maps) expect(await map.getAttribute('scale')).toBe('0');
  const first = await sharp(firstImage).ensureAlpha().raw().toBuffer();
  const second = await sharp(secondImage).ensureAlpha().raw().toBuffer();
  let difference = 0;
  for (let index = 0; index < first.length; index++) if (index % 4 !== 3) difference += Math.abs(first[index] - second[index]);
  const meanPixelDifference = difference / (first.length * 0.75);
  console.log(JSON.stringify({ event: 'actual-glass-refraction', width, theme, filter, meanPixelDifference, sameElement: true }));
  for (let index = 0; index < maps.length; index++) await maps[index].evaluate((element, value) => (element as SVGElement).setAttribute('scale', value!), scales[index]);
  expect(meanPixelDifference).toBeGreaterThan(0.5);
}

async function readGlass(surface: Locator) {
  return surface.locator('.glass').evaluate(element => {
    const root = element.parentElement!;
    const transform = new DOMMatrix(getComputedStyle(root).transform);
    return { transform: [transform.a, transform.b, transform.c, transform.d, transform.e, transform.f] };
  });
}

for (const width of [390, 820, 1440]) for (const theme of ['light', 'dark'] as const) {
  test(`glass refracts the background and tracks native mouse input at ${width}px in ${theme}`, async ({ page, context, request }) => {
    test.setTimeout(120_000);
    const credentials = { username: 'codex-e2e', password: 'local-browser-fixture-password' };
    let account = await (await request.post('http://127.0.0.1:3088/api/auth/login', { data: credentials })).json();
    if (!account.success) account = await (await request.post('http://127.0.0.1:3088/api/auth/register', { data: credentials })).json();
    expect(account.success).toBe(true);
    const headers = { Authorization: `Bearer ${account.token}` };
    await request.post('http://127.0.0.1:3088/api/user/complete-onboarding', { headers });
    await request.delete('http://127.0.0.1:3088/api/user/drafts', { headers, data: { scope: 'e2e-main' } });
    await context.addInitScript(token => localStorage.setItem('auth-token', token), account.token);
    await page.setViewportSize({ width, height: 1000 });
    await page.emulateMedia({ colorScheme: theme });
    await page.route('https://fonts.googleapis.com/**', route => route.fulfill({ contentType: 'text/css', body: '' }));
    await page.route('**/api/providers/sessions/e2e-main/messages*', route => route.fulfill({ json: { success: true, data: {
      messages: Array.from({ length: 40 }, (_, index) => ({ id: `material-${index}`, sessionId: 'e2e-main', provider: 'codex', kind: 'text', role: 'assistant',
        content: `Material row ${index}\n\n${'The transcript remains under the glass surface.\n\n'.repeat(4)}`,
        timestamp: new Date(Date.UTC(2026, 11, 15, 0, 0, index)).toISOString() })), hasMore: false, historyVersion: 0,
    } } }));
    await page.goto('/session/e2e-main', { waitUntil: 'domcontentloaded', timeout: 120_000 });
    const form = page.locator('[data-slot="prompt-input"]');
    const panel = page.locator('[data-composer-glass]');
    const input = page.locator('[data-slot="composer-text-input"]');
    await expect(panel.locator('feDisplacementMap').first()).toHaveAttribute('scale', '-100');
    expect(await form.evaluate(element => getComputedStyle(element).backdropFilter)).toBe('none');
    await expect.poll(async () => {
      const host = (await form.boundingBox())!;
      const glass = (await panel.locator('.glass').boundingBox())!;
      return host && glass ? Math.abs(host.width - glass.width) + Math.abs(host.height - glass.height) : Infinity;
    }).toBeLessThanOrEqual(2);

    await expect(page.locator('[data-liquid-pointer-light]')).toHaveCount(0);
    const model = page.getByRole('button', { name: /^Select model/ });
    await expect(page.locator('button feDisplacementMap')).toHaveCount(0);
    await expect(page.locator('[data-composer-glass]')).toHaveCount(1);
    await model.click();
    await expect(page.getByRole('menu', { name: /^Select model/ })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('menu', { name: /^Select model/ })).toHaveCount(0);
    await verifyRefraction(page, panel, form, width, theme);
    await verifyMaterialMotion(page, panel, form, input, width, theme);

    const pane = page.locator('.chat-messages-pane');
    await pane.evaluate(element => { element.scrollTop -= 800; });
    const latest = page.getByRole('button', { name: 'Scroll to bottom', exact: true });
    await expect(latest).toBeVisible();
    expect(await latest.evaluate(element => getComputedStyle(element).backdropFilter)).toContain('blur(12px)');
    await latest.click();
    await expect.poll(() => pane.evaluate(element => element.scrollHeight - element.clientHeight - element.scrollTop)).toBeLessThanOrEqual(2);

    await input.evaluate(element => { element.setAttribute('data-editor-identity', 'stable'); });
    await input.fill('Short native input');
    await expect(input).toHaveAttribute('data-editor-identity', 'stable');
    const editor = page.locator('[data-slot="prompt-input-editor"]');
    expect(await editor.evaluate(element => element.getBoundingClientRect().height)).toBe(64);
    await input.fill('Indented native input\n'.repeat(8));
    await expect(input).toHaveAttribute('data-editor-identity', 'stable');
    await expect.poll(async () => {
      const host = (await form.boundingBox())!;
      const glass = (await panel.locator('.glass').boundingBox())!;
      return host && glass ? Math.abs(host.height - glass.height) : Infinity;
    }).toBeLessThanOrEqual(2);
    await input.fill('');
    expect(await editor.evaluate(element => element.getBoundingClientRect().height)).toBe(64);
  });
}
