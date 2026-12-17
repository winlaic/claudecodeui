import { useLayoutEffect, useRef } from 'react';

/** PromptInput measures its unconstrained content and animates only the shell, so transcript overlays see the actual height on every frame. */
export function useComposerHeightMotion() {
  const formRef = useRef<HTMLFormElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const form = formRef.current;
    const content = contentRef.current;
    if (!form || !content || typeof ResizeObserver === 'undefined') return;
    let previousHeight: number | undefined;
    let animation: Animation | undefined;
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    const observer = new ResizeObserver(() => {
      const style = getComputedStyle(form);
      const height = content.getBoundingClientRect().height + Number.parseFloat(style.borderTopWidth) + Number.parseFloat(style.borderBottomWidth)
        + Number.parseFloat(style.paddingTop) + Number.parseFloat(style.paddingBottom);
      // The first observer delivery belongs to initial layout, which should appear immediately.
      if (previousHeight === undefined) { previousHeight = height; return; }
      if (Math.abs(height - previousHeight) < 0.5) return;
      // Retarget a running animation from its visible height, rather than restarting from its old destination.
      const from = animation?.playState === 'running' ? form.getBoundingClientRect().height : previousHeight;
      previousHeight = height;
      animation?.cancel();
      if (reduced?.matches || typeof form.animate !== 'function') return;
      animation = form.animate([{ height: `${from}px` }, { height: `${height}px` }], {
        duration: 180, easing: 'cubic-bezier(.2,.8,.2,1)',
      });
    });
    observer.observe(content);
    return () => { observer.disconnect(); animation?.cancel(); };
  }, []);
  return { formRef, contentRef };
}
