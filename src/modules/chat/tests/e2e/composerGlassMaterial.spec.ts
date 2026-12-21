import { expect, test } from '@playwright/test';
import sharp from 'sharp';

for (const width of [390, 1440]) for (const theme of ['light', 'dark'] as const) {
  test(`composer alone refracts its backdrop while native input stays stable at ${width}px in ${theme}`, async ({ page, context, request }) => {
    const credentials = { username: 'codex-e2e', password: 'local-browser-fixture-password' };
    let account = await (await request.post('/api/auth/login', { data: credentials })).json();
    if (!account.success) account = await (await request.post('/api/auth/register', { data: credentials })).json();
    expect(account.success).toBe(true);
    await request.post('/api/user/complete-onboarding', { headers: { Authorization: `Bearer ${account.token}` } });
    await context.addInitScript(token => localStorage.setItem('auth-token', token), account.token);
    await page.route('https://fonts.googleapis.com/**', route => route.fulfill({ contentType: 'text/css', body: '' }));
    await page.setViewportSize({ width, height: 1000 });
    await page.emulateMedia({ colorScheme: theme });
    const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
    await page.goto('/session/e2e-main');
    const form = page.locator('[data-slot="prompt-input"]');
    const editor = page.locator('[data-slot="composer-text-input"]');
    const optics = form.locator('[data-composer-glass]');
    await expect(optics.locator('feDisplacementMap')).toHaveCount(3);
    await expect(page.locator('feDisplacementMap')).toHaveCount(3);
    const channelScales = await optics.locator('feDisplacementMap').evaluateAll(elements => elements.map(element => Number(element.getAttribute('scale'))));
    expect(channelScales).toEqual([23.04, 24, 24.96]);
    await expect(optics.locator('.glass__warp')).toHaveCSS('backdrop-filter', 'blur(2px) saturate(1)');
    await editor.fill('Native editable text');
    const original = await editor.elementHandle();
    await editor.fill(Array.from({ length: 8 }, (_, i) => `Line ${i}: native input stays clear`).join('\n'));
    await expect.poll(() => form.evaluate(element => Math.abs(element.getBoundingClientRect().height - element.querySelector('[data-slot="prompt-input-content"]')!.getBoundingClientRect().height - 2))).toBeLessThan(0.5);
    await expect.poll(() => form.evaluate(element => element.getAnimations().filter(animation => animation.playState === 'running').length)).toBe(0);
    await expect.poll(async () => {
      const native = (await form.boundingBox())!; const glass = await optics.locator('.glass').boundingBox();
      if (!glass) return Infinity;
      return Math.max(Math.abs(native.width - glass.width - 2), Math.abs(native.height - glass.height - 2));
    }).toBeLessThanOrEqual(1);
    expect(await editor.evaluate((element, original) => element === original, original)).toBe(true);
    await expect(editor).toBeFocused();
    const before = (await editor.boundingBox())!;
    await page.mouse.move(before.x + 8, before.y + 8);
    await page.mouse.move(before.x + before.width - 8, before.y + 8);
    expect(await editor.boundingBox()).toEqual(before);
    await page.getByRole('button', { name: /^Select model/ }).click();
    await expect(page.getByRole('menu', { name: /^Select model/ })).toBeVisible();
    await page.keyboard.press('Escape');
    await editor.fill('');
    await expect.poll(() => form.evaluate(element => Math.abs(element.getBoundingClientRect().height - element.querySelector('[data-slot="prompt-input-content"]')!.getBoundingClientRect().height - 2))).toBeLessThan(0.5);
    await expect.poll(() => form.evaluate(element => element.getAnimations().filter(animation => animation.playState === 'running').length)).toBe(0);
    await page.locator('.liquid-header').click();
    await page.screenshot({ path: `tmp/composer-optics-${width}-${theme}.png` });

    if (theme === 'light') for (const direction of ['90deg', '0deg', 'grid']) {
      // A neutral striped backdrop exposes real displacement and RGB separation, independently of flat theme colours.
      await form.evaluate((element, direction) => {
        document.querySelector('[data-optics-test-backdrop]')?.remove();
        const pattern = document.createElement('div'); pattern.dataset.opticsTestBackdrop = '';
        Object.assign(pattern.style, { position: 'absolute', inset: '-24px', pointerEvents: 'none',
          background: direction === 'grid'
            ? 'repeating-linear-gradient(0deg,transparent 0 22px,#5d738f 22px 24px),repeating-linear-gradient(90deg,#edf3f8 0 22px,#5d738f 22px 24px)'
            : `repeating-linear-gradient(${direction},#202020 0 12px,#f0f0f0 12px 24px)` });
        element.before(pattern);
      }, direction);
      const nativeBounds = (await form.boundingBox())!;
      await page.screenshot({ path: `tmp/composer-pebble-context-${width}-${direction}.png`, clip: {
        x: Math.max(0, nativeBounds.x - 6), y: nativeBounds.y - 24,
        width: Math.min(width, nativeBounds.width + 12), height: nativeBounds.height + 48,
      } });
      // Compare optics without coloured native buttons contaminating the neutral-stripe measurements.
      await form.locator('[data-slot="prompt-input-content"]').evaluate(element => { (element as HTMLElement).style.visibility = 'hidden'; });
      const warped = await sharp(await form.screenshot({ path: `tmp/composer-bevel-pattern-${width}-${direction}.png` })).removeAlpha().raw().toBuffer({ resolveWithObject: true });
      const filter = await optics.locator('.glass__warp').evaluate(element => (element as HTMLElement).style.filter);
      await optics.locator('.glass__warp').evaluate(element => { (element as HTMLElement).style.filter = 'none'; });
      const plain = await sharp(await form.screenshot({ path: `tmp/composer-bevel-plain-${width}-${direction}.png` })).removeAlpha().raw().toBuffer();
      let difference = 0; let chroma = 0; let plainChroma = 0; let count = 0;
      let separatedPixels = 0;
      let centerDifference = 0; let centerCount = 0;
      for (let y = 3; y < warped.info.height - 3; y++) for (let x = 3; x < warped.info.width - 3; x++) {
        const offset = (y * warped.info.width + x) * 3;
        const a = [...warped.data.subarray(offset, offset + 3)]; const b = [...plain.subarray(offset, offset + 3)];
        const delta = a.reduce((sum, channel, i) => sum + Math.abs(channel - b[i]), 0) / 3;
        const edgeDistance = Math.min(x, y, warped.info.width - 1 - x, warped.info.height - 1 - y);
        if (edgeDistance >= 22) { centerDifference += delta; centerCount++; }
        else if (edgeDistance < 12) {
          difference += delta; chroma += Math.max(...a) - Math.min(...a); plainChroma += Math.max(...b) - Math.min(...b); count++;
          if (Math.max(...a) - Math.min(...a) > Math.max(...b) - Math.min(...b) + 1) separatedPixels++;
        }
      }
      console.log(JSON.stringify({ width, direction, edgeDifference: difference / count, centerDifference: centerDifference / centerCount,
        edgeChroma: chroma / count, plainChroma: plainChroma / count, separatedPixels }));
      expect(difference / count).toBeGreaterThan(0.5);
      if (direction !== 'grid') expect(separatedPixels).toBeGreaterThan(20);
      expect(centerDifference / centerCount).toBeLessThan(0.1);
      await optics.locator('.glass__warp').evaluate((element, filter) => { (element as HTMLElement).style.filter = filter; }, filter);
      await form.locator('[data-slot="prompt-input-content"]').evaluate(element => { (element as HTMLElement).style.visibility = ''; });
    }
    const client = await context.newCDPSession(page);
    await client.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-transparency', value: 'reduce' }] });
    await expect(optics).toBeHidden();
    await expect(form).toHaveCSS('backdrop-filter', 'none');
    expect(errors).toEqual([]);
  });
}
