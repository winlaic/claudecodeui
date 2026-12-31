import { expect, test } from '@playwright/test';

const prefix = process.env.CLOUDCLI_TEST_PREFIX ?? '';
for (const width of [1440, 390]) test(`composer height grows and shrinks continuously at width ${width}`, async ({ page, request, context }) => {
  const credentials = { username: 'codex-e2e', password: 'local-browser-fixture-password' };
  let account = await (await request.post(`${prefix}/api/auth/login`, { data: credentials })).json();
  if (!account.success) account = await (await request.post(`${prefix}/api/auth/register`, { data: credentials })).json();
  await request.post(`${prefix}/api/user/complete-onboarding`, { headers: { Authorization: `Bearer ${account.token}` } });
  await context.addInitScript(token => localStorage.setItem('auth-token', token), account.token);
  await page.route('https://fonts.googleapis.com/**', route => route.fulfill({ contentType: 'text/css', body: '' }));
  await page.setViewportSize({ width, height: 1000 });
  await page.goto(`${prefix}/session/e2e-main`);
  const input = page.locator('[data-slot="composer-text-input"]');
  const form = page.locator('[data-slot="prompt-input"]');
  await expect(input).toBeVisible();
  await input.fill('');
  await expect.poll(() => form.evaluate(node => node.getAnimations().filter(animation => animation.playState === 'running').length)).toBe(0);
  await expect.poll(() => form.evaluate(node => Math.abs(node.getBoundingClientRect().height - node.querySelector('[data-slot="prompt-input-content"]')!.getBoundingClientRect().height))).toBeLessThan(0.5);
  const initial = await form.evaluate(node => node.getBoundingClientRect().height);
  // Control only this form's native height timeline so sampling does not depend on a busy host's frame rate.
  await form.evaluate(node => {
    const native = node.animate.bind(node);
    node.animate = (...args: Parameters<Element['animate']>) => { const animation = native(...args); animation.playbackRate = 0; animation.currentTime = 0; return animation; };
  });
  const measureChange = async (text: string) => {
    await input.fill(text);
    // Responsive padding and viewport caps determine the destination; test the motion rather than a fixed pixel delta.
    await expect.poll(() => form.locator('[data-slot="prompt-input-content"]').evaluate(node => node.getBoundingClientRect().height)).toBeGreaterThan(text ? initial + 50 : initial - 0.5);
    if (!text) await expect.poll(() => form.locator('[data-slot="prompt-input-content"]').evaluate(node => node.getBoundingClientRect().height)).toBe(initial);
    await expect.poll(() => form.evaluate(node => node.getAnimations().length)).toBe(1);
    const samples = await form.evaluate(node => {
      const animation = node.getAnimations()[0];
      const send = node.querySelector('.composer-send-primary')!;
      const glass = node.querySelector('[data-composer-glass]')!;
      const frames = [0, 30, 60, 90, 120, 150, 179].map(time => {
        animation.currentTime = time;
        const { height, bottom } = node.getBoundingClientRect();
        return { height, padding: bottom - send.getBoundingClientRect().bottom, inset: bottom - glass.getBoundingClientRect().bottom };
      });
      animation.playbackRate = 1; animation.finish(); return frames;
    });
    expect(samples.every(frame => Math.abs(frame.padding - 8) < 1 && Math.abs(frame.inset) < 1)).toBe(true);
    return samples.map(frame => frame.height);
  };
  const text = Array.from({ length: 8 }, (_, index) => `Line ${index + 1}: editable content`).join('\n');
  const growing = await measureChange(text);
  const expanded = await form.evaluate(node => node.getBoundingClientRect().height);
  expect(expanded).toBeGreaterThan(initial + 50);
  expect(growing.some(height => height > initial + 1 && height < expanded - 1)).toBe(true);
  const shrinking = await measureChange('');
  await expect.poll(() => form.evaluate(node => node.getBoundingClientRect().height)).toBe(initial);
  expect(shrinking.some(height => height > initial + 1 && height < expanded - 1)).toBe(true);
  // Two quick content changes must retarget the running animation rather than leaving a stale destination.
  await input.fill(text);
  await expect.poll(() => form.evaluate(node => node.getAnimations().length)).toBe(1);
  await form.evaluate(node => { node.getAnimations()[0].currentTime = 60; });
  const interruptedHeight = await form.evaluate(node => node.getBoundingClientRect().height);
  await input.fill('Short text');
  await expect.poll(() => form.locator('[data-slot="prompt-input-content"]').evaluate(node => node.getBoundingClientRect().height)).toBe(initial);
  await expect.poll(() => form.evaluate(node => (node.getAnimations()[0]?.effect as KeyframeEffect | null)?.getKeyframes().at(-1)?.height)).toBe(`${initial}px`);
  const retargetedHeight = await form.evaluate(node => node.getBoundingClientRect().height);
  expect(Math.abs(retargetedHeight - interruptedHeight)).toBeLessThanOrEqual(1);
  await form.evaluate(node => { const animation = node.getAnimations()[0]; animation.playbackRate = 1; animation.finish(); });
  await expect.poll(() => form.evaluate(node => node.getBoundingClientRect().height)).toBe(initial);
  const readOverlay = () => form.evaluate(node => {
    const footer = node.closest('[data-scroll-overlay-footer]')!;
    return { footer: footer.getBoundingClientRect().height, reserved: Number.parseFloat(getComputedStyle(footer.parentElement!).getPropertyValue('--scroll-overlay-height')) };
  });
  // ResizeObserver publishes the footer reservation on the next layout pass.
  await expect.poll(async () => { const measured = await readOverlay(); return Math.abs(measured.footer - measured.reserved); }).toBeLessThanOrEqual(1);
  const overlay = await readOverlay();
  expect(Math.abs(overlay.footer - overlay.reserved)).toBeLessThanOrEqual(1);
  await page.emulateMedia({ reducedMotion: 'reduce' }); await input.fill(text);
  await expect.poll(() => form.evaluate(node => node.getBoundingClientRect().height)).toBe(expanded);
  expect(await form.evaluate(node => node.getAnimations().length)).toBe(0);
  // The removed Clear input control cannot reappear when typing; ordinary text editing remains available.
  await expect(page.getByRole('button', { name: 'Clear input', exact: true })).toHaveCount(0);
  console.log(JSON.stringify({ event: 'composer-height-motion', width, initial, expanded, growing, shrinking, interruptedHeight, retargetedHeight, overlay, reducedMotion: true }));
});
