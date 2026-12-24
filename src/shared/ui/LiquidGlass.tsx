import { Button, Glass, Menu, SegmentedControl } from 'glisse';
import { forwardRef, useImperativeHandle, useLayoutEffect, useRef } from 'react';
import type { ComponentProps } from 'react';

import { useLiquidGlassPreferences } from '@/shared/hooks/useLiquidGlassPreferences';
import { useGlassSurfaceHalo } from '@/shared/hooks/useGlassSurfaceHalo';
import { isLiquidGlassRefractionDisabled, liquidGlassPreferenceCss, listenForOutsideMenuPress } from '@/shared/utils';

/** App mounts the optional appearance rules; empty rules restore each component's original Glisse defaults. */
export function LiquidGlassAppearance() {
  const { preferences } = useLiquidGlassPreferences();
  const refractionDisabled = isLiquidGlassRefractionDisabled(preferences);
  useGlassSurfaceHalo(preferences.textHalo !== 0);
  useLayoutEffect(() => {
    const root = document.documentElement;
    // The official off switch tears down lenses and their background-following work.
    if (refractionDisabled) root.setAttribute('data-glisse-refraction', 'off');
    else root.removeAttribute('data-glisse-refraction');
    return () => root.removeAttribute('data-glisse-refraction');
  }, [refractionDisabled]);
  return <style data-liquid-glass-settings>{liquidGlassPreferenceCss(preferences)}</style>;
}

/** Chat, workspace navigation and settings keep native Glisse buttons, refitting when glass settings change. */
export const LiquidGlassButton = forwardRef<HTMLButtonElement, ComponentProps<typeof Button>>((props, ref) => {
  useLiquidGlassPreferences();
  return <Button {...props} ref={ref} />;
});
LiquidGlassButton.displayName = 'LiquidGlassButton';

/** Workspace and sidebar selectors refit their native lenses when the shared appearance changes. */
export const LiquidGlassSegmentedControl = forwardRef<HTMLDivElement, ComponentProps<typeof SegmentedControl>>((props, ref) => {
  useLiquidGlassPreferences();
  return <SegmentedControl {...props} ref={ref} />;
});
LiquidGlassSegmentedControl.displayName = 'LiquidGlassSegmentedControl';

/** Chat and sidebar menus share Glisse's animation and stay within their visible scroll area. */
export const LiquidGlassMenu = forwardRef<HTMLDivElement, ComponentProps<typeof Menu> & { onOpenChange?: (open: boolean) => void }>(({ onOpenChange, ...props }, ref) => {
  useLiquidGlassPreferences();
  const rootRef = useRef<HTMLDivElement>(null);
  const onOpenChangeRef = useRef(onOpenChange);
  useLayoutEffect(() => { onOpenChangeRef.current = onOpenChange; });
  useImperativeHandle(ref, () => rootRef.current!, []);
  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const fit = () => {
      const trigger = root.querySelector('button');
      if (!trigger) return;
      const rect = trigger.getBoundingClientRect();
      const viewport = window.visualViewport;
      let top = viewport?.offsetTop ?? 0;
      let bottom = top + (viewport?.height ?? window.innerHeight);
      let left = viewport?.offsetLeft ?? 0;
      let right = left + (viewport?.width ?? window.innerWidth);
      for (let parent = root.parentElement; parent; parent = parent.parentElement) {
        // An expanded Glisse group only clips its rows for the disclosure animation.
        if (parent.matches('.lg-sidebar-collapse:not([data-lg-collapsed]) > *')) continue;
        const style = getComputedStyle(parent);
        if (style.overflowY === 'visible' && style.overflowX === 'visible') continue;
        const bounds = parent.getBoundingClientRect();
        if (style.overflowY !== 'visible') { top = Math.max(top, bounds.top); bottom = Math.min(bottom, bounds.bottom); }
        if (style.overflowX !== 'visible') { left = Math.max(left, bounds.left); right = Math.min(right, bounds.right); }
      }
      const workspace = root.closest('.liquid-main');
      const header = workspace?.querySelector('[data-workspace-top-controls]') ?? workspace?.querySelector('.workspace-header');
      // The top-right view menu grows from the floating controls themselves.
      if (header && !header.contains(root)) top = Math.max(top, header.getBoundingClientRect().bottom);
      root.style.setProperty('--app-menu-max-height', `${Math.max(0, rect.bottom - top - 8, bottom - rect.top - 8)}px`);
      const start = (root.dataset.menuAlign === 'start') !== (getComputedStyle(root).direction === 'rtl');
      root.style.setProperty('--app-menu-max-width', `${Math.max(0, start ? right - rect.left - 8 : rect.right - left - 8)}px`);
    };
    // Constrain the content before Glisse measures its opening animation, including keyboard activation.
    root.addEventListener('pointerdown', fit, true);
    root.addEventListener('keydown', fit, true);
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(fit);
    const trigger = root.querySelector('button')!;
    const dismiss = listenForOutsideMenuPress(
      () => trigger.getAttribute('aria-expanded') === 'true' ? [root] : null,
      () => root.querySelector('.lg-menu-card')?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true })),
    );
    let wasOpen = false;
    const syncOpen = () => {
      const open = trigger.getAttribute('aria-expanded') === 'true';
      if (open === wasOpen) return;
      wasOpen = open;
      onOpenChangeRef.current?.(open);
      if (open) { fit(); observer?.observe(root); }
      else observer?.disconnect();
      const listen = open ? 'addEventListener' : 'removeEventListener';
      window[listen]('resize', fit);
      window[listen]('scroll', fit, true);
      window.visualViewport?.[listen]('resize', fit);
      window.visualViewport?.[listen]('scroll', fit);
    };
    const changes = new MutationObserver(syncOpen);
    changes.observe(trigger, { attributes: true, attributeFilter: ['aria-expanded'] });
    return () => {
      dismiss();
      root.removeEventListener('pointerdown', fit, true);
      root.removeEventListener('keydown', fit, true);
      observer?.disconnect();
      changes.disconnect();
      window.removeEventListener('resize', fit);
      window.removeEventListener('scroll', fit, true);
      window.visualViewport?.removeEventListener('resize', fit);
      window.visualViewport?.removeEventListener('scroll', fit);
    };
  }, []);
  return <Menu {...props} data-menu-align={props.align ?? 'end'} className={`app-glass-menu ${props.className ?? ''}`} ref={rootRef} />;
});
LiquidGlassMenu.displayName = 'LiquidGlassMenu';

/** Chat's composer and settings' preview share the same live Glisse material. */
export const LiquidGlass = forwardRef<HTMLDivElement, ComponentProps<typeof Glass>>((props, ref) => {
  useLiquidGlassPreferences();
  return <Glass {...props} ref={ref} />;
});
LiquidGlass.displayName = 'LiquidGlass';
