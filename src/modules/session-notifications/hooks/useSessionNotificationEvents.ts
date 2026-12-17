import { useEffect, useLayoutEffect, useRef } from 'react';

import { api } from '@/shared/api';
import { getSessionTitle } from '@/shared/utils';
import type { LLMProvider, Project, ServerEvent, SessionNotificationNotice, SubscribeServerEvents } from '@/shared/types';

/** Resolves live events without depending on which chat is mounted or replaying historical completion rows. */
export function useSessionNotificationEvents(subscribe: SubscribeServerEvents, projects: Project[], onNotice: (notice: SessionNotificationNotice) => void, shouldNotify: (event: SessionNotificationNotice['event']) => boolean | Promise<boolean>) {
  // Socket callbacks need the current project names without re-subscribing on every sidebar delta.
  const latest = useRef({ projects, onNotice, shouldNotify });
  useLayoutEffect(() => { latest.current = { projects, onNotice, shouldNotify }; }, [projects, onNotice, shouldNotify]);
  // Stable event identities suppress replay/updated question records, while distinct runs remain distinct.
  const seen = useRef(new Set<string>());
  useEffect(() => {
    let active = true;
    const receive = (event: ServerEvent) => {
      const question = event.questionMessage as { messageId?: string; status?: string } | undefined;
      let id: string | undefined;
      let kind: SessionNotificationNotice['event'];
      if (event.kind === 'session_completed' && typeof event.notificationId === 'string') {
        id = event.notificationId; kind = 'finished';
      } else if (event.kind === 'session_questioned' && typeof event.notificationId === 'string') {
        id = event.notificationId; kind = 'question';
      } else if (event.kind === 'async_question' && question?.status === 'pending' && question.messageId) {
        id = `question:${event.sessionId}:${question.messageId}`; kind = 'question';
      } else if (event.kind === 'permission_request' && typeof event.requestId === 'string') {
        id = `permission:${event.sessionId}:${event.requestId}`; kind = 'question';
      } else return;
      const sessionId = event.sessionId;
      if (!sessionId || seen.current.has(id)) return;
      seen.current.add(id);
      if (seen.current.size > 512) seen.current.delete(seen.current.values().next().value!);
      void (async () => {
        const enabled = await latest.current.shouldNotify(kind);
        if (!active || !enabled) return;
        let project = latest.current.projects.find(item => item.sessions?.some(session => session.id === sessionId));
        let session = project?.sessions?.find(item => item.id === sessionId);
        let resolvedId = sessionId;
        let provider = session?.provider ?? session?.__provider ?? event.provider as LLMProvider | undefined;
        if (!session) {
          try {
            const response = await api.sessionDetails(sessionId);
            if (response.ok) {
              const { data } = await response.json() as { data?: { sessionId: string; summary?: string; provider?: LLMProvider; project?: Project } };
              if (data) { resolvedId = data.sessionId; session = { id: data.sessionId, summary: data.summary }; project = data.project; provider = data.provider; }
            }
          } catch { /* Missing metadata uses neutral labels, never a guessed project. */ }
        }
        if (active) latest.current.onNotice({
          id, event: kind, sessionId: resolvedId, provider,
          projectName: project?.displayName || 'CloudCLI',
          sessionName: getSessionTitle({ ...session, id: resolvedId, __provider: provider }).replace(/\s+/g, ' ').trim(),
        });
      })();
    };
    const stop = subscribe(receive);
    return () => { active = false; stop(); };
  }, [subscribe]);
}
