import { createRef } from 'react';
import { act, render, screen } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';

import { QuestionCardViewport } from '@/modules/chat/composer/QuestionCardViewport';

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

test('dissolves only mounted question pixels and updates its clear boundary when the input reserve changes', () => {
  let bottomInset = 200;
  const callbacks: ResizeObserverCallback[] = [];
  vi.stubGlobal('ResizeObserver', class {
    constructor(callback: ResizeObserverCallback) { callbacks.push(callback); }
    observe() {} disconnect() {}
  });
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ width: 800, height: 900 } as DOMRect);
  const original = window.getComputedStyle;
  vi.spyOn(window, 'getComputedStyle').mockImplementation(element => {
    const style = original(element);
    Object.defineProperty(style, 'scrollPaddingBottom', { value: `${bottomInset}px` });
    return style;
  });
  const containerRef = createRef<HTMLDivElement>();
  const question = <div ref={containerRef}><input aria-label="Question answer" defaultValue="Keep answer" /></div>;
  const { container, rerender } = render(<><p>Clear transcript</p><QuestionCardViewport id="questions" hidden={false} containerRef={containerRef}>
    {question}
  </QuestionCardViewport><button>Clear action</button></>);
  const visuals = container.querySelector('.composer-question-visuals')!;
  expect(visuals.contains(screen.getByRole('textbox'))).toBe(true);
  expect(visuals.contains(screen.getByText('Clear transcript'))).toBe(false);
  expect(visuals.contains(screen.getByRole('button'))).toBe(false);
  const mask = () => decodeURIComponent(container.querySelector('feImage')!.getAttribute('href')!);
  expect(mask()).toContain('y1="700"');
  bottomInset = 300;
  act(() => { for (const callback of callbacks) callback([], {} as ResizeObserver); });
  expect(mask()).toContain('y1="600"');
  expect(container.querySelector('feGaussianBlur')!.getAttribute('in')).toBe('SourceGraphic');
  expect(container.querySelector('[in="BackgroundImage"]')).toBeNull();
  const answer = screen.getByRole('textbox');
  rerender(<><p>Clear transcript</p><QuestionCardViewport id="questions" hidden containerRef={containerRef}>
    {question}
  </QuestionCardViewport><button>Clear action</button></>);
  expect(document.contains(answer)).toBe(true);
  expect((answer as HTMLInputElement).value).toBe('Keep answer');
});
