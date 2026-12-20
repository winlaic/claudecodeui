import { render } from '@testing-library/react';
import { expect, test } from 'vitest';
import LiquidGlass from 'liquid-glass-react';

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
