import { readFile } from 'node:fs/promises';

import { expect, test } from '@playwright/test';
import sharp from 'sharp';

test.use({ viewport: { width: 600, height: 400 }, deviceScaleFactor: 1 });

test('running glow diffuses outside while leaving the rounded input clear', async ({ page }) => {
  const css = await readFile('src/modules/chat/composer/composerRunGlow.css', 'utf8');
  // A flat backdrop makes direction and diffusion measurable, independently of chat text or theme imagery.
  await page.setContent(`<style>${css}
    * { box-sizing: border-box; }
    body { margin: 0; }
    #backdrop { position: relative; width: 300px; height: 260px; background: rgb(16,16,24); }
    #form { position: absolute; left: 50px; top: 40px; width: 200px; height: 180px; isolation: isolate; }
    .composer-run-glow { transition: none; animation: none; }
    </style><div id="backdrop"><div id="form">
    <span class="composer-run-glow" data-active="false" aria-hidden="true">
      <span class="composer-run-glow__far"></span><span class="composer-run-glow__near"></span><span class="composer-run-glow__edge"></span>
    </span></div></div>`);
  const backdrop = page.locator('#backdrop');
  const baseline = await sharp(await backdrop.screenshot()).removeAlpha().raw().toBuffer();
  await page.locator('.composer-run-glow').evaluate(element => { element.setAttribute('data-active', 'true'); });
  const illuminated = await sharp(await backdrop.screenshot()).removeAlpha().raw().toBuffer();
  const drift = (x: number, y: number) => Math.max(...[0, 1, 2].map(channel => {
    const index = (y * 300 + x) * 3 + channel;
    return Math.abs(illuminated[index] - baseline[index]);
  }));
  let interiorMaximum = 0;
  let interiorSamples = 0;
  // Include the rounded corners while excluding their antialiased one-pixel boundary.
  for (let y = 42; y < 218; y++) for (let x = 52; x < 248; x++) {
    const dx = x + 0.5 - Math.max(70, Math.min(230, x + 0.5));
    const dy = y + 0.5 - Math.max(60, Math.min(200, y + 0.5));
    if (Math.hypot(dx, dy) <= 18) {
      interiorMaximum = Math.max(interiorMaximum, drift(x, y));
      interiorSamples++;
    }
  }
  const bandMean = (top: number, bottom: number) => {
    let total = 0;
    for (let y = top; y < bottom; y++) for (let x = 90; x < 210; x++) total += drift(x, y);
    return total / ((bottom - top) * 120);
  };
  const edgeMean = bandMean(37, 40);
  const nearMean = bandMean(20, 30);
  const farMean = bandMean(10, 18);
  let edgeChroma = 0;
  for (let y = 37; y < 40; y++) for (let x = 90; x < 210; x++) {
    const offset = (y * 300 + x) * 3;
    const channels = [illuminated[offset], illuminated[offset + 1], illuminated[offset + 2]];
    edgeChroma += Math.max(...channels) - Math.min(...channels);
  }
  const edgeChromaMean = edgeChroma / (3 * 120);
  console.log(JSON.stringify({ event: 'composer-glow-rendered-pixels', interiorSamples, interiorMaximum, edgeMean, nearMean, farMean, edgeChromaMean }));
  expect(interiorSamples).toBeGreaterThan(30_000);
  expect(interiorMaximum).toBe(0);
  expect(edgeMean).toBeGreaterThan(50);
  expect(edgeMean).toBeLessThan(200);
  // Preserve visible colour instead of accepting a bright but almost white halo.
  expect(edgeChromaMean).toBeGreaterThan(40);
  expect(edgeChromaMean).toBeLessThan(100);
  expect(nearMean).toBeGreaterThan(20);
  expect(nearMean).toBeLessThan(40);
  expect(farMean).toBeGreaterThan(0.05);
  expect(farMean).toBeLessThan(2);
  expect(edgeMean).toBeGreaterThan(nearMean);
  expect(nearMean).toBeGreaterThan(farMean);
  const hit = await page.evaluate(() => document.elementFromPoint(150, 25)?.id);
  expect(hit).toBe('backdrop');

  await page.emulateMedia({ forcedColors: 'active' });
  const accessible = await page.locator('.composer-run-glow').evaluate(element => {
    const edge = getComputedStyle(element.querySelector('.composer-run-glow__edge')!);
    const form = document.querySelector('#form')!.getBoundingClientRect();
    const bounds = element.querySelector('.composer-run-glow__edge')!.getBoundingClientRect();
    return { mask: getComputedStyle(element).maskImage, outline: edge.outlineWidth,
      offset: [bounds.left - form.left, bounds.top - form.top, bounds.right - form.right, bounds.bottom - form.bottom],
      near: getComputedStyle(element.querySelector('.composer-run-glow__near')!).display };
  });
  expect(accessible.mask).toBe('none');
  expect(accessible.outline).toBe('2px');
  expect(accessible.offset).toEqual([0, 0, 0, 0]);
  expect(accessible.near).toBe('none');
});
