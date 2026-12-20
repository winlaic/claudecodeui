import { useLayoutEffect } from 'react';
import type { RefObject } from 'react';

/** PromptInputFooter follows the actual wrapped layout, including docked panes and conditional tools. */
export function useComposerToolbarCorners(footerRef: RefObject<HTMLDivElement | null>) {
  useLayoutEffect(() => {
    const footer = footerRef.current;
    const form = footer?.closest<HTMLElement>('[data-slot="prompt-input"]');
    if (!footer || !form) return;
    const measure = () => {
      const outer = form.getBoundingClientRect();
      const style = getComputedStyle(form);
      for (const button of footer.querySelectorAll<HTMLElement>('.composer-toolbar-button, .composer-send-controls')) {
        const box = button.getBoundingClientRect();
        for (const side of ['left', 'right'] as const) {
          const radius = parseFloat(side === 'left' ? style.borderBottomLeftRadius : style.borderBottomRightRadius) || 0;
          const insetX = side === 'left' ? box.left - outer.left : outer.right - box.right;
          const insetY = outer.bottom - box.bottom;
          const nearCorner = box.width > 0 && insetX >= 0 && insetY >= 0 && insetX < radius && insetY < radius;
          // Elliptical radii share the shell's centre even when horizontal and vertical insets differ.
          const value = nearCorner ? `${radius - insetX}px ${radius - insetY}px` : '10px';
          const property = `--composer-toolbar-b${side[0]}`;
          if (button.style.getPropertyValue(property) !== value) button.style.setProperty(property, value);
        }
      }
    };
    const resize = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    const observe = () => {
      resize?.disconnect();
      resize?.observe(form);
      resize?.observe(footer);
      footer.querySelectorAll<HTMLElement>('.composer-toolbar-button, .composer-send-controls').forEach(button => resize?.observe(button));
      measure();
    };
    const mutation = new MutationObserver(observe);
    mutation.observe(footer, { childList: true, subtree: true });
    observe();
    return () => { resize?.disconnect(); mutation.disconnect(); };
  }, [footerRef]);
}
