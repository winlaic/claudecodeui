import { lazy } from 'react';
import type { ComponentProps } from 'react';

import { ModuleLoadingBoundary } from '@/shared/ui';

const TerminalShell = lazy(() => import('@/modules/shell/Shell'));

/** Standalone Shell and Task Master defer xterm until an actual terminal is opened. */
export function ShellLoader(props: ComponentProps<typeof TerminalShell>) {
  return <ModuleLoadingBoundary><TerminalShell {...props} /></ModuleLoadingBoundary>;
}
