import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

import { ActionMenu } from '@/shared/ui/ActionMenu';

it.each([8, 280])('keeps a tall portal menu clear of its trigger at y=%s within a short viewport', (top) => {
  vi.spyOn(window, 'innerHeight', 'get').mockReturnValue(320);
  render(<ActionMenu label="Views" portal items={Array.from({ length: 12 }, (_, i) => ({ key: `${i}`, label: `View ${i}`, onSelect: () => {} }))} />);
  const trigger = screen.getByRole('button', { name: 'Views' });
  vi.spyOn(trigger, 'getBoundingClientRect').mockReturnValue(new DOMRect(310, top, 32, 32));
  fireEvent.click(trigger);
  const menu = screen.getByRole('menu');
  const menuTop = Number.parseFloat(menu.style.top);
  const maxHeight = Number.parseFloat(menu.style.maxHeight);
  expect(menuTop).toBeGreaterThanOrEqual(8);
  expect(menuTop + maxHeight).toBeLessThanOrEqual(312);
  expect(top < 160 ? menuTop >= top + 32 : menuTop + maxHeight <= top).toBe(true);
});
