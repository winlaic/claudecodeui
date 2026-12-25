import { useSyncExternalStore } from 'react';

import { getLiquidGlassDeviceGroup } from '@/shared/utils';

const INPUT_QUERIES = ['(pointer: coarse)', '(hover: hover)'] as const;

function subscribe(onChange: () => void) {
  const queries = INPUT_QUERIES.map(query => window.matchMedia(query));
  queries.forEach(query => query.addEventListener('change', onChange));
  return () => queries.forEach(query => query.removeEventListener('change', onChange));
}

/** Tracks touch-first primary input changes for responsive workspace chrome and glass defaults. */
export function useLiquidGlassDeviceGroup(): 'desktop' | 'mobile' {
  return useSyncExternalStore(
    subscribe,
    () => getLiquidGlassDeviceGroup(),
    () => 'desktop',
  );
}
