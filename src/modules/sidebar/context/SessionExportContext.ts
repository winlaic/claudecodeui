import { createContext } from 'react';

import type { SessionExportTarget } from '@/shared/types';

// Both sidebar lists send their row identity to the one export panel outside the scrolling list.
export const SessionExportContext = createContext<((target: SessionExportTarget) => void) | null>(null);
