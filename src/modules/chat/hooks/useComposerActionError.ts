import { useCallback, useState } from 'react';

import { useTranscriptViewScope } from '@/modules/chat/hooks/useTranscriptViewScope';
import type { ComposerOperationError } from '@/shared/types';

/** ChatInterface reports failed history/fork HTTP actions even when no durable receipt reached the server. */
export function useComposerActionError(scope: string) {
  const { capture } = useTranscriptViewScope(null, scope, true);
  // A request can fail before there is a receipt; keep that error scoped to the view that initiated it.
  const [failure, setFailure] = useState<{ scope: string; issue: ComposerOperationError } | null>(null);
  const begin = useCallback(() => {
    const ownsView = capture();
    setFailure(null);
    return (title: string, error: unknown) => {
      if (ownsView()) setFailure({ scope, issue: { id: crypto.randomUUID(), title, message: error instanceof Error ? error.message : String(error) } });
    };
  }, [capture, scope]);
  const dismiss = useCallback(() => setFailure((previous) => previous?.scope === scope ? null : previous), [scope]);
  return { begin, dismiss, error: failure?.scope === scope ? failure.issue : undefined };
}
