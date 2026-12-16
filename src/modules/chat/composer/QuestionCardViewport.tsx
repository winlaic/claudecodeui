import { useId, useLayoutEffect, useRef, useState } from 'react';
import type { ReactNode, RefObject } from 'react';

type Props = {
  id: string;
  hidden: boolean;
  containerRef: RefObject<HTMLDivElement | null>;
  children: ReactNode;
};

function gradientImage(height: number, start: number, end: number) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1" height="${height}" viewBox="0 0 1 ${height}"><defs><linearGradient id="fade" gradientUnits="userSpaceOnUse" x1="0" x2="0" y1="${start}" y2="${end}"><stop stop-color="white" stop-opacity="0"/><stop offset="1" stop-color="white" stop-opacity="1"/></linearGradient></defs><rect width="1" height="${height}" fill="url(#fade)"/></svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

/** ComposerTranscriptOverlay dissolves only question pixels while leaving the transcript and floating actions untouched. */
export function QuestionCardViewport({ id, hidden, containerRef, children }: Props) {
  const filterId = useId();
  const frameRef = useRef<HTMLDivElement>(null);
  // The compositing mask follows measured workspace edges, including resizing and keyboard-driven input changes.
  const [geometry, setGeometry] = useState<{ width: number; height: number; bottomInset: number } | null>(null);
  useLayoutEffect(() => {
    const frame = frameRef.current;
    const container = containerRef.current;
    if (hidden || !frame || !container) return;
    const measure = () => {
      const { width, height } = frame.getBoundingClientRect();
      if (width <= 0 || height <= 0) return;
      const bottomInset = Number.parseFloat(getComputedStyle(container).scrollPaddingBottom) || 0;
      setGeometry(previous => previous?.width === width && previous.height === height && previous.bottomInset === bottomInset
        ? previous : { width, height, bottomInset });
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(frame);
    // The content box changes when the inherited composer inset changes, even if the full-page border box does not.
    observer.observe(container);
    return () => observer.disconnect();
  }, [hidden, containerRef]);

  const clearBottom = geometry ? Math.max(0, geometry.height - geometry.bottomInset) : 0;
  return <div id={id} ref={frameRef} hidden={hidden} className="composer-question-stack pointer-events-none absolute inset-0">
    <div className="composer-question-visuals absolute inset-0" style={geometry ? { filter: `url("#${filterId}")` } : undefined}>
      {children}
    </div>
    {geometry && <svg className="pointer-events-none absolute h-0 w-0" aria-hidden focusable="false">
      <defs>
        <filter id={filterId} filterUnits="userSpaceOnUse" primitiveUnits="userSpaceOnUse"
          x="0" y="0" width={geometry.width} height={geometry.height} colorInterpolationFilters="sRGB">
          {/* SourceGraphic contains only the mounted question cards, never backdrop pixels from the conversation. */}
          <feGaussianBlur in="SourceGraphic" stdDeviation="6" result="softCards" />
          <feImage href={gradientImage(geometry.height, clearBottom, clearBottom + 80)}
            x="0" y="0" width={geometry.width} height={geometry.height} preserveAspectRatio="none" result="blurAmount" />
          <feComposite in="SourceGraphic" in2="blurAmount" operator="out" result="clearCards" />
          <feComposite in="softCards" in2="blurAmount" operator="in" result="blurredCards" />
          <feComposite in="clearCards" in2="blurredCards" operator="arithmetic" k2="1" k3="1" result="blendedCards" />
          <feImage href={gradientImage(geometry.height, clearBottom, clearBottom + Math.min(144, geometry.bottomInset))}
            x="0" y="0" width={geometry.width} height={geometry.height} preserveAspectRatio="none" result="fadeAmount" />
          <feComposite in="blendedCards" in2="fadeAmount" operator="out" />
        </filter>
      </defs>
    </svg>}
  </div>;
}
