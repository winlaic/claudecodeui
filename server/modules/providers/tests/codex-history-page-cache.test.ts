import assert from 'node:assert/strict';
import { appendFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';

import { closeConnection, initializeDatabase, sessionsDb } from '@/modules/database/index.js';
import { asyncQuestionsService } from '@/modules/providers/services/async-questions.service.js';
import { CodexHistoryPageCache } from '@/modules/providers/list/codex/codex-history-page-cache.js';
import { CodexHistoryReader } from '@/modules/providers/list/codex/codex-history.reader.js';
import { codexAppServer } from '@/modules/providers/list/codex/codex-app-server.client.js';
import type { CodexAppServerConnection, FetchHistoryResult } from '@/shared/index.js';

test('bounded native pages reuse immutable cursors and reload after the rollout or revision changes', async (t) => {
  await mkdir('tmp/runtime', { recursive: true });
  const root = await mkdtemp(path.resolve('tmp/runtime/history-pages-'));
  const filePath = path.join(root, 'rollout.jsonl'); await writeFile(filePath, 'original\n');
  t.after(() => rm(root, { recursive: true, force: true }));
  let itemReads = 0; let generation = 'original';
  const connection: CodexAppServerConnection = { async call(method: string) {
    if (method === 'thread/read') return { thread: { id: 'native-a', historyMode: 'paginated', path: filePath, createdAt: 1 } };
    itemReads++;
    return { data: [4, 3, 2, 1].map((index) => ({ turnId: 'turn-a', completedAtMs: index * 1000,
      item: { type: 'agentMessage', id: `${generation}-${index}`, text: `${generation} ${index}` } })), nextCursor: null };
  }, onNotification: () => () => {}, onExit: () => () => {}, onRequest: () => () => {}, respond() {}, reject() {} };
  t.mock.method(codexAppServer, 'withConnection', async (run: (connection: CodexAppServerConnection) => unknown) => run(connection));
  const reader = new CodexHistoryReader();
  const first = await reader.read('app-a', 'native-a', 0, { limit: 2 });
  const cached = await reader.read('app-a', 'native-a', 0, { limit: 2 });
  assert.equal(itemReads, 1); assert.equal(cached.cursor, first.cursor);
  const older = await reader.read('app-a', 'native-a', 0, { limit: 2, cursor: first.cursor! });
  const secondTab = await reader.read('app-a', 'native-a', 0, { limit: 2, cursor: cached.cursor! });
  assert.deepEqual(older.messages.map((message) => message.id), ['original-1', 'original-2']);
  assert.deepEqual(secondTab.messages, older.messages);
  generation = 'updated'; await appendFile(filePath, 'new turn\n');
  const updated = await reader.read('app-a', 'native-a', 0, { limit: 2 });
  assert.equal(itemReads, 2); assert.deepEqual(updated.messages.map((message) => message.id), ['updated-3', 'updated-4']);
  await reader.read('app-a', 'native-a', 1, { limit: 2 });
  assert.equal(itemReads, 3);
  await assert.rejects(reader.read('app-a', 'native-a', 1, { limit: 2, cursor: first.cursor! }), { code: 'HISTORY_CURSOR_STALE' });
});

test('a changing or unreadable source and an evicted cursor cannot produce a reusable cached page', async (t) => {
  await mkdir('tmp/runtime', { recursive: true });
  const root = await mkdtemp(path.resolve('tmp/runtime/history-page-invalidation-'));
  const filePath = path.join(root, 'rollout.jsonl'); await writeFile(filePath, 'original\n');
  t.after(() => rm(root, { recursive: true, force: true }));
  const cache = new CodexHistoryPageCache();
  const input = { sessionId: 'a', threadId: 'native-a', version: 0, filePath, limit: 20, cursorValid: () => true };
  const page: FetchHistoryResult = { messages: [], total: 0, hasMore: true, cursor: 'old-cursor', offset: 0, limit: 20 };
  let reads = 0;
  const load = async () => { reads++; return page; };
  await cache.read(input, async () => { await appendFile(filePath, 'changed during native read\n'); return load(); });
  await cache.read(input, load); assert.equal(reads, 2);
  await cache.read({ ...input, cursorValid: () => false }, load); assert.equal(reads, 3);
  cache.invalidate('a'); await cache.read(input, load); assert.equal(reads, 4);
  await cache.read({ ...input, filePath: path.join(root, 'missing.jsonl') }, load);
  await cache.read({ ...input, filePath: path.join(root, 'missing.jsonl') }, load);
  assert.equal(reads, 6);
});

test('a newer reply remains available when its question appears on an older native page', async (t) => {
  await mkdir('tmp/runtime', { recursive: true });
  const root = await mkdtemp(path.resolve('tmp/runtime/question-pages-'));
  const previous = process.env.DATABASE_PATH;
  closeConnection();
  process.env.DATABASE_PATH = path.join(root, 'test.db');
  t.after(async () => {
    closeConnection();
    if (previous) process.env.DATABASE_PATH = previous;
    else delete process.env.DATABASE_PATH;
    await rm(root, { recursive: true, force: true });
  });
  await initializeDatabase();
  sessionsDb.createAppSession('app', 'codex', root);
  sessionsDb.assignProviderSessionId('app', 'thread');
  const questionItemId = JSON.stringify(['request_user_input_async', 'q', 0]);
  const text = '<send_user_message_question_reply>' + JSON.stringify([{ questionItemId, question: 'Q', answer: 'A' }]) + '</send_user_message_question_reply>';
  const answer = { turnId: 'two', item: { type: 'userMessage', id: 'a', content: [{ type: 'text', text }] } };
  const question = { turnId: 'one', item: { type: 'agentMessage', id: 'q', text: 'Q', delivery: 'async', questions: [{ title: 'Q' }] } };
  const connection = { async call(method: string, params: { turnId?: string; cursor?: string }) {
    if (method === 'thread/read') return { thread: { historyMode: 'paginated', createdAt: 1 } };
    return { data: [params.cursor ? question : answer], nextCursor: params.turnId || params.cursor ? null : 'older' };
  } } as unknown as CodexAppServerConnection;
  t.mock.method(codexAppServer, 'withConnection', async (run: (connection: CodexAppServerConnection) => unknown) => run(connection));
  const reader = new CodexHistoryReader();
  const page = await reader.read('app', 'thread', 0, { limit: 1 });
  await reader.read('app', 'thread', 0, { limit: 1, cursor: page.cursor! });
  assert.equal(asyncQuestionsService.list('app')[0].status, 'answered');
  assert.equal(asyncQuestionsService.list('app')[0].answerSourceTurnId, 'two');
});
