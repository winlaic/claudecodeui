import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

import { Button } from '@/shared/ui/Button';
import { LiquidGlassSurface } from '@/shared/ui/LiquidGlassSurface';

it('lights the pointer position without changing native click ownership or layout styles', () => {
  const onClick = vi.fn();
  render(<Button glassInteraction onClick={onClick}>Model</Button>);
  const button = screen.getByRole('button', { name: 'Model' });
  vi.spyOn(button, 'getBoundingClientRect').mockReturnValue(new DOMRect(10, 20, 100, 40));
  const light = button.querySelector<HTMLElement>('[data-liquid-pointer-light]')!;
  fireEvent(button, new MouseEvent('pointermove', { clientX: 43, clientY: 37, bubbles: true }));
  expect(light.style.getPropertyValue('--liquid-pointer-x')).toBe('33px');
  expect(light.style.getPropertyValue('--liquid-pointer-y')).toBe('17px');
  expect(button.style.cssText).toBe('');
  fireEvent.click(button);
  expect(onClick).toHaveBeenCalledOnce();
  fireEvent(button, new MouseEvent('pointerleave'));
  expect(light.style.cssText).toBe('');
});

it('tracks the outer native host of a glass surface and cleans up on unmount', () => {
  const { unmount } = render(<button aria-label="Settings"><LiquidGlassSurface /></button>);
  const button = screen.getByRole('button', { name: 'Settings' });
  vi.spyOn(button, 'getBoundingClientRect').mockReturnValue(new DOMRect(100, 50, 40, 40));
  const light = button.querySelector<HTMLElement>('[data-liquid-pointer-light]')!;
  fireEvent(button, new MouseEvent('pointermove', { clientX: 112, clientY: 60, bubbles: true }));
  expect(light.style.getPropertyValue('--liquid-pointer-x')).toBe('12px');
  expect(light.style.getPropertyValue('--liquid-pointer-y')).toBe('10px');
  unmount();
  fireEvent(button, new MouseEvent('pointermove', { clientX: 130, clientY: 80 }));
  expect(light.style.cssText).toBe('');
});

it('keeps ordinary buttons free of the optional material light', () => {
  render(<Button>Save</Button>);
  expect(screen.getByRole('button', { name: 'Save' }).querySelector('[data-liquid-pointer-light]')).toBeNull();
});
