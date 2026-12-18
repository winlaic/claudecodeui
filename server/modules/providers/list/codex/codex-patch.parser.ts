import type { AnyRecord } from '@/shared/index.js';
import { readObjectRecord, unifiedDiffToTexts, createCodexFileChangeInput } from '@/shared/index.js';

// ─── Unified patches ────────────────────────────────────────────────────────

type CodexFileChange = {
  filePath: string;
  /** `add` and `delete` are rendered as a whole-file write/removal. */
  changeType: 'add' | 'update' | 'delete';
  oldText: string;
  newText: string;
};


/**
 * Splits a `*** Begin Patch` body into one change per file.
 *
 * Exported for tests.
 */
export function parseCodexPatch(patch: string): CodexFileChange[] {
  const changes: CodexFileChange[] = [];
  const lines = patch.split('\n');
  let current: { filePath: string; changeType: CodexFileChange['changeType']; body: string[] } | null = null;

  const flush = () => {
    if (!current) {
      return;
    }
    const { oldText, newText } = unifiedDiffToTexts(current.body.join('\n'));
    changes.push({
      filePath: current.filePath,
      changeType: current.changeType,
      oldText: current.changeType === 'add' ? '' : oldText,
      newText: current.changeType === 'delete' ? '' : newText,
    });
    current = null;
  };

  for (const line of lines) {
    const fileHeader = /^\*\*\* (Add|Update|Delete) File:\s*(.+)$/.exec(line);
    if (fileHeader) {
      flush();
      const changeType = fileHeader[1].toLowerCase() as CodexFileChange['changeType'];
      current = { filePath: fileHeader[2].trim(), changeType, body: [] };
      continue;
    }

    if (line.startsWith('*** ')) {
      // `*** Begin Patch`, `*** End Patch`, `*** Move to:` — never diff content.
      continue;
    }

    current?.body.push(line);
  }

  flush();
  return changes;
}


/** Converts a `patch_apply_end` change map into the same per-file shape. */
/** Used by the Codex patch consumers and regression tests. */
export function readPatchApplyChanges(changes: unknown): CodexFileChange[] {
  const record = readObjectRecord(changes);
  if (!record) {
    return [];
  }

  const parsed: CodexFileChange[] = [];
  for (const [filePath, rawChange] of Object.entries(record)) {
    const change = readObjectRecord(rawChange);
    if (!change) {
      continue;
    }
    const changeType = change.type === 'add' || change.type === 'delete' ? change.type : 'update';
    // Native FileChange add/delete variants store content, while update stores
    // unified_diff. Older transcript adapters can still supply unified_diff.
    const { oldText, newText } = changeType === 'add' && typeof change.content === 'string'
      ? { oldText: '', newText: change.content }
      : changeType === 'delete' && typeof change.content === 'string'
        ? { oldText: change.content, newText: '' }
        : unifiedDiffToTexts(typeof change.unified_diff === 'string' ? change.unified_diff : '');
    parsed.push({
      filePath,
      changeType,
      oldText: changeType === 'add' ? '' : oldText,
      newText: changeType === 'delete' ? '' : newText,
    });
  }

  return parsed;
}


/** Maps a file change onto the tool the frontend already renders diffs for. */
/** Used by the Codex patch consumers and regression tests. */
export function fileChangeToToolMessage(change: CodexFileChange, timestamp: string, toolCallId: string): AnyRecord {
  const toolName = change.changeType === 'add' ? 'Write' : 'Edit';
  return {
    type: 'tool_use', uuid: toolCallId,
    timestamp,
    toolName,
    toolInput: JSON.stringify(createCodexFileChangeInput(change.filePath, change.changeType, change.oldText, change.newText)),
    toolCallId,
  };
}


/** Reads the `file_path` back out of a rendered file-change row. */
function readRowFilePath(row: AnyRecord): string {
  try {
    return String((JSON.parse(String(row.toolInput ?? '{}')) as AnyRecord).file_path ?? '');
  } catch {
    return '';
  }
}


/**
 * Rewrites the rows reconstructed from a patch call's input with the
 * authoritative diffs Codex reports once the patch has been applied.
 *
 * Rows are matched by path, never by position: `patch_apply_end` reports the
 * touched files in map order, which does not follow the order they appeared in
 * the patch body. Rows whose file the report does not mention are dropped
 * rather than left behind claiming an edit that never happened.
 */
/** Used by the Codex patch consumers and regression tests. */
export function rewritePatchRows(
  rows: AnyRecord[],
  changes: CodexFileChange[],
  callId: string,
  messages: AnyRecord[],
): void {
  const rowsByPath = new Map<string, AnyRecord>();
  for (const row of rows) {
    rowsByPath.set(readRowFilePath(row), row);
  }

  const keptRows: AnyRecord[] = [];
  for (const [index, change] of changes.entries()) {
    const replacement = fileChangeToToolMessage(change, String(rows[0]?.timestamp ?? ''), `${callId}_${index}`);
    const existing = rowsByPath.get(change.filePath);
    if (existing) {
      existing.uuid = replacement.uuid;
      existing.toolCallId = replacement.toolCallId;
      existing.toolName = replacement.toolName;
      existing.toolInput = replacement.toolInput;
      keptRows.push(existing);
      rowsByPath.delete(change.filePath);
      continue;
    }

    replacement.timestamp = rows[0]?.timestamp ?? replacement.timestamp;
    keptRows.push(replacement);
    messages.push(replacement);
  }

  for (const surplus of rowsByPath.values()) {
    const position = messages.indexOf(surplus);
    if (position !== -1) {
      messages.splice(position, 1);
    }
  }

  rows.splice(0, rows.length, ...keptRows);
}
