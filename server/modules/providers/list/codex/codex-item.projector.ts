import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { CodexMessageProjector } from '@/modules/providers/list/codex/codex-message.projector.js';
import type { AnyRecord, NormalizedMessage } from '@/shared/index.js';
import { createNormalizedMessage, readCodexMemoryCitations, readCodexProposedPlan } from '@/shared/index.js';

import type { ThreadItem } from '../../../../../vendor/codex-app-server-protocol/v2/ThreadItem.js';

const messages = new CodexMessageProjector();

/** History and realtime readers share this pure native-item projection and stable identity policy. */
export function projectCodexItem(item: ThreadItem, context: {
  sessionId: string | null;
  threadId: string;
  turnId: string;
  timestamp?: string;
  primaryInput?: boolean;
  itemPhase?: 'started' | 'completed';
}): NormalizedMessage[] {
  const timestamp = context.timestamp ?? new Date(item.completedAtMs ?? item.startedAtMs ?? Date.now()).toISOString();
  const raw: AnyRecord = { ...item, uuid: item.id, itemId: item.id, timestamp };
  const metadata: AnyRecord = { itemType: item.type, itemId: item.id };
  switch (item.type) {
    case 'userMessage':
      raw.uuid = item.clientId || item.id;
      raw.type = 'user';
      raw.turnId = context.primaryInput ? context.turnId : undefined;
      raw.message = { role: 'user', content: item.content.filter((part) => part.type === 'text').map((part) => part.text).join('\n') };
      raw.images = item.content.flatMap<{ path?: string; data?: string }>((part) => part.type === 'localImage' ? [{ path: part.path }] : part.type === 'image' && 'url' in part ? [{ data: part.url }] : []);
      metadata.attachments = item.content.filter((part) => part.type !== 'text');
      break;
    case 'plan':
    case 'agentMessage': {
      const cited = readCodexMemoryCitations(item.text);
      const plan = readCodexProposedPlan(cited.text) ?? (item.type === 'plan' ? cited.text : null);
      if (plan !== null) {
        Object.assign(raw, { type: 'tool_use', toolName: 'ExitPlanMode', toolInput: { plan }, toolCallId: item.id });
      } else {
        raw.type = 'assistant';
        raw.message = { role: 'assistant', content: cited.text };
      }
      raw.memoryCitations = cited.memoryCitations;
      if (item.type === 'plan') break;
      if (item.memoryCitation?.entries.length) raw.memoryCitations = item.memoryCitation.entries.map((entry) => ({
        source: `${entry.path}:${entry.lineStart}-${entry.lineEnd}`, note: entry.note,
      }));
      metadata.delivery = item.delivery;
      metadata.questions = item.questions;
      metadata.phase = item.phase;
      metadata.memoryThreadIds = item.memoryCitation?.threadIds;
      break;
    }
    case 'reasoning':
      raw.type = 'thinking';
      raw.message = { content: [...item.summary, ...item.content].join('\n') };
      break;
    case 'commandExecution':
      raw.type = 'item';
      raw.itemType = 'command_execution';
      raw.output = item.aggregatedOutput;
      raw.status = item.status === 'inProgress' ? 'in_progress' : item.status;
      Object.assign(metadata, { processId: item.processId, durationMs: item.durationMs, pluginId: item.pluginId, cwd: item.cwd });
      break;
    case 'fileChange':
      raw.type = 'item';
      raw.itemType = 'file_change';
      raw.status = item.status === 'inProgress' ? 'in_progress' : item.status;
      break;
    case 'mcpToolCall':
      raw.type = 'item';
      raw.itemType = 'mcp_tool_call';
      raw.status = item.status === 'inProgress' ? 'in_progress' : item.status;
      Object.assign(metadata, { appContext: item.appContext, appUi: item.mcpAppUi, pluginId: item.pluginId,
        environmentId: item.environmentId, readOnlyHint: item.readOnlyHint, durationMs: item.durationMs });
      break;
    case 'dynamicToolCall':
      raw.type = 'item';
      raw.itemType = 'mcp_tool_call';
      raw.server = item.namespace;
      raw.result = item.contentItems;
      raw.error = item.success === false ? 'Tool execution failed' : null;
      raw.status = item.status === 'inProgress' ? 'in_progress' : item.status;
      break;
    case 'webSearch':
      raw.type = 'item';
      raw.itemType = 'web_search';
      raw.query = item.action && 'query' in item.action ? item.action.query : '';
      break;
    case 'subAgentActivity': {
      const id = item.agentThreadId;
      const name = item.agentPath?.split('/').filter(Boolean).at(-1);
      const toolId = `${item.id}_${id}`;
      return [createNormalizedMessage({
        id: toolId, sessionId: context.sessionId, provider: 'codex', timestamp,
        kind: 'tool_use', toolName: 'Task', toolId, toolInput: {},
        subagent: { id, action: item.kind, name, model: item.model ?? undefined,
          nativeHistory: { sourceThreadId: context.threadId, sourceTurnId: context.turnId, sourceItemId: item.id, childThreadId: id },
          status: item.kind === 'completed' ? 'completed' : item.kind === 'interrupted' ? 'stopped' : 'running' },
        turnId: context.turnId, threadId: context.threadId, nativeItemId: item.id, providerMetadata: metadata,
      })];
    }
    case 'collabAgentToolCall': {
      const agents = item.receiverThreadIds.map((id) => ({ id, state: item.agentsStates[id] }));
      return agents.map(({ id, state }) => createNormalizedMessage({
        id: `${item.id}_${id}`, sessionId: context.sessionId, provider: 'codex', timestamp,
        kind: 'tool_use', toolName: 'Task', toolId: `${item.id}_${id}`,
        toolInput: { description: item.prompt, prompt: item.prompt },
        subagent: { id, action: item.tool, nativeHistory: { sourceThreadId: context.threadId, sourceTurnId: context.turnId, sourceItemId: item.id, childThreadId: id }, description: item.prompt || undefined, model: item.model ?? undefined,
          status: state?.status === 'completed' ? 'completed' : state?.status === 'errored' ? 'failed' : state && ['interrupted', 'shutdown', 'notFound'].includes(state.status) ? 'stopped' : 'running' },
        turnId: context.turnId, threadId: context.threadId, nativeItemId: item.id, providerMetadata: metadata,
      }));
    }
    case 'imageView': {
      // A started view has no completed native record to fetch yet.
      if (context.itemPhase === 'started') return [];
      let imagePath = item.path;
      try { if (imagePath.startsWith('file:')) imagePath = fileURLToPath(imagePath); }
      catch { /* Preserve malformed native paths for the normal unavailable state. */ }
      return [createNormalizedMessage({ id: item.id, sessionId: context.sessionId, provider: 'codex', timestamp,
        kind: 'task_notification', notificationType: 'image_view', summary: 'Viewed image', status: 'completed',
        images: [{ path: imagePath, name: path.basename(imagePath), nativeSource: { turnId: context.turnId, itemId: item.id } }], turnId: context.turnId, threadId: context.threadId,
        nativeItemId: item.id, providerMetadata: metadata })];
    }
    case 'contextCompaction':
      return [createNormalizedMessage({ id: item.id, sessionId: context.sessionId, provider: 'codex', timestamp,
        kind: 'text', role: 'assistant', content: '', compact: { phase: context.itemPhase === 'started' ? 'running' : 'done' },
        turnId: context.turnId, threadId: context.threadId, nativeItemId: item.id, providerMetadata: metadata })];
    case 'enteredReviewMode':
    case 'exitedReviewMode':
      return [createNormalizedMessage({ id: item.id, sessionId: context.sessionId, provider: 'codex', timestamp,
        kind: 'task_notification', summary: item.type === 'enteredReviewMode' ? 'Review started' : 'Review completed',
        status: 'info', turnId: context.turnId, threadId: context.threadId, nativeItemId: item.id, providerMetadata: metadata })];
    case 'hookPrompt':
      // Hook input is internal model context, not a user-authored prompt.
      return [];
    default:
      return [createNormalizedMessage({ id: item.id, sessionId: context.sessionId, provider: 'codex', timestamp,
        kind: 'task_notification', summary: item.type, status: 'info', nativeItemId: item.id, providerMetadata: metadata,
        turnId: context.turnId, threadId: context.threadId })];
  }
  const projected = item.type === 'reasoning' || raw.type === 'tool_use' ? messages.normalizeHistoryEntry(raw, context.sessionId) : messages.normalizeMessage(raw, context.sessionId);
  return projected.map((message) => ({ ...message,
    ...(message.kind === 'tool_use' && !(item.type === 'commandExecution' && context.itemPhase) ? { toolResult: projected.find((row) => row.kind === 'tool_result' && row.toolId === message.toolId) } : {}),
    threadId: context.threadId, turnId: context.turnId,
    nativeItemId: item.id, providerMetadata: { ...message.providerMetadata, ...metadata },
    ...(item.type === 'agentMessage' ? { delivery: item.delivery } : {}) }));
}
