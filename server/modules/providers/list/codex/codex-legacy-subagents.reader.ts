import fsSync from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';

import { codexRolloutStorage } from '@/modules/providers/list/codex/codex-rollout-storage.js';
import type { AnyRecord, SubagentActivity, SubagentInfo } from '@/shared/index.js';
import { generateMessageId, readObjectRecord, isVisibleCodexResponseItem, extractCodexTextContent, truncateSubagentActivity } from '@/shared/index.js';
import { readNonEmptyString, extractCodexToolOutput, readCodexPlanInput, humanizeCodexToolName } from '@/shared/utils.js';
import type { CodexSubagentRecord } from '@/shared/types.js';
import { parseCodexExecScript } from '@/modules/providers/list/codex/codex-exec-script.parser.js';
import { cleanCodexShellOutput } from '@/modules/providers/list/codex/codex-shell-output.parser.js';
import { parseCodexPatch } from '@/modules/providers/list/codex/codex-patch.parser.js';

/**
 * How far up the `~/.codex/sessions/<year>/<month>/<day>` tree a subagent
 * rollout is searched for when it is not next to its parent. Spawned agents
 * are written seconds after the parent, so one directory level up (the month)
 * already covers a run that crosses midnight.
 */
const SUBAGENT_LOOKUP_PARENT_LEVELS = 2;


/**
 * Upper bound on how much of a subagent's timeline is sent to the client. A
 * long-running agent can record hundreds of tool calls, and the transcript only
 * ever shows them behind a collapsed header, so shipping the whole history on
 * every load costs far more than it shows.
 */
const MAX_TRANSMITTED_SUBAGENT_ACTIVITIES = 200;


/** Used by the Codex subagents consumers and regression tests. */
export function parseCodexSubagentMessage(payload: AnyRecord): {
  author: string;
  messageType: string;
  result: string;
} | null {
  const text = extractCodexTextContent(payload.content);
  const header = /Message Type:\s*([^\r\n]+)[\s\S]*?Sender:\s*([^\r\n]+)[\s\S]*?Payload:\s*\r?\n([\s\S]*)/i.exec(text);
  const author = readNonEmptyString(payload.author) || header?.[2]?.trim();
  if (!author) {
    return null;
  }

  return {
    author,
    messageType: header?.[1]?.trim().toUpperCase() || 'MESSAGE',
    result: header?.[3]?.trim() || '',
  };
}


/**
 * Codex names a spawned agent's rollout file `rollout-<timestamp>-<threadId>`
 * and writes it next to the parent's. Look there first, then widen to the
 * enclosing day/month directories so a run that crosses midnight still
 * resolves, and give up rather than walking the whole archive.
 */
async function findCodexSubagentRollout(
  parentFilePath: string,
  agentThreadId: string,
): Promise<string | null> {
  let directory = path.dirname(parentFilePath);

  for (let level = 0; level <= SUBAGENT_LOOKUP_PARENT_LEVELS; level += 1) {
    const match = await codexRolloutStorage.findFile(directory, agentThreadId, level === 0 ? 0 : level);
    if (match) {
      return match;
    }
    const parent = path.dirname(directory);
    if (parent === directory) {
      break;
    }
    directory = parent;
  }

  return null;
}


type CodexSubagentTranscript = {
  activity: SubagentActivity[];
  nickname?: string;
  agentPath?: string;
  model?: string;
};


/**
 * Flattens a spawned agent's own rollout into the shared activity timeline.
 *
 * The subagent's transcript is the same format as the parent's, so its shell
 * and patch calls go through the same translation and end up rendered by the
 * same components as the main thread's.
 */
async function readCodexSubagentTranscript(filePath: string): Promise<CodexSubagentTranscript> {
  const activity: SubagentActivity[] = [];
  const transcript: CodexSubagentTranscript = { activity };
  const pendingResults = new Map<string, SubagentActivity>();

  let fileStream;
  try {
    fileStream = fsSync.createReadStream(filePath);
  } catch {
    return transcript;
  }

  const rl = readline.createInterface({ input: fileStream, crlfDelay: Infinity });

  for await (const line of rl) {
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

    if (entry.type === 'session_meta') {
      // A resumed rollout writes a second, sparser session_meta; assigning
      // unconditionally would erase the identity the first one carried.
      transcript.nickname = readNonEmptyString(payload.agent_nickname) ?? transcript.nickname;
      transcript.agentPath = readNonEmptyString(payload.agent_path) ?? transcript.agentPath;
      continue;
    }

    if (entry.type === 'turn_context') {
      transcript.model = readNonEmptyString(payload.model) ?? transcript.model;
      continue;
    }

    if (!isVisibleCodexResponseItem(entry)) {
      continue;
    }

    const timestamp = typeof entry.timestamp === 'string' ? entry.timestamp : undefined;

    if (payload.type === 'message' && payload.role === 'assistant') {
      const content = extractCodexTextContent(payload.content).trim();
      if (content) {
        activity.push({ kind: 'text', content, timestamp });
      }
      continue;
    }

    if (payload.type === 'reasoning') {
      const summary = Array.isArray(payload.summary)
        ? payload.summary.map((item: AnyRecord) => item?.text).filter(Boolean).join('\n')
        : '';
      if (summary.trim()) {
        activity.push({ kind: 'thinking', content: summary, timestamp });
      }
      continue;
    }

    if (payload.type === 'function_call' || payload.type === 'custom_tool_call') {
      const callId = readNonEmptyString(payload.call_id) ?? generateMessageId('codex-subagent-call');
      for (const child of translateCodexToolCall(payload, callId)) {
        const record: SubagentActivity = { ...child, timestamp };
        activity.push(record);
        pendingResults.set(callId, record);
      }
      continue;
    }

    if (payload.type === 'function_call_output' || payload.type === 'custom_tool_call_output') {
      const callId = readNonEmptyString(payload.call_id);
      const target = callId ? pendingResults.get(callId) : undefined;
      if (!target) {
        continue;
      }
      const cleaned = cleanCodexShellOutput(extractCodexToolOutput(payload.output));
      target.toolResult = {
        content: cleaned.output,
        isError: cleaned.exitCode !== undefined && cleaned.exitCode !== 0,
      };
    }
  }

  return transcript;
}


/**
 * Translates one persisted Codex tool call into the canonical tool rows the
 * transcript renders. Most calls produce exactly one row; a patch produces one
 * per file it touched.
 *
 * Shared by the main thread and by subagent transcripts so a subagent's shell
 * command looks identical to the parent's.
 */
function translateCodexToolCall(payload: AnyRecord, callId: string): SubagentActivity[] {
  const name = readNonEmptyString(payload.name) ?? 'tool';
  const rawInput = payload.type === 'custom_tool_call' ? payload.input : payload.arguments;

  if (name === 'exec') {
    const operations = parseCodexExecScript(rawInput);
    const rows: SubagentActivity[] = [];
    for (const operation of operations) {
      if (operation.kind === 'shell') {
        rows.push({
          kind: 'tool',
          toolId: callId,
          toolName: 'Bash',
          toolInput: { command: operation.command, description: operation.justification },
        });
      } else if (operation.kind === 'patch') {
        for (const change of parseCodexPatch(operation.patch)) {
          rows.push({
            kind: 'tool',
            toolId: callId,
            toolName: change.changeType === 'add' ? 'Write' : 'Edit',
            toolInput: {
              file_path: change.filePath,
              old_string: change.oldText,
              new_string: change.newText,
            },
          });
        }
      } else if (operation.kind === 'search') {
        rows.push({
          kind: 'tool',
          toolId: callId,
          toolName: 'WebSearch',
          toolInput: { query: operation.queries.join(' | ') },
        });
      }
    }
    if (rows.length > 0) {
      return rows;
    }
  }

  if (name === 'shell_command' || name === 'exec_command') {
    let command = '';
    try {
      const args = JSON.parse(String(rawInput || '{}')) as AnyRecord;
      command = String(args.command ?? args.cmd ?? '');
    } catch {
      command = String(rawInput ?? '');
    }
    return [{ kind: 'tool', toolId: callId, toolName: 'Bash', toolInput: { command } }];
  }

  if (name === 'apply_patch') {
    return parseCodexPatch(String(rawInput ?? '')).map((change) => ({
      kind: 'tool' as const,
      toolId: callId,
      toolName: change.changeType === 'add' ? 'Write' : 'Edit',
      toolInput: {
        file_path: change.filePath,
        old_string: change.oldText,
        new_string: change.newText,
      },
    }));
  }

  if (name === 'update_plan') {
    return [{ kind: 'tool', toolId: callId, toolName: 'TodoWrite', toolInput: readCodexPlanInput(rawInput) }];
  }

  return [{ kind: 'tool', toolId: callId, toolName: humanizeCodexToolName(name), toolInput: rawInput }];
}


/**
 * Loads each spawned agent's own rollout and hangs its timeline off the
 * `Task` row that started it.
 */
/** Used by the Codex subagents consumers and regression tests. */
export async function attachCodexSubagentTranscripts(
  parentFilePath: string,
  subagentsByCallId: Map<string, CodexSubagentRecord>,
): Promise<void> {
  for (const record of subagentsByCallId.values()) {
    let parsedInput: AnyRecord = {};
    try {
      parsedInput = JSON.parse(String(record.message.toolInput || '{}')) as AnyRecord;
    } catch {
      parsedInput = {};
    }

    const agentName = record.agentPath?.split('/').filter(Boolean).pop();
    // Codex has no agent-type concept the way Claude does, so `type` is left
    // unset rather than filled with the provider's own name; the panel falls
    // back to a neutral label.
    const subagent: SubagentInfo = {
      id: record.agentThreadId ?? record.toolCallId,
      description: readNonEmptyString(parsedInput.description as string | undefined) ?? agentName,
      status: record.isComplete ? 'completed' : 'running',
    };

    if (record.agentThreadId) {
      const rolloutPath = await findCodexSubagentRollout(parentFilePath, record.agentThreadId);
      if (rolloutPath) {
        const transcript = await readCodexSubagentTranscript(rolloutPath);
        if (transcript.activity.length > 0) {
          record.message.subagentTools = transcript.activity
            .slice(0, MAX_TRANSMITTED_SUBAGENT_ACTIVITIES)
            .map(truncateSubagentActivity);
          subagent.activityCount = transcript.activity.length;
        }
        subagent.name = transcript.nickname ?? agentName;
        subagent.model = transcript.model;
      }
    }

    subagent.name = subagent.name ?? agentName;
    record.message.subagent = subagent;
  }
}
