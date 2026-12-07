import assert from 'node:assert/strict';
import fs from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { rgPath } from '@vscode/ripgrep';

import { closeConnection, initializeDatabase, projectsDb, sessionsDb } from '@/modules/database/index.js';
import { CodexSessionsProvider } from '@/modules/providers/list/codex/codex-sessions.provider.js';
import { searchConversations } from '@/modules/providers/services/session-conversations-search.service.js';
import type { AnyRecord } from '@/shared/index.js';

const encode = (rows: AnyRecord[]) => rows.map((row, index) => JSON.stringify({
  timestamp: new Date(Date.UTC(2026, 11, 7, 1, 0, index)).toISOString(), ...row,
})).join('\n') + '\n';
const user = (message: string) => ({ type: 'event_msg', payload: { type: 'user_message', message } });
const assistant = (text: string, internal = false) => ({ type: 'response_item',
  ...(internal ? { metadata: { compaction_output: true } } : {}),
  payload: { type: 'message', role: 'assistant', content: [{ type: 'output_text', text }] } });

async function withSearchDatabase(run: (root: string) => Promise<void>): Promise<void> {
  const previous = process.env.DATABASE_PATH;
  const root = await mkdtemp(path.join(os.tmpdir(), 'conversation-search-'));
  closeConnection();
  process.env.DATABASE_PATH = path.join(root, 'auth.db');
  await initializeDatabase();
  projectsDb.createProjectPath(root, 'Search fixture');
  try { await run(root); } finally {
    closeConnection();
    if (previous === undefined) delete process.env.DATABASE_PATH;
    else process.env.DATABASE_PATH = previous;
    await rm(root, { recursive: true, force: true });
  }
}

async function indexTranscript(root: string, id: string, rows: AnyRecord[], provider: 'codex' | 'claude' = 'codex') {
  const file = path.join(root, `rollout-${id}.jsonl`);
  await writeFile(file, encode(rows));
  sessionsDb.createSession(id, provider, root, 'Unrelated title', undefined, undefined, file);
  return file;
}

const matches = (result: Awaited<ReturnType<typeof searchConversations>>) =>
  result.results.flatMap((project) => project.sessions.flatMap((session) => session.matches));

test('Codex search shares canonical user and internal-output visibility with history', async () => {
  await withSearchDatabase(async (root) => {
    await indexTranscript(root, 'visibility', [
      { type: 'session_meta', payload: { id: 'visibility' } },
      { type: 'event_msg', payload: { type: 'item_completed', item: { type: 'UserMessage', id: 'native-id', client_id: 'client-id', content: [{ type: 'text', text: 'canonical user needle' }] } } },
      { type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: '# AGENTS.md internal input needle' }] } },
      assistant('compaction summary needle', true),
      { type: 'response_item', metadata: { compaction_output: true }, payload: { type: 'reasoning', summary: [{ text: 'internal reasoning needle' }] } },
      { type: 'event_msg', payload: { type: 'user_message', kind: 'internal', message: 'internal event needle' } },
      { type: 'event_msg', payload: { type: 'agent_reasoning', text: 'duplicate reasoning needle' } },
      assistant('visible answer needle'),
      { type: 'response_item', payload: { type: 'reasoning', summary: [{ text: 'visible thinking needle' }] } },
    ]);
    const history = await new CodexSessionsProvider().fetchHistory('visibility');
    assert.deepEqual(history.messages.map((row) => row.content), ['canonical user needle', 'visible answer needle', 'visible thinking needle']);
    for (const query of ['internal input', 'compaction summary', 'internal reasoning', 'internal event', 'duplicate reasoning']) {
      assert.equal((await searchConversations(query)).totalMatches, 0, query);
    }
    const canonical = matches(await searchConversations('canonical user'));
    assert.equal(canonical.length, 1);
    assert.equal(canonical[0].messageUuid, history.messages[0].id);
    assert.equal(canonical[0].role, 'user');
    assert.equal((await searchConversations('visible thinking')).totalMatches, 1);
  });
});

test('Codex search follows multi-level frozen sources and attributes results only to the current session', async () => {
  await withSearchDatabase(async (root) => {
    const source = encode([{ type: 'session_meta', payload: { id: 'physical-origin' } }, user('保留 retained needle')]);
    await writeFile(path.join(root, 'rollout-physical-origin.jsonl'), source + encode([user('discarded needle after byte boundary')]));
    const middle = encode([{ type: 'session_meta', payload: { id: 'physical-middle', history_base: { thread_id: 'physical-origin', end_byte_offset: Buffer.byteLength(source) } } }, assistant('middle reply needle')]);
    await writeFile(path.join(root, 'rollout-physical-middle.jsonl'), middle);
    await indexTranscript(root, 'current-thread', [
      { type: 'session_meta', payload: { id: 'current-thread', history_base: { thread_id: 'physical-middle', end_byte_offset: Buffer.byteLength(middle) } } },
      user('local replacement needle'),
    ]);
    for (const query of ['retained needle', 'middle reply', 'local replacement']) {
      const result = await searchConversations(query);
      assert.equal(result.totalMatches, 1, query);
      assert.deepEqual(result.results.flatMap((project) => project.sessions.map((session) => session.sessionId)), ['current-thread']);
    }
    assert.equal((await searchConversations('discarded needle')).totalMatches, 0);
    const history = await new CodexSessionsProvider().fetchHistory('current-thread');
    assert.equal(history.messages.length, 3);
  });
});

test('Codex search displays readable question replies and removes transport, citation and plan tags', async () => {
  await withSearchDatabase(async (root) => {
    await indexTranscript(root, 'envelopes', [
      user('<send_user_message_question_reply>\n[{"questionItemId":"protocol-only-id","question":"Which target?","answer":"readable answer needle"}]\n</send_user_message_question_reply>'),
      assistant('Visible citation answer\n<oai-mem-citation><citation_entries>memory-source-needle|note=footnote</citation_entries></oai-mem-citation>'),
      assistant('<proposed_plan>\nPlan body needle\n</proposed_plan>'),
    ]);
    const reply = matches(await searchConversations('readable answer'))[0];
    assert.ok(reply.snippet.includes('Which target?'));
    assert.ok(!reply.snippet.includes('send_user_message_question_reply'));
    for (const query of ['protocol-only-id', 'send_user_message_question_reply', 'memory-source-needle', 'proposed_plan']) {
      assert.equal((await searchConversations(query)).totalMatches, 0, query);
    }
    assert.equal((await searchConversations('Plan body')).totalMatches, 1);
  });
});

test('search keeps title-first progress, limits and cancellation across providers', async () => {
  await withSearchDatabase(async (root) => {
    sessionsDb.createAppSession('title-only', 'codex', root, 'Search needle title');
    await indexTranscript(root, 'codex', [user('Search needle codex'), assistant('Search needle answer')]);
    await indexTranscript(root, 'claude', [
      { type: 'user', sessionId: 'claude', uuid: 'claude-user', message: { role: 'user', content: 'Search needle claude' } },
    ], 'claude');
    const order: string[] = [];
    const result = await searchConversations('Search needle', 10, () => order.push('progress'), null, () => order.push('titles'));
    assert.equal(result.totalMatches, 3);
    assert.equal(result.titleResults[0].sessionId, 'title-only');
    assert.equal(order[0], 'titles');
    assert.equal(matches(result).find((match) => match.provider === 'claude')?.messageUuid, 'claude-user');
    assert.equal((await searchConversations('Search needle', 1)).totalMatches, 1);
    const controller = new AbortController();
    controller.abort();
    assert.equal((await searchConversations('Search needle', 10, null, controller.signal)).totalMatches, 0);
  });
});

test('search never returns a partial thread whose inherited source is unavailable', async () => {
  await withSearchDatabase(async (root) => {
    await indexTranscript(root, 'broken', [
      { type: 'session_meta', payload: { id: 'broken', history_base: { thread_id: 'missing-source', end_byte_offset: 100 } } }, user('local needle'),
    ]);
    assert.equal((await searchConversations('local needle')).totalMatches, 0);
  });
});

test('search uses native ripgrep on PATH when the npm binary is unavailable', {
  skip: spawnSync('rg', ['--version']).status !== 0,
}, async (t) => {
  const existsSync = fs.existsSync;
  t.mock.method(fs, 'existsSync', (file: Parameters<typeof fs.existsSync>[0]) => file === rgPath ? false : existsSync(file));
  await withSearchDatabase(async (root) => {
    await indexTranscript(root, 'native-rg', [user('native binary needle')]);
    assert.equal((await searchConversations('native binary')).totalMatches, 1);
  });
});
