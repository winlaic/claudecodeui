import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

import { getConnection, sessionsDb } from '@/modules/database/index.js';

/** Browser provider fixture seeds a same-thread native revert whose current index differs from the physical history base. */
export function seedRevertedHistory(root: string, project: string): void {
  const threadId = randomUUID();
  const directory = path.join(root, '.codex', 'sessions', '2026', '12', '06');
  fs.mkdirSync(directory, { recursive: true });
  const encode = (prompt: string, reply: string, base?: { thread_id: string; end_byte_offset: number }) => [
    { type: 'session_meta', payload: { id: threadId, cwd: project, history_mode: 'paginated', ...(base ? { history_base: base } : {}) } },
    { type: 'event_msg', payload: { type: 'user_message', message: prompt } },
    { type: 'response_item', payload: { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: reply }] } },
    { type: 'response_item', metadata: { compaction_output: true }, payload: { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: `Internal compaction summary for ${prompt}` }] } },
    { type: 'compacted', payload: { message: `Summary wrapper for ${prompt}`, replacement_history: [] } },
    { type: 'event_msg', payload: { type: 'item_completed', item: { type: 'ContextCompaction', id: randomUUID() } } },
  ].map(entry => JSON.stringify({ timestamp: new Date().toISOString(), ...entry })).join('\n') + '\n';
  const source = encode('Retained prompt before revert', 'Retained answer before revert');
  fs.writeFileSync(path.join(directory, `rollout-${threadId}.jsonl`), source);
  const current = path.join(directory, `rollout-${threadId}_${randomUUID()}.jsonl`);
  fs.writeFileSync(current, encode('Replacement prompt after revert', 'Replacement answer after revert', { thread_id: threadId, end_byte_offset: Buffer.byteLength(source) }));
  sessionsDb.createAppSession('e2e-reverted', 'codex', project);
  getConnection().prepare('UPDATE sessions SET provider_session_id = ?, jsonl_path = ? WHERE session_id = ?').run(threadId, current, 'e2e-reverted');
  const indexPath = path.join(root, 'thread-index.json');
  const index = JSON.parse(fs.readFileSync(indexPath, 'utf8'));
  index[threadId] = { id: threadId, cwd: project, path: current, turns: [
    ['Retained prompt before revert', 'Retained answer before revert'], ['Replacement prompt after revert', 'Replacement answer after revert'],
  ].map(([prompt, answer], number) => ({ id: 'reverted-turn-' + number, status: 'completed', items: [
    { type: 'userMessage', id: 'reverted-user-' + number, clientId: null, content: [{ type: 'text', text: prompt, text_elements: [] }] },
    { type: 'agentMessage', id: 'reverted-answer-' + number, text: answer },
    { type: 'contextCompaction', id: 'reverted-compact-' + number },
  ] })) };
  fs.writeFileSync(indexPath, JSON.stringify(index));
}
