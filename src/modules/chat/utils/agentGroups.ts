import type { ChatMessage } from '@/shared/types';
import { readBackgroundTaskStatus } from '@/modules/chat/utils/backgroundTasks';

/** The chat projection folds wait, completion and follow-up events without mutating cached rows. */
export function mergeAgentUpdates(messages: ChatMessage[]) {
  if (!messages.some(message => message.subagent?.nativeHistory)) return messages;
  const positions = new Map<string, number>();
  const result: ChatMessage[] = [];
  for (const message of messages) {
    const agent = message.subagent;
    const anchor = agent?.nativeHistory;
    if (!anchor || !agent) { result.push(message); continue; }
    const key = JSON.stringify([anchor.sourceThreadId, anchor.sourceTurnId, anchor.childThreadId]);
    const position = positions.get(key);
    if (position === undefined) {
      positions.set(key, result.length);
      result.push(message);
      continue;
    }

    const first = result[position];
    const previous = first.subagent!;
    const status = readBackgroundTaskStatus(message) ?? agent.status;
    const priorStatus = readBackgroundTaskStatus(first) ?? previous.status;
    const assigned = ['followupTask', 'resumeAgent', 'sendInput'].includes(agent.action ?? '');
    // Waiting on a finished child can report a transient running state. Keep its outcome.
    const preserve = !assigned && priorStatus !== 'running' &&
      (status === 'running' || agent.action === 'closeAgent' || (agent.action === 'completed' && priorStatus === 'failed'));
    result[position] = {
      ...first,
      taskStatus: assigned ? message.taskStatus : message.taskStatus ?? first.taskStatus,
      subagent: { ...previous, name: previous.name ?? agent.name, model: previous.model ?? agent.model,
        description: previous.description || agent.description, status: preserve ? priorStatus : status },
      toolInput: previous.description ? first.toolInput : message.toolInput,
      subagentActivity: message.subagentActivity?.length
        ? [...(first.subagentActivity ?? []), ...message.subagentActivity] : first.subagentActivity,
    };
  }
  return result;
}

/** ChatMessagesPane groups only visible rows so paged history cannot hide an entire team offscreen. */
export function groupTurnAgents(messages: ChatMessage[]) {
  const groups = new Map<string, ChatMessage[]>();
  const result: ChatMessage[] = [];
  for (const message of messages) {
    const anchor = message.subagent?.nativeHistory;
    if (!anchor) { result.push(message); continue; }
    const key = JSON.stringify([anchor.sourceThreadId, anchor.sourceTurnId]);
    const group = groups.get(key);
    if (group) group.push(message);
    else {
      const agentGroup = [message];
      groups.set(key, agentGroup);
      result.push({ ...message, agentGroup });
    }
  }
  return result;
}
