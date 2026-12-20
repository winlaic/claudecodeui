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
    await expect(optics.locator('.glass__warp')).toHaveCSS('backdrop-filter', 'blur(12px) saturate(1.4)');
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

    if (width === 1440 && theme === 'light') {
      // A neutral striped backdrop exposes real displacement and RGB separation, independently of flat theme colours.
      await form.evaluate(element => {
        const pattern = document.createElement('div'); pattern.dataset.opticsTestBackdrop = '';
        Object.assign(pattern.style, { position: 'absolute', inset: '0', pointerEvents: 'none',
          background: 'repeating-linear-gradient(90deg,#202020 0 12px,#f0f0f0 12px 24px)' });
        element.before(pattern);
      });
      const warped = await sharp(await form.screenshot({ path: 'tmp/composer-optics-pattern.png' })).removeAlpha().raw().toBuffer({ resolveWithObject: true });
      await optics.locator('.glass__warp').evaluate(element => { (element as HTMLElement).style.filter = 'none'; });
      const plain = await sharp(await form.screenshot()).removeAlpha().raw().toBuffer();
      let difference = 0; let chroma = 0; let plainChroma = 0; let count = 0;
      for (let y = 4; y < 30; y++) for (let x = 4; x < warped.info.width - 4; x++) {
        const offset = (y * warped.info.width + x) * 3;
        const a = [...warped.data.subarray(offset, offset + 3)]; const b = [...plain.subarray(offset, offset + 3)];
        difference += a.reduce((sum, channel, i) => sum + Math.abs(channel - b[i]), 0) / 3;
        chroma += Math.max(...a) - Math.min(...a); plainChroma += Math.max(...b) - Math.min(...b); count++;
      }
      console.log(JSON.stringify({ opticalDifference: difference / count, chroma: chroma / count, plainChroma: plainChroma / count }));
      expect(difference / count).toBeGreaterThan(0.5);
      expect(chroma / count - plainChroma / count).toBeGreaterThan(0.2);
    }
    const client = await context.newCDPSession(page);
    await client.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-transparency', value: 'reduce' }] });
    await expect(optics).toBeHidden();
    await expect(form).toHaveCSS('backdrop-filter', 'none');
    expect(errors).toEqual([]);
  });
}
