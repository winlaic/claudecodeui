import { createContext } from 'react';
import type { RefObject } from 'react';

/** Native workspace bounds provide one mouse area for glass controls' proximity effects. */
export const LiquidGlassInteractionContext = createContext<RefObject<HTMLElement | null> | null>(null);
