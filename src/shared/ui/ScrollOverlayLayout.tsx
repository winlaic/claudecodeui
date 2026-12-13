import { useLayoutEffect, useRef } from 'react';
import type { ReactNode } from 'react';

import { cn } from '@/shared/utils';

type ScrollOverlayLayoutProps = {
  children: [ReactNode, ReactNode];
  className?: string;
};

/** Chat and sidebar use two slots: the full-height scroll region and its bottom overlay. Existing scroll containers retain position ownership. */
export function ScrollOverlayLayout({ children, className }: ScrollOverlayLayoutProps) {
  const frameRef = useRef<HTMLDivElement>(null);
  const footerRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const frame = frameRef.current;
    const footer = footerRef.current;
    if (!frame || !footer) return;
    let previousHeight = -1;
    const measure = () => {
      const height = footer.getBoundingClientRect().height;
      if (height === previousHeight) return;
      previousHeight = height;
      // The measured footer never consumes this variable, so reserved content height cannot feed back into its measurement.
      frame.style.setProperty('--scroll-overlay-height', `${height}px`);
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(footer, { box: 'border-box' });
    return () => observer.disconnect();
  }, []);

  return (
    <div ref={frameRef} className={cn('scroll-overlay-layout', className)}>
      <div className="scroll-overlay-content">{children[0]}</div>
      <div ref={footerRef} className="scroll-overlay-footer" data-scroll-overlay-footer>{children[1]}</div>
    </div>
  );
}
