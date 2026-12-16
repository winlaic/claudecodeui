import { asyncQuestionsService } from '@/modules/providers/services/async-questions.service.js';
import { providerRegistry } from '@/modules/providers/provider.registry.js';

/** Provider routes include this lightweight global question snapshot alongside running sessions, including idle sessions with durable questions. */
export function getPendingQuestionSessionIds(runningSessionIds: readonly string[]): string[] {
  const pending = new Set(asyncQuestionsService.listPending().map(question => question.sessionId));
  for (const provider of providerRegistry.listProviders()) {
    for (const sessionId of runningSessionIds) {
      const requests = provider.runtime.permissions?.listPending(sessionId) ?? [];
      // These are the runtime's two answer panels; ordinary tool approvals do not represent pending questions.
      if (requests.some(request => {
        const toolName = (request as { toolName?: unknown } | null)?.toolName;
        return toolName === 'AskUserQuestion' || toolName === 'McpElicitation';
      })) pending.add(sessionId);
    }
  }
  return [...pending].sort();
}
