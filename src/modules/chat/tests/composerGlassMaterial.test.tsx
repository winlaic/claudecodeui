import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';

import { ComposerGlassMaterial } from '@/modules/chat/composer/ComposerGlassMaterial';
import { Button } from '@/shared/ui';

beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(320);
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(96);
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 320, 96));
});

it('renders one optical panel while native buttons retain their actions and contain no filters', () => {
  const onClick = vi.fn();
  const { container } = render(<form style={{ borderRadius: 20 }}>
    <ComposerGlassMaterial />
    <textarea aria-label="Prompt" defaultValue="Draft" />
    <Button glass type="button" onClick={onClick}>Send</Button>
    <Button glass type="button">Model</Button>
  </form>);
  expect(container.querySelectorAll('[data-composer-glass]')).toHaveLength(1);
  expect(container.querySelector('[data-composer-glass]')?.getAttribute('aria-hidden')).toBe('true');
  expect(container.querySelector('feDisplacementMap')?.getAttribute('scale')).toBe('-100');
  expect(container.querySelectorAll('button feDisplacementMap')).toHaveLength(0);
  const send = screen.getByRole('button', { name: 'Send' });
  expect(send.hasAttribute('glass')).toBe(false);
  fireEvent.click(send);
  expect(onClick).toHaveBeenCalledOnce();
  expect(screen.getAllByRole('button')).toHaveLength(2);
});

it('leaves the editor and its focus stable when native controls change', () => {
  const view = (label: string) => <form><ComposerGlassMaterial /><textarea aria-label="Prompt" defaultValue="Draft" /><Button glass type="button">{label}</Button></form>;
  const { rerender } = render(view('Send'));
  const input = screen.getByRole('textbox');
  input.focus();
  rerender(view('Stop'));
  expect(screen.getByRole('textbox')).toBe(input);
  expect(document.activeElement).toBe(input);
  expect((input as HTMLTextAreaElement).value).toBe('Draft');
});
