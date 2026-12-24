import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

import type { ComposerMenuAnchor } from '@/shared/types';
import { listenForOutsideMenuPress } from '@/shared/utils';

const VIEWPORT_MARGIN = 8;
const MENU_GAP = 8;

/**
 * Keeps composer popovers above their triggers, aligned to the trigger where
 * possible and constrained to the visible viewport. The width budget belongs
 * to the viewport; a small trigger near its left edge cannot determine it.
 */
export function useComposerMenuAnchor(
  isOpen: boolean,
  onClose: () => void,
  preferredWidth = 320,
  options: { getTrigger?: () => HTMLButtonElement | null; restoreFocus?: () => void } = {},
) {
  const { getTrigger, restoreFocus } = options;
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  // Placement must reach the rendered surface; use the width cap until its real layout is available.
  const [anchor, setAnchor] = useState<ComposerMenuAnchor | null>(null);
  const hasAnchor = anchor !== null;

  const updateAnchor = useCallback(() => {
    const rect = (getTrigger?.() ?? triggerRef.current)?.getBoundingClientRect();
    if (!rect) {
      return;
    }

    const viewport = window.visualViewport;
    const viewportLeft = viewport?.offsetLeft ?? 0;
    const viewportWidth = viewport?.width ?? window.innerWidth;
    const viewportTop = viewport?.offsetTop ?? 0;
    const viewportHeight = viewport?.height ?? window.innerHeight;
    const margin = Math.min(VIEWPORT_MARGIN, viewportWidth / 2);
    const maxWidth = Math.max(0, Math.min(preferredWidth, viewportWidth - margin * 2));
    const measuredWidth = menuRef.current?.getBoundingClientRect().width ?? 0;
    const menuWidth = measuredWidth > 0 ? Math.min(measuredWidth, maxWidth) : maxWidth;
    const minRight = window.innerWidth - viewportLeft - viewportWidth + margin;
    const maxRight = window.innerWidth - viewportLeft - menuWidth - margin;
    const right = Math.max(minRight, Math.min(window.innerWidth - rect.right, maxRight));
    const menuBottom = Math.min(rect.top - MENU_GAP, viewportTop + viewportHeight - VIEWPORT_MARGIN);
    const next = {
      right,
      bottom: window.innerHeight - menuBottom,
      maxHeight: Math.max(0, menuBottom - viewportTop - VIEWPORT_MARGIN),
      maxWidth,
    };
    setAnchor(current => current && current.right === next.right && current.bottom === next.bottom
      && current.maxHeight === next.maxHeight && current.maxWidth === next.maxWidth ? current : next);
  }, [getTrigger, preferredWidth]);

  // Content expansion commits before this pass, so any horizontal correction happens before paint.
  useLayoutEffect(() => {
    if (isOpen) updateAnchor();
  });

  useLayoutEffect(() => {
    const menu = menuRef.current;
    if (!isOpen || !menu || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(updateAnchor);
    observer.observe(menu);
    const observeComposer = () => {
      const composer = (getTrigger?.() ?? triggerRef.current)?.closest('[data-slot="prompt-input"]');
      if (composer) observer.observe(composer);
      const content = composer?.querySelector('[data-slot="prompt-input-content"]');
      if (content) observer.observe(content);
      updateAnchor();
    };
    observeComposer();
    // A later sibling's imperative button ref is temporarily null during layout effects.
    const frame = requestAnimationFrame(observeComposer);
    return () => { observer.disconnect(); cancelAnimationFrame(frame); };
  }, [isOpen, hasAnchor, updateAnchor, getTrigger]);

  useEffect(() => {
    if (!isOpen) {
      return;
    }

    const dismiss = listenForOutsideMenuPress(() => [getTrigger?.() ?? triggerRef.current, menuRef.current], () => {
      onClose();
      if (restoreFocus) restoreFocus();
      else (getTrigger?.() ?? triggerRef.current)?.focus({ preventScroll: true });
    });

    const handleKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape') {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      onClose();
      if (restoreFocus) restoreFocus();
      else (getTrigger?.() ?? triggerRef.current)?.focus();
    };

    window.addEventListener('resize', updateAnchor);
    window.addEventListener('scroll', updateAnchor, true);
    window.addEventListener('keydown', handleKeyDown, { capture: true });
    const viewport = window.visualViewport;
    viewport?.addEventListener('resize', updateAnchor);
    viewport?.addEventListener('scroll', updateAnchor);
    updateAnchor();

    return () => {
      dismiss();
      window.removeEventListener('resize', updateAnchor);
      window.removeEventListener('scroll', updateAnchor, true);
      window.removeEventListener('keydown', handleKeyDown, { capture: true });
      viewport?.removeEventListener('resize', updateAnchor);
      viewport?.removeEventListener('scroll', updateAnchor);
    };
  }, [isOpen, onClose, updateAnchor, getTrigger, restoreFocus]);

  return { triggerRef, menuRef, anchor, updateAnchor };
}
