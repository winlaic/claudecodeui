import { Button, Glass, Menu } from 'glisse';
import { forwardRef, useLayoutEffect } from 'react';
import type { ComponentProps } from 'react';

import { useLiquidGlassPreferences } from '@/shared/hooks/useLiquidGlassPreferences';
import { isLiquidGlassRefractionDisabled, liquidGlassPreferenceCss } from '@/shared/utils';

/** App mounts the optional appearance rules; empty rules restore each component's original Glisse defaults. */
export function LiquidGlassAppearance() {
  const { preferences } = useLiquidGlassPreferences();
  const refractionDisabled = isLiquidGlassRefractionDisabled(preferences);
  useLayoutEffect(() => {
    const root = document.documentElement;
    // The official off switch tears down lenses and their background-following work.
    if (refractionDisabled) root.setAttribute('data-glisse-refraction', 'off');
    else root.removeAttribute('data-glisse-refraction');
    return () => root.removeAttribute('data-glisse-refraction');
  }, [refractionDisabled]);
  return <style data-liquid-glass-settings>{liquidGlassPreferenceCss(preferences)}</style>;
}

/** Chat and settings keep Glisse's button rendering and animations, refitting only when glass settings change. */
export const LiquidGlassButton = forwardRef<HTMLButtonElement, ComponentProps<typeof Button>>((props, ref) => {
  useLiquidGlassPreferences();
  return <Button {...props} ref={ref} />;
});
LiquidGlassButton.displayName = 'LiquidGlassButton';

/** Chat pickers subscribe without losing open-menu state when appearance settings change. */
export const LiquidGlassMenu = forwardRef<HTMLDivElement, ComponentProps<typeof Menu>>((props, ref) => {
  useLiquidGlassPreferences();
  return <Menu {...props} ref={ref} />;
});
LiquidGlassMenu.displayName = 'LiquidGlassMenu';

/** Chat's composer and settings' preview share the same live Glisse material. */
export const LiquidGlass = forwardRef<HTMLDivElement, ComponentProps<typeof Glass>>((props, ref) => {
  useLiquidGlassPreferences();
  return <Glass {...props} ref={ref} />;
});
LiquidGlass.displayName = 'LiquidGlass';
