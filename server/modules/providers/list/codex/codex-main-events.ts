import type { AnyRecord, ProviderRuntimeContext, ProviderRuntimeWriter } from '@/shared/index.js';
import { createNormalizedMessage } from '@/shared/index.js';
import { asyncQuestionsService } from '@/modules/providers/services/async-questions.service.js';

const COMMAND_PREVIEW_LENGTH = 16 * 1024;
const COMMAND_PREVIEW_INTERVAL_MS = 80;

/** Main Codex runtime maps app-server items into existing transcript rows with stable native IDs. */
export function createCodexMainEvents(sessionId: string, threadId: string, writer: ProviderRuntimeWriter, context: ProviderRuntimeContext, onError?: (error: Error) => void) {
  const items = new Map<string, AnyRecord>();
  // Keep the wire format self-contained for reconnects. A rolling preview
  // bounds repeated work, and chunks preserve a fallback for missing finals.
  const commands = new Map<string, { chunks: string[]; tail: string; timer?: ReturnType<typeof setTimeout> }>();
  const emit = (item: AnyRecord) => {
    items.set(item.id, item);
    if (item.type === 'agentMessage' || item.type === 'reasoning' || item.type === 'plan') {
      const content = item.type === 'reasoning' ? [...(item.summary ?? []), ...(item.content ?? [])].join('\n') : item.text || '';
      const raw = item.type === 'reasoning'
        ? { uuid: item.id, type: 'thinking', message: { role: 'assistant', content } }
        : { type: 'item', itemType: 'agent_message', itemId: item.id, message: { content } };
      for (const message of context.normalizeMessage(raw, sessionId)) writer.send(message);
      if (item.type === 'agentMessage' && item.delivery === 'async' && Array.isArray(item.questions) && item.questions.length) {
        const questionMessage = asyncQuestionsService.record(sessionId, threadId, item.id, item.questions);
        if (questionMessage) writer.send({ kind: 'async_question', id: `question_${item.id}`, sessionId, provider: 'codex', timestamp: questionMessage.createdAt, questionMessage });
      }
      return;
    }
    if (item.type === 'userMessage') {
      // Ordinary prompts also need receipts: their optimistic row may fall
      // outside a bounded history page before indexing catches up.
      const content = (item.content ?? []).filter((part: AnyRecord) => part.type === 'text').map((part: AnyRecord) => part.text).join('\n');
      const images = (item.content ?? []).flatMap((part: AnyRecord) => part.type === 'localImage' ? [{ path: part.path }] : part.type === 'image' && typeof part.url === 'string' ? [{ data: part.url }] : []);
      const id = typeof item.clientId === 'string' && item.clientId ? item.clientId : item.id;
      asyncQuestionsService.observeReply(sessionId, content);
      for (const message of context.normalizeMessage({ uuid: id, type: 'user', message: { role: 'user', content }, images }, sessionId)) writer.send(message);
      return;
    }
    const types: Record<string, string> = {
      commandExecution: 'command_execution', fileChange: 'file_change', mcpToolCall: 'mcp_tool_call', webSearch: 'web_search',
    };
    if (types[item.type]) {
      const raw = { ...item, type: 'item', itemType: types[item.type], itemId: item.id, output: item.aggregatedOutput,
        exitCode: item.exitCode, status: item.status === 'inProgress' ? 'in_progress' : item.status,
        changes: item.changes?.map((change: AnyRecord) => ({ ...change, kind: typeof change.kind === 'object' ? change.kind.type : change.kind })),
        query: item.action?.query || item.query,
      };
      for (const message of context.normalizeMessage(raw, sessionId)) writer.send(message);
      return;
    }
    if (item.type === 'contextCompaction') writer.send(createNormalizedMessage({ id: item.id, sessionId, provider: 'codex', kind: 'task_notification', summary: 'Context compacted', status: 'info' }));
  };
  return {
    item: emit,
    dispose() {
      for (const command of commands.values()) clearTimeout(command.timer);
      commands.clear();
      items.clear();
    },
    notification(method: string, params: AnyRecord) {
      if (method === 'item/started' || method === 'item/completed') {
        const item = params.item;
        if (!item) return;
        if (method === 'item/completed') {
          const command = commands.get(item.id);
          if (command) {
            clearTimeout(command.timer);
            commands.delete(item.id);
          }
          emit(command && !item.aggregatedOutput ? { ...item, aggregatedOutput: command.chunks.join('') } : item);
          if (item.status !== 'inProgress') items.delete(item.id);
        } else {
          emit(item);
        }
      } else if (method === 'item/agentMessage/delta' || method === 'item/plan/delta') {
        const previous = items.get(params.itemId) ?? { type: method === 'item/plan/delta' ? 'plan' : 'agentMessage', id: params.itemId, text: '' };
        emit({ ...previous, text: (previous.text ?? '') + params.delta });
      } else if (method === 'item/commandExecution/outputDelta') {
        const previous = items.get(params.itemId);
        if (previous?.type !== 'commandExecution' || !params.delta) return;
        let command = commands.get(params.itemId);
        if (!command) {
          const initial = previous.aggregatedOutput ?? '';
          command = { chunks: [initial], tail: initial };
          commands.set(params.itemId, command);
        }
        command.chunks.push(params.delta);
        command.tail = (command.tail + params.delta).slice(-COMMAND_PREVIEW_LENGTH);
        if (!command.timer) {
          const pending = command;
          pending.timer = setTimeout(() => {
            pending.timer = undefined;
            const tail = pending.tail.replace(/^[\uDC00-\uDFFF]/, '');
            try {
              emit({ ...previous, aggregatedOutput: tail });
            } catch (error) {
              if (!onError) throw error;
              onError(error instanceof Error ? error : new Error(String(error)));
            }
          }, COMMAND_PREVIEW_INTERVAL_MS);
        }
      } else if (method === 'item/fileChange/patchUpdated') {
        const previous = items.get(params.itemId) ?? { type: 'fileChange', id: params.itemId, status: 'inProgress' };
        emit({ ...previous, changes: params.changes });
      } else if (method === 'item/reasoning/summaryTextDelta' || method === 'item/reasoning/textDelta') {
        const previous = items.get(params.itemId) ?? { type: 'reasoning', id: params.itemId, summary: [], content: [] };
        const field = method.includes('summary') ? 'summary' : 'content';
        const index = params.summaryIndex ?? params.contentIndex ?? 0;
        const parts = [...(previous[field] ?? [])];
        parts[index] = (parts[index] ?? '') + params.delta;
        emit({ ...previous, [field]: parts });
      } else if (method === 'turn/plan/updated') {
        for (const message of context.normalizeMessage({ type: 'item', itemType: 'todo_list', itemId: `plan_${params.turnId}`, items: params.plan?.map((step: AnyRecord) => ({ text: step.step, completed: step.status === 'completed' })) }, sessionId)) writer.send(message);
      } else if (method === 'thread/tokenUsage/updated') {
        const usage = params.tokenUsage?.total;
        if (usage) writer.send(createNormalizedMessage({ sessionId, provider: 'codex', kind: 'status', text: 'token_budget', tokenBudget: {
          used: usage.totalTokens, total: params.tokenUsage.modelContextWindow || 200000, inputTokens: usage.inputTokens, outputTokens: usage.outputTokens,
          breakdown: { input: usage.inputTokens, output: usage.outputTokens },
        } }));
      }
    },
  };
}
