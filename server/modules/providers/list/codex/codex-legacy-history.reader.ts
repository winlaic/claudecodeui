import { sessionsDb } from '@/modules/database/index.js';
import { codexRolloutStorage } from '@/modules/providers/list/codex/codex-rollout-storage.js';
import type { AnyRecord } from '@/shared/index.js';
import { generateMessageId, readObjectRecord, isVisibleCodexResponseItem, readCodexConversationMessage, readCodexMemoryCitations, readCodexProposedPlan } from '@/shared/index.js';
import { readNonEmptyString, extractCodexToolOutput, readCodexPlanInput, humanizeCodexToolName } from '@/shared/utils.js';
import type { CodexSubagentRecord } from '@/shared/types.js';
import { parseCodexExecScript } from '@/modules/providers/list/codex/codex-exec-script.parser.js';
import { cleanCodexShellOutput, readCodexStdinOutput } from '@/modules/providers/list/codex/codex-shell-output.parser.js';
import { parseCodexPatch, readPatchApplyChanges, fileChangeToToolMessage, rewritePatchRows } from '@/modules/providers/list/codex/codex-patch.parser.js';
import { parseCodexSubagentMessage, attachCodexSubagentTranscripts } from '@/modules/providers/list/codex/codex-legacy-subagents.reader.js';
import { createCodexTurnTracker } from '@/modules/providers/list/codex/codex-legacy-turns.reader.js';
import { extractCodexUserImages, extractCodexTypedUserImages } from '@/modules/providers/list/codex/codex-user-images.decoder.js';

const PROVIDER = 'codex';


type CodexHistoryResult = {
  messages: AnyRecord[];
  total?: number;
  hasMore?: boolean;
  offset?: number;
  limit?: number | null;
  tokenUsage?: unknown;
};


const CODEX_COLLABORATION_CONTROL_TOOLS = new Set([
  'followup_task',
  'interrupt_agent',
  'list_agents',
  'send_message',
  'wait_agent',
]);


// ─── Transcript reader ──────────────────────────────────────────────────────

/**
 * Reads one Codex rollout file and produces the compact per-message records
 * `normalizeHistoryEntry` turns into `NormalizedMessage`s.
 */
/** Used by the Codex legacy consumers and regression tests. */
export async function getCodexSessionMessages(sessionId: string): Promise<CodexHistoryResult> {
  const sessionFilePath = sessionsDb.getSessionById(sessionId)?.jsonl_path;

  if (!sessionFilePath) {
    console.warn(`Codex session file not found for session ${sessionId}`);
    return { messages: [], total: 0, hasMore: false };
  }

  const messages: AnyRecord[] = [];
  let tokenUsage: AnyRecord | null = null;

  /** Call ids whose orchestration wrapper must never reach the transcript. */
  const ignoredToolCallIds = new Set<string>();
  /** Exec calls that own a shell row, so their output can be routed back. */
  const shellCallMessages = new Map<string, AnyRecord>();
  /**
   * File rows produced by each patch call, so the authoritative
   * `patch_apply_end` diffs can replace what was reconstructed from the call
   * input, and so every row gets exactly one result.
   */
  const patchGroups = new Map<string, {
    callId: string;
    rows: AnyRecord[];
    timestamp: string;
    success?: boolean;
    failure?: string;
  }>();
  /** Patch call awaiting its out-of-band `patch_apply_end` report. */
  let pendingPatchCallId: string | null = null;
  const execCallByCellId = new Map<string, string>();
  const waitCallToExecCall = new Map<string, string>();
  const pendingExecOutput = new Map<string, string>();
  const completedExecCalls = new Set<string>();
  /** Newest still-running exec call, for `write_stdin` polls that carry no cell id. */
  let runningExecCallId: string | null = null;

  const subagentsByCallId = new Map<string, CodexSubagentRecord>();
  const subagentsByPath = new Map<string, CodexSubagentRecord>();
  const turns = createCodexTurnTracker();
  /** Turns whose prompt already carries the anchor, so only the first does. */
  const anchoredTurnIds = new Set<string>();

  /** Emits a tool_result row unless the call already produced one. */
  const pushToolResult = (callId: string, timestamp: string, output: string, isError: boolean) => {
    if (completedExecCalls.has(callId)) {
      return;
    }
    completedExecCalls.add(callId);
    messages.push({ type: 'tool_result', timestamp, toolCallId: callId, output, isError });
  };

  for await (const line of codexRolloutStorage.readLines(sessionFilePath)) {
    if (!line.trim()) {
      continue;
    }

    let entry: AnyRecord;
    try {
      entry = JSON.parse(line) as AnyRecord;
    } catch {
      continue;
    }

    const payload = readObjectRecord(entry.payload);
    if (!payload) {
      continue;
    }
    const timestamp = typeof entry.timestamp === 'string' ? entry.timestamp : new Date().toISOString();
    // Before the type-specific branches: a turn is opened and closed by rows
    // that produce no transcript entry of their own, and each of those
    // branches ends in a `continue`.
    turns.observe(entry.type, payload);

    // ── event_msg ──────────────────────────────────────────────────────────
    if (entry.type === 'event_msg') {
      if (payload.type === 'token_count' && payload.info) {
        const info = payload.info as AnyRecord;
        if (info.total_token_usage || info.last_token_usage) {
          const last = info.last_token_usage as AnyRecord | undefined;
          const cumulative = info.total_token_usage as AnyRecord | undefined;
          tokenUsage = {
            used: last?.total_tokens ?? 0,
            total: last ? info.model_context_window || 200000 : undefined,
            contextKnown: Boolean(last),
            cumulativeTokens: cumulative?.total_tokens || 0,
            inputTokens: last?.input_tokens || 0,
            outputTokens: last?.output_tokens || 0,
          };
        }
        continue;
      }

      if (payload.type === 'sub_agent_activity' && payload.kind === 'started') {
        const eventId = readNonEmptyString(payload.event_id);
        const agentPath = readNonEmptyString(payload.agent_path);
        const agentThreadId = readNonEmptyString(payload.agent_thread_id);
        const subagent = eventId ? subagentsByCallId.get(eventId) : undefined;
        if (subagent) {
          subagent.agentThreadId = agentThreadId ?? subagent.agentThreadId;
          if (agentPath) {
            subagent.agentPath = agentPath;
            subagentsByPath.set(agentPath, subagent);
          }
        }
        continue;
      }

      // Codex reports patch results out of band. They carry the real unified
      // diffs, so they replace whatever was reconstructed from the call input.
      // Codex reports the applied patch out of band, and it is the only place
      // the real unified diffs appear. It always arrives before the call's own
      // output, so the rows reconstructed from the call input are rewritten
      // here rather than duplicated.
      if (payload.type === 'patch_apply_end') {
        const callId = readNonEmptyString(payload.call_id);
        if (!callId) {
          continue;
        }
        const changes = readPatchApplyChanges(payload.changes);
        // A patch applied from inside an `exec` script is reported under a
        // synthetic id that does not match the script's call id, so fall back
        // to the patch call that is still in flight.
        const group = patchGroups.get(callId)
          ?? (pendingPatchCallId ? patchGroups.get(pendingPatchCallId) : undefined);
        if (group) {
          rewritePatchRows(group.rows, changes, group.callId, messages);
          group.success = payload.success !== false;
          group.failure = String(payload.stderr || payload.stdout || '');
          pendingPatchCallId = null;
        } else if (changes.length > 0) {
          // A resumed thread can replay the result of a patch whose call is
          // not in this file; the rows still belong in the transcript.
          const rows = changes.map((change, index) =>
            fileChangeToToolMessage(change, timestamp, `${callId}_${index}`));
          rows.forEach((row) => messages.push(row));
          patchGroups.set(callId, {
            callId,
            rows,
            timestamp,
            success: payload.success !== false,
            failure: String(payload.stderr || payload.stdout || ''),
          });
        }
        continue;
      }

      if (payload.type === 'turn_aborted') {
        messages.push({
          type: 'status_note',
          timestamp,
          content: payload.reason === 'interrupted' ? 'Turn interrupted' : `Turn aborted (${String(payload.reason ?? 'unknown')})`,
        });
        continue;
      }

      if (
        payload.type === 'context_compacted'
        || (payload.type === 'item_completed' && payload.item?.type === 'ContextCompaction')
      ) {
        // Use the native item identity shared by live app-server notifications
        // so a history refresh retires the live copy of the same notice.
        messages.push({ type: 'status_note', uuid: readNonEmptyString(payload.item?.id), timestamp,
          content: 'Context compacted', compact: { phase: 'done' } });
        continue;
      }

      const conversation = readCodexConversationMessage(entry);
      if (conversation?.role === 'user') {
        const typedItem = payload.type === 'item_completed' ? readObjectRecord(payload.item) : null;
        const images = typedItem ? extractCodexTypedUserImages(typedItem.content) : extractCodexUserImages(payload);
        if (conversation.content.trim() || images?.length) {
          // Editing cuts by turn, so only its first prompt owns the anchor.
          const turnId = readNonEmptyString(payload.turn_id) ?? turns.getCurrentTurnId();
          const isFirstPromptOfTurn = Boolean(turnId) && !anchoredTurnIds.has(turnId as string);
          if (isFirstPromptOfTurn) anchoredTurnIds.add(turnId as string);
          messages.push({
            type: 'user', uuid: conversation.id, timestamp,
            message: { role: 'user', content: conversation.content },
            ...(images ? { images } : {}),
            ...(isFirstPromptOfTurn ? { turnId } : {}),
          });
        }
      }
      continue;
    }

    if (!isVisibleCodexResponseItem(entry)) {
      continue;
    }

    // ── response_item ──────────────────────────────────────────────────────
    const conversation = readCodexConversationMessage(entry);
    if (conversation?.role === 'assistant' && conversation.kind === 'text') {
      const cited = readCodexMemoryCitations(conversation.content);
      const textContent = cited.text;
      if (!textContent.trim()) {
        continue;
      }

      const proposedPlan = readCodexProposedPlan(textContent);
      if (proposedPlan) {
        const planCallId = readNonEmptyString(payload.id) ?? generateMessageId('codex-plan');
        messages.push({
          type: 'tool_use',
          timestamp,
          uuid: planCallId, toolName: 'ExitPlanMode',
          toolInput: JSON.stringify({ plan: proposedPlan }),
          toolCallId: planCallId,
          memoryCitations: cited.memoryCitations,
        });
        messages.push({ type: 'tool_result', timestamp, toolCallId: planCallId, output: '' });
        continue;
      }

      messages.push({
        type: 'assistant', uuid: readNonEmptyString(payload.id),
        timestamp,
        message: { role: 'assistant', content: textContent },
        memoryCitations: cited.memoryCitations,
      });
      continue;
    }

    if (conversation?.kind === 'thinking') {
      const summaryText = conversation.content;
      if (summaryText.trim()) {
        messages.push({
          type: 'thinking', uuid: readNonEmptyString(payload.id),
          turnId: readNonEmptyString(payload.turn_id) ?? turns.getCurrentTurnId(),
          timestamp,
          message: { role: 'assistant', content: summaryText },
        });
      }
      continue;
    }

    if (payload.type === 'web_search_call') {
      const action = readObjectRecord(payload.action);
      const query = readNonEmptyString(action?.query as string | undefined);
      if (query) {
        const callId = readNonEmptyString(payload.id) ?? generateMessageId('codex-search');
        messages.push({
          type: 'tool_use',
          timestamp,
          toolName: 'WebSearch',
          toolInput: JSON.stringify({ query }),
          toolCallId: callId,
        });
      }
      continue;
    }

    if (payload.type === 'agent_message') {
      const agentMessage = parseCodexSubagentMessage(payload);
      if (!agentMessage || agentMessage.messageType !== 'FINAL_ANSWER' || !agentMessage.result) {
        continue;
      }

      let subagent = subagentsByPath.get(agentMessage.author);
      if (!subagent) {
        // A resumed thread can replay an answer whose spawn call is not in this
        // file. Synthesize the container so the answer still has a home.
        const fallbackCallId = readNonEmptyString(payload.id) ?? generateMessageId('codex-subagent');
        const taskName = agentMessage.author.split('/').filter(Boolean).pop() || 'agent';
        const taskMessage: AnyRecord = {
          uuid: fallbackCallId,
          type: 'tool_use',
          timestamp,
          toolName: 'Task',
          toolInput: JSON.stringify({ description: humanizeCodexToolName(taskName) }),
          toolCallId: fallbackCallId,
        };
        messages.push(taskMessage);
        subagent = { toolCallId: fallbackCallId, message: taskMessage, agentPath: agentMessage.author, isComplete: false };
        subagentsByCallId.set(fallbackCallId, subagent);
        subagentsByPath.set(agentMessage.author, subagent);
      }

      if (!subagent.isComplete) {
        messages.push({
          type: 'tool_result',
          timestamp,
          toolCallId: subagent.toolCallId,
          output: agentMessage.result,
        });
        subagent.isComplete = true;
      }
      continue;
    }

    if (payload.type === 'function_call' || payload.type === 'custom_tool_call') {
      const callId = readNonEmptyString(payload.call_id) ?? generateMessageId('codex-call');
      const name = readNonEmptyString(payload.name) ?? 'tool';
      const rawInput = payload.type === 'custom_tool_call' ? payload.input : payload.arguments;

      if (name === 'spawn_agent') {
        let taskName = 'agent';
        let prompt: string | undefined;
        try {
          const args = JSON.parse(String(rawInput || '{}')) as AnyRecord;
          taskName = readNonEmptyString(args.task_name) || taskName;
          // `message` is an encrypted transport blob on collaboration spawns —
          // only surface it when it is readable prompt text.
          const message = readNonEmptyString(args.message);
          prompt = message && !/^gAAAAA/.test(message) ? message : undefined;
        } catch {
          // The activity event still supplies the canonical agent path.
        }

        const taskMessage: AnyRecord = {
          uuid: callId,
          type: 'tool_use',
          timestamp,
          toolName: 'Task',
          // No `subagent_type`: Codex has no agent presets, and naming the
          // provider there would render as "Codex / Codex" in the transcript.
          toolInput: JSON.stringify({
            description: humanizeCodexToolName(taskName),
            ...(prompt ? { prompt } : {}),
          }),
          toolCallId: callId,
        };
        messages.push(taskMessage);
        subagentsByCallId.set(callId, { toolCallId: callId, message: taskMessage, isComplete: false });
        ignoredToolCallIds.add(callId);
        continue;
      }

      if (name === 'wait') {
        try {
          const args = JSON.parse(String(rawInput || '{}')) as AnyRecord;
          const execCallId = execCallByCellId.get(String(args.cell_id || ''));
          if (execCallId) {
            waitCallToExecCall.set(callId, execCallId);
          }
        } catch {
          // Suppress the orchestration wait even when its payload is malformed.
        }
        ignoredToolCallIds.add(callId);
        continue;
      }

      if (CODEX_COLLABORATION_CONTROL_TOOLS.has(name)) {
        ignoredToolCallIds.add(callId);
        continue;
      }

      if (name === 'update_plan') {
        messages.push({
          type: 'tool_use',
          timestamp,
          toolName: 'TodoWrite',
          toolInput: JSON.stringify(readCodexPlanInput(rawInput)),
          toolCallId: callId,
        });
        continue;
      }

      if (name === 'exec') {
        const operations = parseCodexExecScript(rawInput);
        const shellCommands = operations.filter((operation) => operation.kind === 'shell');
        const stdinWrites = operations.filter((operation) => operation.kind === 'stdin');
        const patches = operations.filter((operation) => operation.kind === 'patch');
        const searches = operations.filter((operation) => operation.kind === 'search');
        const plans = operations.filter((operation) => operation.kind === 'plan');

        // A bare stdin poll continues whatever command is still running; it is
        // a continuation, not an action of its own.
        if (operations.length > 0 && shellCommands.length === 0 && stdinWrites.length > 0) {
          ignoredToolCallIds.add(callId);
          if (runningExecCallId) {
            waitCallToExecCall.set(callId, runningExecCallId);
          }
          continue;
        }

        if (operations.length === 0) {
          // An unrecognized wrapper is shown as-is rather than mislabelled as a
          // shell command, so a new Codex tool degrades to a readable code
          // block instead of a wrong one.
          const fallbackMessage: AnyRecord = {
            type: 'tool_use',
            timestamp,
            toolName: 'exec',
            toolInput: rawInput,
            toolCallId: callId,
          };
          messages.push(fallbackMessage);
          continue;
        }

        // The call has exactly one output, so whichever row represents the work
        // it did keeps the call id and receives that output. Extra rows get
        // suffixed ids and are resolved by their own bookkeeping.
        let outputOwnerAssigned = false;
        const nextRowId = () => {
          if (!outputOwnerAssigned) {
            outputOwnerAssigned = true;
            return callId;
          }
          return `${callId}~${messages.length}`;
        };

        if (shellCommands.length > 0) {
          const shellMessage: AnyRecord = {
            type: 'tool_use',
            timestamp,
            toolName: 'Bash',
            toolInput: JSON.stringify({
              command: shellCommands.map((operation) => operation.command).join('\n'),
              description: shellCommands.find((operation) => operation.justification)?.justification,
            }),
            toolCallId: nextRowId(),
          };
          messages.push(shellMessage);
          shellCallMessages.set(callId, shellMessage);
        }

        for (const search of searches) {
          messages.push({
            type: 'tool_use',
            timestamp,
            toolName: 'WebSearch',
            toolInput: JSON.stringify({ query: search.queries.join(' | ') }),
            toolCallId: nextRowId(),
          });
        }

        for (const plan of plans) {
          // The script's own result covers whatever else it did, so the plan
          // row is closed here — without one it would read as still running.
          const planCallId = nextRowId();
          messages.push({
            type: 'tool_use',
            timestamp,
            toolName: 'TodoWrite',
            toolInput: JSON.stringify({ todos: plan.todos }),
            toolCallId: planCallId,
          });
          messages.push({ type: 'tool_result', timestamp, toolCallId: planCallId, output: '' });
        }

        if (patches.length > 0) {
          const changes = patches.flatMap((patch) => parseCodexPatch(patch.patch));
          const rows = changes.map((change, index) =>
            fileChangeToToolMessage(change, timestamp, index === 0 ? nextRowId() : `${callId}_${index}`));
          rows.forEach((row) => messages.push(row));
          patchGroups.set(callId, { callId, rows, timestamp });
          pendingPatchCallId = callId;
        }

        if (!outputOwnerAssigned) {
          // Every recognized operation produced no row (an empty patch, say).
          // Nothing owns the output, so drop it rather than leaving it loose.
          ignoredToolCallIds.add(callId);
        }
        continue;
      }

      if (name === 'apply_patch') {
        const rows = parseCodexPatch(String(rawInput ?? ''))
          .map((change, index) => fileChangeToToolMessage(change, timestamp, `${callId}_${index}`));
        rows.forEach((row) => messages.push(row));
        patchGroups.set(callId, { callId, rows, timestamp });
        pendingPatchCallId = callId;
        // The call's own output is a bare `{}`; the per-file rows carry the result.
        ignoredToolCallIds.add(callId);
        continue;
      }

      if (name === 'shell_command' || name === 'exec_command') {
        let command = '';
        try {
          const args = JSON.parse(String(rawInput || '{}')) as AnyRecord;
          command = String(args.command ?? args.cmd ?? '');
        } catch {
          command = String(rawInput ?? '');
        }
        const shellMessage: AnyRecord = {
          type: 'tool_use',
          timestamp,
          toolName: 'Bash',
          toolInput: JSON.stringify({ command }),
          toolCallId: callId,
        };
        messages.push(shellMessage);
        shellCallMessages.set(callId, shellMessage);
        continue;
      }

      messages.push({
        type: 'tool_use',
        timestamp,
        toolName: name,
        toolInput: rawInput,
        toolCallId: callId,
      });
      continue;
    }

    if (payload.type === 'function_call_output' || payload.type === 'custom_tool_call_output') {
      const callId = readNonEmptyString(payload.call_id) ?? '';
      const rawOutput = extractCodexToolOutput(payload.output);

      // A wait / stdin poll delivers the tail of an earlier command's output.
      const continuedCallId = waitCallToExecCall.get(callId);
      if (continuedCallId) {
        const cleaned = readCodexStdinOutput(rawOutput) ?? cleanCodexShellOutput(rawOutput);
        const accumulated = `${pendingExecOutput.get(continuedCallId) || ''}${cleaned.output}`;
        pendingExecOutput.set(continuedCallId, accumulated);
        if (!cleaned.runningCellId) {
          if (runningExecCallId === continuedCallId) {
            runningExecCallId = null;
          }
          pushToolResult(
            continuedCallId,
            timestamp,
            accumulated,
            cleaned.exitCode !== undefined && cleaned.exitCode !== 0,
          );
        }
        continue;
      }

      const subagent = subagentsByCallId.get(callId);
      if (subagent) {
        try {
          const taskPath = readNonEmptyString((JSON.parse(rawOutput) as AnyRecord).task_name);
          if (taskPath) {
            subagent.agentPath = taskPath;
            subagentsByPath.set(taskPath, subagent);
          }
        } catch {
          // The sub_agent_activity event normally supplies the path.
        }
        continue;
      }

      if (ignoredToolCallIds.has(callId)) {
        continue;
      }

      if (shellCallMessages.has(callId)) {
        const cleaned = cleanCodexShellOutput(rawOutput);
        if (cleaned.runningCellId) {
          execCallByCellId.set(cleaned.runningCellId, callId);
          pendingExecOutput.set(callId, cleaned.output);
          runningExecCallId = callId;
          continue;
        }
        const accumulated = `${pendingExecOutput.get(callId) || ''}${cleaned.output}`;
        pushToolResult(
          callId,
          timestamp,
          accumulated,
          cleaned.exitCode !== undefined && cleaned.exitCode !== 0,
        );
        continue;
      }

      pushToolResult(callId, timestamp, rawOutput, false);
    }
  }

  // Every file row needs a result or the UI shows it as still running. The
  // patch outcome is known only after `patch_apply_end` (which may never
  // arrive), so results are emitted once the whole file has been read.
  for (const group of patchGroups.values()) {
    const failed = group.success === false;
    for (const row of group.rows) {
      messages.push({
        type: 'tool_result',
        timestamp: group.timestamp,
        toolCallId: row.toolCallId,
        output: failed ? (group.failure || 'Patch failed') : '',
        isError: failed,
      });
    }
  }

  await attachCodexSubagentTranscripts(sessionFilePath, subagentsByCallId);

  // A rollback is recorded after the turns it retires, so a prompt can be
  // anchored and then retired later in the same file. Its rows still render —
  // they are what the conversation looked like — but the turn is gone from the
  // thread, so the anchor goes with it and the message loses its pencil.
  for (const message of messages) {
    if (typeof message.turnId === 'string' && turns.isRolledBack(message.turnId)) {
      delete message.turnId;
    }
  }

  messages.sort((a, b) => new Date(a.timestamp || 0).getTime() - new Date(b.timestamp || 0).getTime());
  return { messages, tokenUsage: tokenUsage ?? undefined };
}
