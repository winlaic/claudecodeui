import { useRef } from 'react';
import type { RefObject } from 'react';

import { useLiquidPointerLight } from '@/shared/hooks/useLiquidPointerLight';
import '@/shared/ui/liquidPointerLight.css';

/** Shared Button and LiquidGlassSurface provide chat, sidebar and workspace controls with visible native pointer feedback. */
export function LiquidPointerLight({ anchorRef }: { anchorRef?: RefObject<HTMLElement | null> }) {
  const lightRef = useRef<HTMLSpanElement>(null);
  // The supplied anchor is the surface's direct native-host child; standalone buttons use this light itself.
  useLiquidPointerLight(lightRef, anchorRef ?? lightRef);
  return <span ref={lightRef} data-liquid-pointer-light aria-hidden="true" className="liquid-pointer-light">
    <span className="liquid-pointer-light__hover" />
    <span className="liquid-pointer-light__press" />
  </span>;
}
