import { useContext, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';

import LiquidGlass from 'liquid-glass-react';
import { LiquidGlassInteractionContext } from '@/shared/context/LiquidGlassInteractionContext';
import { LiquidPointerLight } from '@/shared/ui/LiquidPointerLight';
import '@/shared/ui/liquidGlassSurface.css';

type LiquidGlassSurfaceProps = { variant?: 'control' | 'panel'; radius?: number };

// These are the live rdev demo's button and card presets. Panel content remains stationary.
const PRESETS = {
  control: { displacementScale: 64, blurAmount: 0.1, saturation: 130, aberrationIntensity: 2, elasticity: 0.35 },
  panel: { displacementScale: 100, blurAmount: 0.5, saturation: 140, aberrationIntensity: 2, elasticity: 0 },
};
const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)';

function subscribeReducedMotion(onChange: () => void) {
  const query = window.matchMedia?.(REDUCED_MOTION_QUERY);
  query?.addEventListener('change', onChange);
  return () => query?.removeEventListener('change', onChange);
}

function readReducedMotion() { return window.matchMedia?.(REDUCED_MOTION_QUERY).matches ?? false; }

/** Chat, project-workspace, sidebar and quick-settings mount this as a direct child of a native control or panel; it owns material rendering while the host retains input and focus. */
export function LiquidGlassSurface({ variant = 'control', radius }: LiquidGlassSurfaceProps) {
  const surfaceRef = useRef<HTMLSpanElement>(null);
  const mouseContainer = useRef<HTMLElement | null>(null);
  const workspaceMouseContainer = useContext(LiquidGlassInteractionContext);
  // Geometry belongs to the native host, so changing the input's height never remounts its editor.
  const [size, setSize] = useState({ width: 0, height: 0, radius: 0 });
  // Respect the OS preference while keeping mouse-driven border lighting available.
  const reducedMotion = useSyncExternalStore(subscribeReducedMotion, readReducedMotion, () => true);

  useLayoutEffect(() => {
    const host = surfaceRef.current?.parentElement;
    if (!host) return;
    // rdev tracks the real host even though its visual descendants ignore pointer events.
    mouseContainer.current = host;
    const measure = (entry?: ResizeObserverEntry) => {
      const box = entry?.borderBoxSize?.[0];
      const next = { width: box?.inlineSize ?? host.offsetWidth, height: box?.blockSize ?? host.offsetHeight,
        radius: radius ?? (Number.parseFloat(getComputedStyle(host).borderTopLeftRadius) || 0) };
      setSize(previous => previous.width === next.width && previous.height === next.height && previous.radius === next.radius ? previous : next);
    };
    measure();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(entries => measure(entries[0]));
    observer?.observe(host, { box: 'border-box' });
    return () => {
      observer?.disconnect();
      if (mouseContainer.current === host) mouseContainer.current = null;
    };
  }, [radius]);

  const preset = PRESETS[variant];
  return (
    <span ref={surfaceRef} data-liquid-surface={variant} aria-hidden="true" className="liquid-surface">
      <span className="liquid-surface__lens">
        {size.width > 0 && size.height > 0 && <LiquidGlass
          // rdev measures on mount/window resize; only the material remounts on native size changes.
          key={`${variant}:${size.width}:${size.height}:${size.radius}`}
          mode="standard"
          embedded
          {...preset}
          elasticity={reducedMotion ? 0 : preset.elasticity}
          mouseContainer={workspaceMouseContainer ?? mouseContainer}
          cornerRadius={size.radius}
          padding="0"
          style={{ position: 'absolute', left: '50%', top: '50%', width: size.width, height: size.height }}
        >
          <span data-liquid-tint className="liquid-surface__tint" style={{ display: 'block', width: size.width, height: size.height }} />
        </LiquidGlass>}
      </span>
      <LiquidPointerLight anchorRef={surfaceRef} />
    </span>
  );
}
