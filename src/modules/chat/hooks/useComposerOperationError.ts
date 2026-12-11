import { useContext, useEffect } from 'react';

import { ComposerErrorContext } from '@/modules/chat/context/ComposerErrorContext';
import type { ComposerOperationError } from '@/shared/types';

/** Chat operation observers publish only actionable failures to the native composer notice. */
export function useComposerOperationError(source: string, error: ComposerOperationError | null) {
  const report = useContext(ComposerErrorContext);
  if (!report) throw new Error('Session operation errors require the composer error host.');
  useEffect(() => {
    report(source, error);
  }, [source, error, report]);
  useEffect(() => () => { report(source, null); }, [source, report]);
}
