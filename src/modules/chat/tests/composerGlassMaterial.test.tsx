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

test('the bevel map has a flat interior and inward normals along all four edges and rounded corners', () => {
  let pixels!: Uint8ClampedArray;
  const context = {
    createImageData: (width: number, height: number) => ({ data: new Uint8ClampedArray(width * height * 4) }),
    putImageData: (image: ImageData) => { pixels = image.data; },
  };
  const canvasContext = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context as unknown as CanvasRenderingContext2D);
  const dataUrl = vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/png;base64,map');
  try {
    generateBevelMap(600, 160, 20);
    const pixel = (x: number, y: number) => Array.from(pixels.slice((y * 600 + x) * 4, (y * 600 + x) * 4 + 4));
    for (const x of [25, 150, 300, 450, 575]) expect(pixel(x, 80)).toEqual([128, 0, 128, 255]);
    expect(pixel(5, 80)[0]).toBeGreaterThan(128);
    expect(pixel(594, 80)[0]).toBeLessThan(128);
    expect(pixel(300, 5)[2]).toBeGreaterThan(128);
    expect(pixel(300, 154)[2]).toBeLessThan(128);
    expect(pixel(8, 8)[0]).toBeGreaterThan(128);
    expect(pixel(8, 8)[2]).toBeGreaterThan(128);
    expect(pixel(591, 8)[0]).toBeLessThan(128);
    expect(pixel(591, 8)[2]).toBeGreaterThan(128);
    const weights = Array.from({ length: 15 }, (_, y) => pixel(300, y)[1]);
    expect(weights).toEqual([...weights].sort((a, b) => b - a));
    expect(weights.at(-1)).toBe(0);
    expect(pixel(300, 5)[1]).toBe(pixel(5, 80)[1]);
  } finally { canvasContext.mockRestore(); dataUrl.mockRestore(); }
});
