import { useLayoutEffect, useRef } from 'react';
import type { ReactElement, ReactNode } from 'react';

import { cn } from '@/shared/utils';

type ScrollOverlayLayoutProps = {
  children: ReactElement | [ReactNode, ReactNode];
  className?: string;
  header?: ReactNode;
  /** Full-height floating content shares the measured edge insets while painting below header and footer. */
  overlay?: ReactNode;
  /** Other workspace tabs reserve the header's height outside their content. */
  overlayHeader?: boolean;
};

/** Workspace, chat and sidebar share measured edge overlays. Existing scroll containers retain position ownership and reserve space inside their content. */
export function ScrollOverlayLayout({ children, className, header, overlay, overlayHeader = true }: ScrollOverlayLayoutProps) {
  const frameRef = useRef<HTMLDivElement>(null);
  const footerRef = useRef<HTMLDivElement>(null);
  const headerRef = useRef<HTMLDivElement>(null);
  const [content, footer] = Array.isArray(children) ? children : [children, null];
  const hasHeader = header != null;
  const hasFooter = footer != null;

  useLayoutEffect(() => {
    const frame = frameRef.current;
    if (!frame) return;
    const edges = [
      { element: headerRef.current, property: '--scroll-overlay-top-height', previousHeight: -1 },
      { element: footerRef.current, property: '--scroll-overlay-height', previousHeight: -1 },
    ];
    // Nested composer frames inherit the workspace's header inset rather than resetting it.
    for (const edge of edges) if (!edge.element) frame.style.removeProperty(edge.property);
    const measure = () => {
      for (const edge of edges) {
        if (!edge.element) continue;
        const controls = edge.element.querySelector('[data-workspace-top-controls]');
        // Floating phone controls need initial content clearance without painting a header bar.
        const height = controls
          ? controls.getBoundingClientRect().bottom - edge.element.getBoundingClientRect().top + 12
          : edge.element.getBoundingClientRect().height;
        if (height === edge.previousHeight) continue;
        edge.previousHeight = height;
        // Overlays never consume their own measured height, preventing measurement feedback.
        frame.style.setProperty(edge.property, `${height}px`);
      }
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    for (const edge of edges) if (edge.element) observer.observe(edge.element, { box: 'border-box' });
    return () => observer.disconnect();
  }, [hasHeader, hasFooter]);

  return (
    <div ref={frameRef} className={cn('scroll-overlay-layout', className)} data-overlay-header={overlayHeader}>
      <div className="scroll-overlay-content">{content}</div>
      {overlay != null && <div className="scroll-overlay-floating">{overlay}</div>}
      {hasHeader && <div ref={headerRef} className="scroll-overlay-header" data-scroll-overlay-header>{header}</div>}
      {hasFooter && <div ref={footerRef} className="scroll-overlay-footer" data-scroll-overlay-footer>{footer}</div>}
    </div>
  );
}
