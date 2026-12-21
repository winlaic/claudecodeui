import { useLayoutEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';

import LiquidGlass from 'liquid-glass-react';
import { useComposerGlassBlur } from '@/shared/hooks/useComposerGlassBlur';

import '@/modules/chat/composer/composerGlassMaterial.css';

const STILL_POINTER = { x: 0, y: 0 };

/** PromptInput keeps rdev optics in a decorative layer behind its native editor and controls. */
export function ComposerGlassMaterial() {
  const [blurRadius] = useComposerGlassBlur();
  const surfaceRef = useRef<HTMLDivElement>(null);
  // Only the optical layer follows shell dimensions; resizing never remounts the editor.
  const [size, setSize] = useState({ width: 0, height: 0, radius: 0 });
  useLayoutEffect(() => {
    const surface = surfaceRef.current;
    if (!surface) return;
    const measure = () => {
      const bounds = surface.getBoundingClientRect();
      const radius = Number.parseFloat(getComputedStyle(surface).borderTopLeftRadius) || 0;
      setSize(previous => previous.width === bounds.width && previous.height === bounds.height && previous.radius === radius
        ? previous : { width: bounds.width, height: bounds.height, radius });
    };
    measure();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => flushSync(measure));
    observer?.observe(surface);
    return () => observer?.disconnect();
  }, []);

  return <div ref={surfaceRef} data-composer-glass aria-hidden="true" className="composer-glass-material">
    {size.width > 0 && size.height > 0 && <LiquidGlass glassSize={size}
      embedded mode="bevel" displacementScale={24} backdropBlur={blurRadius} saturation={100} aberrationIntensity={4}
      elasticity={0} globalMousePos={STILL_POINTER} mouseOffset={STILL_POINTER} cornerRadius={size.radius} padding="0"
      style={{ position: 'absolute', left: '50%', top: '50%', width: size.width, height: size.height }}>
      <span className="composer-glass-material__tint" style={{ display: 'block', width: size.width, height: size.height }} />
    </LiquidGlass>}
  </div>;
}
