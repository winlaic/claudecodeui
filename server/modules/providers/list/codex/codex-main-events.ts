import { projectCodexItem } from '@/modules/providers/list/codex/codex-item.projector.js';
import type { AnyRecord, NormalizedMessage, ProviderRuntimeContext, ProviderRuntimeWriter } from '@/shared/index.js';
import { createNormalizedMessage } from '@/shared/index.js';
import { publishSessionQuestionNotification } from '@/modules/websocket/index.js';
import { asyncQuestionsService } from '@/modules/providers/services/async-questions.service.js';

import type { ThreadItem } from '../../../../../vendor/codex-app-server-protocol/v2/ThreadItem.js';

/** Main Codex runtime maps app-server items into existing transcript rows with stable native IDs. */
export function createCodexMainEvents(sessionId: string, threadId: string, writer: ProviderRuntimeWriter, context: ProviderRuntimeContext, questionOrigin?: { targetThreadId: string; sourceTurnId: string }) {
  const historyVersion = context.historyVersion ?? 0;
  const send = (message: NormalizedMessage) => writer.send({ ...message, historyVersion });
  const items = new Map<string, AnyRecord>();
  let currentTurnId = '';
  const primaryInputs = new Map<string, string>();
  const emit = (item: AnyRecord, itemPhase?: 'started' | 'completed') => {
    items.set(item.id, item);
    if (item.type === 'userMessage') {
      if (!primaryInputs.has(currentTurnId)) primaryInputs.set(currentTurnId, item.id);
      const text = (item.content ?? []).filter((part: AnyRecord) => part.type === 'text').map((part: AnyRecord) => part.text).join('\n');
      asyncQuestionsService.observeReply(sessionId, text, questionOrigin?.sourceTurnId ?? currentTurnId, historyVersion);
    }
    for (const message of projectCodexItem(item as ThreadItem, {
      sessionId, threadId, turnId: currentTurnId, itemPhase, primaryInput: primaryInputs.get(currentTurnId) === item.id,
    })) send(message);
    if (item.type === 'agentMessage' && item.delivery === 'async' && Array.isArray(item.questions) && item.questions.length) {
      const questionMessage = asyncQuestionsService.record(sessionId, questionOrigin?.targetThreadId ?? threadId, item.id, item.questions, questionOrigin?.sourceTurnId ?? currentTurnId, historyVersion);
      if (questionMessage) publishSessionQuestionNotification(questionMessage);
      if (questionMessage) send({ kind: 'async_question', id: 'question_' + item.id, sessionId, provider: 'codex', timestamp: questionMessage.createdAt, questionMessage });
    }
  };
  return {
    item: emit,
    /** A completed turn retains only items that can still receive background output. */
    retire() { for (const [id, item] of items) if (item.status !== 'inProgress') items.delete(id); },
    notification(method: string, params: AnyRecord) {
      if (typeof params.turnId === 'string') currentTurnId = params.turnId;
      if (method === 'turn/started' && typeof params.turn?.id === 'string') currentTurnId = params.turn.id;
      if (method === 'item/started' || method === 'item/completed') {
        if (params.item) emit(params.item, method === 'item/started' ? 'started' : 'completed');
      } else if (method === 'item/agentMessage/delta' || method === 'item/plan/delta') {
        const previous = items.get(params.itemId) ?? { type: method === 'item/plan/delta' ? 'plan' : 'agentMessage', id: params.itemId, text: '' };
        emit({ ...previous, text: (previous.text ?? '') + params.delta });
      } else if (method === 'item/commandExecution/outputDelta') {
        const previous = items.get(params.itemId);
        if (previous) emit({ ...previous, aggregatedOutput: (previous.aggregatedOutput ?? '') + params.delta });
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
        if (usage) send(createNormalizedMessage({ sessionId, provider: 'codex', kind: 'status', text: 'token_budget', tokenBudget: {
          used: usage.totalTokens, total: params.tokenUsage.modelContextWindow || 200000, inputTokens: usage.inputTokens, outputTokens: usage.outputTokens,
          breakdown: { input: usage.inputTokens, output: usage.outputTokens },
        } }));
      }
    },
  };
}
