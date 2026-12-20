import { render } from '@testing-library/react';
import { expect, test, vi } from 'vitest';

import LiquidGlass, { generateBevelMap } from 'liquid-glass-react';

test('controlled composer dimensions reach every optical layer immediately and resize the same renderer', () => {
  const view = render(<LiquidGlass embedded glassSize={{ width: 800, height: 120 }} elasticity={0} padding="0"><span /></LiquidGlass>);
  const svg = view.container.querySelector('svg')!;
  expect(svg.style.width).toBe('800px');
  expect(svg.style.height).toBe('120px');
  const border = view.container.querySelector<HTMLSpanElement>('span[style*="mask"]')!;
  expect(border.style.width).toBe('800px');
  view.rerender(<LiquidGlass embedded glassSize={{ width: 700, height: 250 }} elasticity={0} padding="0"><span /></LiquidGlass>);
  expect(view.container.querySelector('svg')).toBe(svg);
  expect(svg.style.width).toBe('700px');
  expect(svg.style.height).toBe('250px');
  expect(border.style.height).toBe('250px');
  view.unmount();
});

test('unavailable canvas leaves the decorative optics optional', () => {
  const canvasContext = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  try { expect(generateBevelMap(600, 160, 20)).toBeUndefined(); }
  finally { canvasContext.mockRestore(); }
});

test.each([[350, 115], [640, 160], [900, 300]])('the %ix%i bevel stays flat inside and refracts all edges without folding', (width, height) => {
  let pixels!: Uint8ClampedArray;
  let reflection!: Uint8ClampedArray;
  let writes = 0;
  const context = {
    createImageData: (width: number, height: number) => ({ data: new Uint8ClampedArray(width * height * 4) }),
    putImageData: (image: ImageData) => { if (writes++ === 0) pixels = image.data; else reflection = image.data; },
  };
  const canvasContext = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context as unknown as CanvasRenderingContext2D);
  const dataUrl = vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/png;base64,map');
  try {
    generateBevelMap(width, height, 20);
    const midX = Math.floor(width / 2); const midY = Math.floor(height / 2);
    const pixel = (x: number, y: number) => Array.from(pixels.slice((y * width + x) * 4, (y * width + x) * 4 + 4));
    for (const x of [25, midX, width - 26]) expect(pixel(x, midY)).toEqual([128, 0, 128, 255]);
    expect(pixel(5, midY)[0]).toBeGreaterThan(128);
    expect(pixel(width - 6, midY)[0]).toBeLessThan(128);
    expect(pixel(midX, 5)[2]).toBeGreaterThan(128);
    expect(pixel(midX, height - 6)[2]).toBeLessThan(128);
    expect(pixel(8, 8)[0]).toBeGreaterThan(128);
    expect(pixel(8, 8)[2]).toBeGreaterThan(128);
    expect(pixel(width - 9, 8)[0]).toBeLessThan(128);
    expect(pixel(width - 9, 8)[2]).toBeGreaterThan(128);
    expect(pixel(midX, 10)[1]).toBe(255);
    expect(pixel(midX, 17)[1]).toBeLessThan(pixel(midX, 16)[1]);
    expect(pixel(midX, 18)).toEqual([128, 0, 128, 255]);
    // Decode SVG sample positions: the shoulder must bend without folding or crossing the corner centre.
    let previousSample = 0;
    let maximum = 0;
    for (let d = 0; d < 18; d++) {
      const displacement = 24 * (pixel(midX, d)[2] / 255 - 0.5) * 1.02;
      maximum = Math.max(maximum, displacement);
      if (d) expect(d + displacement - previousSample).toBeGreaterThan(0.25);
      expect(1 - displacement / (20 - d - 0.5)).toBeGreaterThan(0.25);
      previousSample = d + displacement;
    }
    expect(maximum).toBeGreaterThan(5);
    expect(maximum).toBeLessThan(5.5);
    expect(pixel(midX, 5)[1]).toBe(pixel(5, midY)[1]);
    const shine = (x: number, y: number) => Array.from(reflection.slice((y * width + x) * 4, (y * width + x) * 4 + 4));
    expect(shine(midX, midY)[3]).toBe(0);
    expect(shine(midX, 3)[3]).toBeGreaterThan(0);
    expect(shine(midX, 3)[0]).toBe(255);
    expect(shine(midX, height - 4)[0]).toBe(0);
    expect(shine(8, 8)[3]).toBeGreaterThan(0);
  } finally { canvasContext.mockRestore(); dataUrl.mockRestore(); }
});
