import { createRef } from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';

import { QuestionCardViewport } from '@/modules/chat/composer/QuestionCardViewport';

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

test('keeps glass ancestry clear and updates card-local fades when scrolling or the input reserve changes', () => {
  let bottomInset = 200;
  const callbacks: ResizeObserverCallback[] = [];
  vi.stubGlobal('ResizeObserver', class {
    constructor(callback: ResizeObserverCallback) { callbacks.push(callback); }
    observe() {} disconnect() {}
  });
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    return { width: 800, height: 900, top: this.dataset.questionId ? 460 : this.classList.contains('async-question-cards-content') ? 100 : 0 } as DOMRect;
  });
  const original = window.getComputedStyle;
  vi.spyOn(window, 'getComputedStyle').mockImplementation(element => {
    const style = original(element);
    Object.defineProperty(style, 'scrollPaddingBottom', { value: `${bottomInset}px` });
    Object.defineProperty(style, 'paddingTop', { value: '100px' });
    return style;
  });
  const containerRef = createRef<HTMLDivElement>();
  const question = <div ref={containerRef} className="async-question-cards"><div className="async-question-cards-content">
    <section data-question-id="question"><input aria-label="Question answer" defaultValue="Keep answer" /></section>
  </div></div>;
  const { container, rerender } = render(<><p>Clear transcript</p><QuestionCardViewport id="questions" hidden={false} containerRef={containerRef}>
    {question}
  </QuestionCardViewport><button>Clear action</button></>);
  const visuals = container.querySelector('.composer-question-visuals')!;
  expect(visuals.contains(screen.getByRole('textbox'))).toBe(true);
  expect(visuals.contains(screen.getByText('Clear transcript'))).toBe(false);
  expect(visuals.contains(screen.getByRole('button'))).toBe(false);
  const frame = container.querySelector<HTMLElement>('.composer-question-stack')!;
  const card = container.querySelector<HTMLElement>('[data-question-id]')!;
  expect(frame.style.getPropertyValue('--question-fade-content-origin')).toBe('600px');
  expect(card.style.getPropertyValue('--question-card-offset')).toBe('360px');
  containerRef.current!.scrollTop = 150;
  fireEvent.scroll(containerRef.current!);
  expect(frame.style.getPropertyValue('--question-scroll-offset')).toBe('150px');
  bottomInset = 300;
  act(() => { for (const callback of callbacks) callback([], {} as ResizeObserver); });
  expect(frame.style.getPropertyValue('--question-fade-content-origin')).toBe('500px');
  expect(frame.style.getPropertyValue('--question-scroll-offset')).toBe('150px');
  expect(visuals.getAttribute('style')).toBeNull();
  expect(container.querySelector('filter')).toBeNull();
  const answer = screen.getByRole('textbox');
  rerender(<><p>Clear transcript</p><QuestionCardViewport id="questions" hidden containerRef={containerRef}>
    {question}
  </QuestionCardViewport><button>Clear action</button></>);
  expect(document.contains(answer)).toBe(true);
  expect((answer as HTMLInputElement).value).toBe('Keep answer');
});
