import path from 'node:path';

import type { AnyRecord, NormalizedMessage } from '@/shared/index.js';
import { parseFilesInputTag, createNormalizedMessage, generateMessageId, formatQuestionReply, parseQuestionReplyEnvelope, readObjectRecord, readCodexMemoryCitations, readCodexProposedPlan, unifiedDiffToTexts, createCodexFileChangeInput } from '@/shared/index.js';
import { readNonEmptyString } from '@/shared/utils.js';


const PROVIDER = 'codex';
/** Codex history and runtime consumers use this pure normalized-message projector. */
export class CodexMessageProjector {


  /**
   * Normalizes a persisted Codex JSONL entry.
   *
   * Live Codex transport events are transformed before they reach normalizeMessage(),
   * while history entries already use the compact message/tool shape produced
   * by getCodexSessionMessages().
   */
  normalizeHistoryEntry(raw: AnyRecord, sessionId: string | null): NormalizedMessage[] {
    const ts = raw.timestamp || new Date().toISOString();
    const baseId = raw.uuid || generateMessageId('codex');

    if (raw.type === 'status_note' && typeof raw.content === 'string') {
      // A recorded compaction is the same semantic event as the native live
      // boundary, rather than a generic background task update.
      if (raw.compact) {
        return [createNormalizedMessage({
          id: baseId, sessionId, timestamp: ts, provider: PROVIDER,
          kind: 'text', role: 'assistant', content: '', compact: raw.compact,
        })];
      }
      return [createNormalizedMessage({
        id: baseId,
        sessionId,
        timestamp: ts,
        provider: PROVIDER,
        kind: 'task_notification',
        summary: raw.content,
        status: 'info',
      })];
    }

    if (raw.type === 'thinking' || raw.isReasoning) {
      const thinkingContent = typeof raw.message?.content === 'string' ? raw.message.content : '';
      if (!thinkingContent.trim()) {
        return [];
      }
      return [createNormalizedMessage({
        id: baseId,
        sessionId,
        timestamp: ts,
        provider: PROVIDER,
        kind: 'thinking',
        content: thinkingContent,
        turnId: raw.turnId, nativeItemId: raw.uuid,
      })];
    }

    if (raw.message?.role === 'user') {
      const content = typeof raw.message.content === 'string'
        ? raw.message.content
        : Array.isArray(raw.message.content)
          ? raw.message.content
            .map((part: string | AnyRecord) => typeof part === 'string' ? part : part?.text || '')
            .filter(Boolean)
            .join('\n')
          : String(raw.message.content || '');
      const parsedFiles = parseFilesInputTag(content);
      const questionReplies = parseQuestionReplyEnvelope(parsedFiles.text);
      const rawImages = Array.isArray(raw.images) && raw.images.length > 0 ? raw.images : undefined;
      const files = parsedFiles.attachments.length > 0 ? parsedFiles.attachments : undefined;
      if (!parsedFiles.text.trim() && !rawImages && !files) {
        return [];
      }
      return [createNormalizedMessage({
        id: baseId,
        sessionId,
        timestamp: ts,
        provider: PROVIDER,
        kind: 'text',
        role: 'user',
        content: formatQuestionReply(parsedFiles.text),
        images: rawImages,
        files,
        ...(questionReplies ? { providerMetadata: { questionReplies } } : {}),
        // The enclosing turn, when the reader could name one. `baseId` is not
        // usable for this: Codex rows carry no id, so it is synthesized per
        // read and would address a different message every time.
        transcriptAnchorId: readNonEmptyString(raw.turnId),
      })];
    }

    if (raw.message?.role === 'assistant') {
      const content = typeof raw.message.content === 'string'
        ? raw.message.content
        : Array.isArray(raw.message.content)
          ? raw.message.content
            .map((part: string | AnyRecord) => typeof part === 'string' ? part : part?.text || '')
            .filter(Boolean)
            .join('\n')
          : '';
      if (!content.trim()) {
        return [];
      }
      return [createNormalizedMessage({
        id: baseId,
        sessionId,
        timestamp: ts,
        provider: PROVIDER,
        kind: 'text',
        role: 'assistant',
        content,
        memoryCitations: raw.memoryCitations,
      })];
    }

    if (raw.type === 'tool_use' || raw.toolName) {
      return [createNormalizedMessage({
        id: baseId,
        sessionId,
        timestamp: ts,
        provider: PROVIDER,
        kind: 'tool_use',
        toolName: raw.toolName || 'Unknown',
        toolInput: raw.toolInput,
        toolId: raw.toolCallId || baseId,
        subagentTools: raw.subagentTools,
        subagent: raw.subagent,
        memoryCitations: raw.memoryCitations,
      })];
    }

    if (raw.type === 'tool_result') {
      return [createNormalizedMessage({
        id: baseId,
        sessionId,
        timestamp: ts,
        provider: PROVIDER,
        kind: 'tool_result',
        toolId: raw.toolCallId || '',
        content: raw.output || '',
        isError: Boolean(raw.isError),
      })];
    }

    return [];
  }

  /**
   * Normalizes either a Codex history entry or a transformed live SDK event.
   */
  normalizeMessage(rawMessage: unknown, sessionId: string | null): NormalizedMessage[] {
    const raw = readObjectRecord(rawMessage);
    if (!raw) {
      return [];
    }

    if (raw.message?.role) {
      return this.normalizeHistoryEntry(raw, sessionId);
    }

    const ts = raw.timestamp || new Date().toISOString();
    const baseId = raw.uuid || generateMessageId('codex');

    if (raw.type === 'item') {
      // Live items carry a stable SDK id, so an in-progress row and its later
      // completion collapse onto the same transcript entry instead of stacking.
      const itemId = readNonEmptyString(raw.itemId as string | undefined) ?? baseId;

      switch (raw.itemType) {
        case 'agent_message': {
          const cited = readCodexMemoryCitations(String(raw.message?.content || ''));
          const text = cited.text;
          const proposedPlan = readCodexProposedPlan(text);
          if (proposedPlan) {
            // Same unification as history: a proposed plan is a plan card, not
            // an assistant paragraph that happens to start with a tag.
            return [createNormalizedMessage({
              id: itemId,
              sessionId,
              timestamp: ts,
              provider: PROVIDER,
              kind: 'tool_use',
              toolName: 'ExitPlanMode',
              toolInput: { plan: proposedPlan },
              toolId: itemId,
              memoryCitations: cited.memoryCitations,
            })];
          }
          return [createNormalizedMessage({
            id: itemId,
            sessionId,
            timestamp: ts,
            provider: PROVIDER,
            kind: 'text',
            role: 'assistant',
            content: text,
            memoryCitations: cited.memoryCitations,
          })];
        }
        case 'reasoning':
          return [createNormalizedMessage({
            id: itemId,
            sessionId,
            timestamp: ts,
            provider: PROVIDER,
            kind: 'thinking',
            content: raw.message?.content || '',
          })];
        case 'command_execution': {
          const toolUse = createNormalizedMessage({
            id: itemId,
            sessionId,
            timestamp: ts,
            provider: PROVIDER,
            kind: 'tool_use',
            toolName: 'Bash',
            toolInput: { command: raw.command },
            toolId: itemId,
            status: raw.status,
          });
          const partialOutput = typeof raw.output === 'string' ? raw.output : '';
          if (raw.status === 'in_progress' && !partialOutput) {
            return [toolUse];
          }
          // The SDK reports a command's output on the item itself; the UI reads
          // tool output from a paired result, so one is emitted here. Emitting
          // it while the command is still running is what lets its output
          // stream into the row instead of appearing only at the end.
          return [toolUse, createNormalizedMessage({
            id: `${itemId}_result`,
            sessionId,
            timestamp: ts,
            provider: PROVIDER,
            kind: 'tool_result',
            toolId: itemId,
            content: partialOutput,
            isError: raw.status === 'failed' || (typeof raw.exitCode === 'number' && raw.exitCode !== 0),
          })];
        }
        case 'file_change': {
          // One row per file so each change gets the same diff view as an Edit.
          const changes = Array.isArray(raw.changes) ? raw.changes : [];
          return changes.flatMap((change: AnyRecord, index: number) => {
            const changeType = typeof change?.kind === 'object' ? change.kind.type : change?.kind;
            // Native add/delete items carry whole-file content; only updates
            // carry unified hunks. Preserve literal prefixes and final newlines.
            const diff = typeof change?.diff === 'string' ? change.diff : '';
            const { oldText, newText } = changeType === 'add' ? { oldText: '', newText: diff }
              : changeType === 'delete' ? { oldText: diff, newText: '' }
                : unifiedDiffToTexts(diff);
            const toolUse = createNormalizedMessage({
              id: `${itemId}_${index}`,
              sessionId,
              timestamp: ts,
              provider: PROVIDER,
              kind: 'tool_use',
              toolName: changeType === 'add' ? 'Write' : 'Edit',
              toolInput: createCodexFileChangeInput(change?.path, changeType, oldText, newText),
              toolId: `${itemId}_${index}`,
              status: raw.status,
            });
            if (raw.status === 'in_progress') return [toolUse];
            return [toolUse, createNormalizedMessage({
              id: `${itemId}_${index}_result`, sessionId, timestamp: ts, provider: PROVIDER,
              kind: 'tool_result', toolId: `${itemId}_${index}`, content: raw.output || '',
              isError: raw.status === 'failed' || raw.status === 'declined',
            })];
          });
        }
        case 'mcp_tool_call': {
          const toolName = raw.server ? `mcp__${String(raw.server)}__${String(raw.tool ?? 'tool')}` : String(raw.tool || 'MCP');
          const toolUse = createNormalizedMessage({
            id: itemId,
            sessionId,
            timestamp: ts,
            provider: PROVIDER,
            kind: 'tool_use',
            toolName,
            toolInput: raw.arguments,
            toolId: itemId,
            status: raw.status,
          });
          if (raw.status === 'in_progress') {
            return [toolUse];
          }
          return [toolUse, createNormalizedMessage({
            id: `${itemId}_result`,
            sessionId,
            timestamp: ts,
            provider: PROVIDER,
            kind: 'tool_result',
            toolId: itemId,
            content: raw.error
              ? String((raw.error as AnyRecord)?.message ?? raw.error)
              : JSON.stringify(raw.result ?? ''),
            isError: Boolean(raw.error) || raw.status === 'failed',
          })];
        }
        case 'web_search':
          return [createNormalizedMessage({
            id: itemId,
            sessionId,
            timestamp: ts,
            provider: PROVIDER,
            kind: 'tool_use',
            toolName: 'WebSearch',
            toolInput: { query: raw.query },
            toolId: itemId,
          })];
        case 'todo_list':
          // Codex's live plan uses `{text, completed}`; Claude's TodoWrite uses
          // `{content, status}`. Normalizing here means one renderer, not two.
          return [createNormalizedMessage({
            id: itemId,
            sessionId,
            timestamp: ts,
            provider: PROVIDER,
            kind: 'tool_use',
            toolName: 'TodoWrite',
            toolInput: {
              todos: (Array.isArray(raw.items) ? raw.items : []).map((item: AnyRecord) => ({
                content: String(item?.text ?? ''),
                status: item?.completed ? 'completed' : 'pending',
              })),
            },
            toolId: itemId,
          })];
        case 'error':
          return [createNormalizedMessage({
            id: itemId,
            sessionId,
            timestamp: ts,
            provider: PROVIDER,
            kind: 'error',
            content: raw.message?.content || 'Unknown error',
          })];
        default:
          return [createNormalizedMessage({
            id: itemId,
            sessionId,
            timestamp: ts,
            provider: PROVIDER,
            kind: 'tool_use',
            toolName: raw.itemType || 'Unknown',
            toolInput: raw.item || raw,
            toolId: itemId,
          })];
      }
    }

    if (raw.type === 'turn_complete') {
      return [createNormalizedMessage({
        id: baseId,
        sessionId,
        timestamp: ts,
        provider: PROVIDER,
        kind: 'complete',
      })];
    }
    if (raw.type === 'turn_failed') {
      return [createNormalizedMessage({
        id: baseId,
        sessionId,
        timestamp: ts,
        provider: PROVIDER,
        kind: 'error',
        content: raw.error?.message || 'Turn failed',
      })];
    }

    return [];
  }
}
