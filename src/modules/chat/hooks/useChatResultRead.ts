import { useCallback, useLayoutEffect } from 'react';

import { useOptionalSessionNotificationActions } from '@/modules/session-notifications';
import type { LLMProvider, TranscriptScrollController } from '@/shared/types';

/** ChatInterface binds read receipts to the open transcript and its composer, outside workspace navigation. */
export function useChatResultRead(
  controller: TranscriptScrollController, projectId: string | undefined, sessionId: string | null, provider: LLMProvider,
) {
  const readResults = useOptionalSessionNotificationActions()?.readResults;
  const read = useCallback(() => {
    if (sessionId && !document.hidden) readResults?.(sessionId, provider);
  }, [sessionId, provider, readResults]);

  useLayoutEffect(() => {
    if (!controller || !sessionId || !readResults) return;
    return controller.onResumeFollowing(key => {
      if (key === `${projectId}:${sessionId}`) read();
    });
  }, [controller, projectId, sessionId, read, readResults]);

  // Capture the state before wheel/touch input can detach the transcript from the bottom.
  return useCallback(() => {
    if (sessionId && readResults && controller.isFollowing()) read();
  }, [sessionId, readResults, controller, read]);
}
