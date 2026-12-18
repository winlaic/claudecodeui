import { useLayoutEffect, useRef } from 'react';
import type { ReactNode, RefObject } from 'react';

type Props = {
  id: string;
  hidden: boolean;
  containerRef: RefObject<HTMLDivElement | null>;
  children: ReactNode;
};

/** ComposerTranscriptOverlay fades each card at the measured edge without isolating its glass backdrop from the transcript. */
export function QuestionCardViewport({ id, hidden, containerRef, children }: Props) {
  const frameRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const frame = frameRef.current;
    const container = containerRef.current;
    const content = container?.querySelector<HTMLElement>('.async-question-cards-content');
    if (hidden || !frame || !container || !content) return;
    let observedCards = new Set<HTMLElement>();
    let resizeObserver: ResizeObserver | undefined;
    const write = (element: HTMLElement, property: string, value: number) => {
      const pixels = `${value}px`;
      if (element.style.getPropertyValue(property) !== pixels) element.style.setProperty(property, pixels);
    };
    // Scrolling changes one inherited paint variable; it neither measures nor re-renders individual cards.
    const syncScroll = () => write(frame, '--question-scroll-offset', container.scrollTop);
    const measure = () => {
      const { height } = frame.getBoundingClientRect();
      if (height <= 0) return;
      const style = getComputedStyle(container);
      const topInset = Number.parseFloat(style.paddingTop) || 0;
      const bottomInset = Number.parseFloat(style.scrollPaddingBottom) || 0;
      const contentTop = content.getBoundingClientRect().top;
      const cards = Array.from(content.querySelectorAll<HTMLElement>('[data-question-id], [data-permission-id]'));
      const positions = cards.map(card => ({ card, offset: card.getBoundingClientRect().top - contentTop }));
      // Measure before writing paint-only masks, retaining each card's normal backdrop-filter sampling.
      write(frame, '--question-fade-content-origin', height - bottomInset - topInset);
      write(frame, '--question-fade-distance', Math.min(144, bottomInset));
      syncScroll();
      for (const { card, offset } of positions) write(card, '--question-card-offset', offset);
      const nextCards = new Set(cards);
      for (const card of observedCards) if (!nextCards.has(card)) resizeObserver?.unobserve(card);
      for (const card of nextCards) if (!observedCards.has(card)) resizeObserver?.observe(card);
      observedCards = nextCards;
    };
    measure();
    if (typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(measure);
      resizeObserver.observe(frame);
      // The content box catches inherited edge padding; card sizes catch disclosure and answer edits.
      resizeObserver.observe(container);
      resizeObserver.observe(content);
      for (const card of observedCards) resizeObserver.observe(card);
    }
    const mutationObserver = new MutationObserver(measure);
    mutationObserver.observe(content, { childList: true, subtree: true });
    container.addEventListener('scroll', syncScroll, { passive: true });
    return () => {
      container.removeEventListener('scroll', syncScroll);
      mutationObserver.disconnect();
      resizeObserver?.disconnect();
    };
  }, [hidden, containerRef]);

  return <div id={id} ref={frameRef} hidden={hidden} className="composer-question-stack pointer-events-none absolute inset-0">
    <div className="composer-question-visuals absolute inset-0">
      {children}
    </div>
  </div>;
}
