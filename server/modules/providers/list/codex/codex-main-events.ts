import { projectCodexItem, projectStoredCodexItem } from '@/modules/providers/list/codex/codex-item.projector.js';
import type { AnyRecord, NormalizedMessage, ProviderRuntimeContext, ProviderRuntimeWriter } from '@/shared/index.js';
import { createNormalizedMessage } from '@/shared/index.js';
import { notifySessionQuestion } from '@/modules/notifications/index.js';
import { asyncQuestionsService } from '@/modules/providers/services/async-questions.service.js';

import type { ThreadItem } from '../../../../../vendor/codex-app-server-protocol/v2/ThreadItem.js';

// Keep only a bounded UTF-8 prefix for commands lacking an authoritative final result.
const COMMAND_PREVIEW_BYTES = 64 * 1024;
const TRUNCATED = '\n… [output truncated]';

function appendPreview(preview: { text: string; bytes: number; truncated: boolean }, delta: string): string {
  if (preview.truncated) return '';
  const remaining = COMMAND_PREVIEW_BYTES - preview.bytes;
  const size = Buffer.byteLength(delta);
  if (size > remaining) {
    const bytes = Buffer.from(delta.slice(0, remaining));
    let end = Math.min(remaining, bytes.length);
    while (end > 0 && (bytes[end] & 0xc0) === 0x80) end--;
    delta = bytes.toString('utf8', 0, end) + TRUNCATED;
    preview.truncated = true;
  }
  preview.bytes += Buffer.byteLength(delta);
  preview.text += delta;
  return delta;
}

/** Main Codex runtime maps app-server items into existing transcript rows with stable native IDs. */
export function createCodexMainEvents(sessionId: string, threadId: string, writer: ProviderRuntimeWriter, context: ProviderRuntimeContext, questionOrigin?: { targetThreadId: string; sourceTurnId: string }) {
  const historyVersion = context.historyVersion ?? 0;
  const send = (message: NormalizedMessage) => writer.send({ ...message, historyVersion });
  const items = new Map<string, AnyRecord>();
  let currentTurnId = '';
  const commands = new Map<string, { text: string; bytes: number; truncated: boolean }>();
  const reasoningSections = new Map<string, string>();
  const primaryInputs = new Map<string, string>();
  const emit = (item: AnyRecord, itemPhase?: 'started' | 'completed') => {
    if (item.type === 'commandExecution') {
      const previous = commands.get(item.id);
      const preview = { text: '', bytes: 0, truncated: false };
      if (item.aggregatedOutput != null) appendPreview(preview, item.aggregatedOutput);
      const result = item.aggregatedOutput == null && previous ? previous : preview;
      item = { ...item, aggregatedOutput: result.text };
      if (itemPhase === 'completed') commands.delete(item.id);
      else commands.set(item.id, result);
    }
    if (itemPhase === 'completed') {
      items.delete(item.id);
      reasoningSections.delete(item.id);
    } else if (item.type === 'fileChange') items.set(item.id, item);
    if (item.type === 'userMessage') {
      if (!primaryInputs.has(currentTurnId)) primaryInputs.set(currentTurnId, item.id);
      const text = (item.content ?? []).filter((part: AnyRecord) => part.type === 'text').map((part: AnyRecord) => part.text).join('\n');
      asyncQuestionsService.observeReply(sessionId, text, questionOrigin?.sourceTurnId ?? currentTurnId, historyVersion);
    }
    const projectionContext = {
      sessionId, threadId, turnId: currentTurnId, itemPhase, primaryInput: primaryInputs.get(currentTurnId) === item.id,
    };
    if (item.type === 'imageView') {
      // Anchor the row synchronously so a fast following text/turn cannot
      // overtake disk I/O. The archived image updates this same native ID.
      for (const message of projectCodexItem(item as ThreadItem, projectionContext)) send(message);
      // Freeze the source turn before asynchronous disk I/O. Stable native IDs
      // let started/completed observations update the same transcript row.
      void projectStoredCodexItem(item as ThreadItem, projectionContext).then(rows => rows.forEach(send))
        .catch(error => console.error('[CodexImages] Preview projection failed', error));
    } else {
      for (const message of projectCodexItem(item as ThreadItem, projectionContext)) send(message);
    }
    if (item.type === 'agentMessage' && item.delivery === 'async' && Array.isArray(item.questions) && item.questions.length) {
      const questionMessage = asyncQuestionsService.record(sessionId, questionOrigin?.targetThreadId ?? threadId, item.id, item.questions, questionOrigin?.sourceTurnId ?? currentTurnId, historyVersion);
      if (questionMessage) notifySessionQuestion(writer.userId, questionMessage);
      // Run writers retain background viewers. Only the scoped subscription
      // channel may carry question state, including a previously saved answer.
      if (questionMessage) asyncQuestionsService.publish(questionMessage);
    }
  };
  const fragment = (id: string, kind: NormalizedMessage['kind'], content: string) => {
    if (!content) return;
    send(createNormalizedMessage({
      provider: 'codex', sessionId, threadId, turnId: currentTurnId, nativeItemId: id, kind, content, itemDelta: true,
      id: kind === 'tool_result' ? `${id}_result` : id,
      ...(kind === 'tool_result' ? { toolId: id, isError: false } : {}),
      ...(kind === 'tool_use' ? { toolId: id, toolName: 'ExitPlanMode' } : {}),
      ...(kind === 'text' ? { role: 'assistant' } : {}),
    }));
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
        fragment(params.itemId, method === 'item/plan/delta' ? 'tool_use' : 'text', params.delta);
      } else if (method === 'item/commandExecution/outputDelta') {
        const preview = commands.get(params.itemId);
        if (preview) fragment(params.itemId, 'tool_result', appendPreview(preview, params.delta));
      } else if (method === 'item/fileChange/patchUpdated') {
        const previous = items.get(params.itemId) ?? { type: 'fileChange', id: params.itemId, status: 'inProgress' };
        emit({ ...previous, changes: params.changes });
      } else if (method === 'item/reasoning/summaryTextDelta' || method === 'item/reasoning/textDelta') {
        const section = method + ':' + (params.summaryIndex ?? params.contentIndex ?? 0);
        const previous = reasoningSections.get(params.itemId);
        reasoningSections.set(params.itemId, section);
        fragment(params.itemId, 'thinking', (previous && previous !== section ? '\n' : '') + params.delta);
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
