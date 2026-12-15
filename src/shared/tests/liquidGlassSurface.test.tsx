import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

import { LiquidGlassSurface } from '@/shared/ui/LiquidGlassSurface';

it('keeps the native button as the only accessible action and delivers one click', () => {
  const onClick = vi.fn();
  render(<button type="button" onClick={onClick} aria-label="Open settings">
    <LiquidGlassSurface radius={16} />
    <svg aria-hidden="true"><path d="M0 0" /></svg>
  </button>);
  const button = screen.getByRole('button', { name: 'Open settings' });
  expect(screen.getAllByRole('button')).toHaveLength(1);
  expect(button.querySelector('[data-liquid-surface]')?.getAttribute('aria-hidden')).toBe('true');
  fireEvent.click(button.querySelector('[data-liquid-surface]')!);
  expect(onClick).toHaveBeenCalledOnce();
  button.focus();
  expect(document.activeElement).toBe(button);
});

it('leaves input ownership with the host when its icon and label change', () => {
  const onTouchStart = vi.fn();
  const { rerender } = render(<button aria-label="Open" onTouchStart={onTouchStart}>
    <LiquidGlassSurface /><span>Open</span>
  </button>);
  const nativeButton = screen.getByRole('button', { name: 'Open' });
  const glass = nativeButton.querySelector('[data-liquid-surface]');
  rerender(<button aria-label="Close" onTouchStart={onTouchStart}>
    <LiquidGlassSurface /><span>Close</span>
  </button>);
  expect(screen.getByRole('button', { name: 'Close' })).toBe(nativeButton);
  expect(nativeButton.querySelector('[data-liquid-surface]')).toBe(glass);
  fireEvent.touchStart(nativeButton, { touches: [{ clientX: 20, clientY: 20 }] });
  expect(onTouchStart).toHaveBeenCalledOnce();
});
