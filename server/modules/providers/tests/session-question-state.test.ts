import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';

import { asyncQuestionsDb, closeConnection, initializeDatabase, sessionsDb } from '@/modules/database/index.js';
import { asyncQuestionsService } from '@/modules/providers/services/async-questions.service.js';
import { getPendingQuestionSessionIds } from '@/modules/providers/services/session-question-state.service.js';
import { providerRegistry } from '@/modules/providers/provider.registry.js';
import type { IProvider } from '@/shared/index.js';

async function fixture(run: () => void) {
  await mkdir('tmp', { recursive: true });
  const directory = await mkdtemp(path.resolve('tmp/session-question-status-'));
  const previous = process.env.DATABASE_PATH;
  const providers = providerRegistry.listProviders;
  closeConnection();
  process.env.DATABASE_PATH = path.join(directory, 'auth.db');
  try {
    await initializeDatabase();
    sessionsDb.createAppSession('idle', 'codex', directory);
    sessionsDb.assignProviderSessionId('idle', 'thread');
    asyncQuestionsService.record('idle', 'thread', 'one', [{ title: 'Question', options: [] }]);
    providerRegistry.listProviders = () => [];
    run();
  } finally {
    providerRegistry.listProviders = providers;
    closeConnection();
    if (previous === undefined) delete process.env.DATABASE_PATH; else process.env.DATABASE_PATH = previous;
    await rm(directory, { recursive: true, force: true });
  }
}

test('idle durable questions are restored, with multiple groups, terminal status and native epoch filtering', async () => fixture(() => {
  const question = asyncQuestionsService.list('idle')[0];
  asyncQuestionsDb.record({ ...question, messageId: 'two', status: 'submitting' });
  asyncQuestionsDb.record({ ...question, messageId: 'other-thread', threadId: 'other' });
  asyncQuestionsDb.record({ ...question, messageId: 'other-epoch', historyVersion: 1 });
  assert.deepEqual(asyncQuestionsService.listPending().map(item => item.messageId), ['one', 'two']);
  assert.deepEqual(getPendingQuestionSessionIds([]), ['idle']);
  asyncQuestionsDb.update({ ...question, status: 'answered' });
  assert.deepEqual(getPendingQuestionSessionIds([]), ['idle']);
  const remaining = asyncQuestionsService.listPending()[0];
  asyncQuestionsDb.update({ ...remaining, status: 'revoked' });
  assert.deepEqual(getPendingQuestionSessionIds([]), []);
}));

test('answer panels count as questions while ordinary tool approvals do not', async () => fixture(() => {
  providerRegistry.listProviders = () => [{ id: 'claude', runtime: { permissions: { listPending: (id: string) => [
    { requestId: id, toolName: id === 'ask' ? 'AskUserQuestion' : id === 'elicitation' ? 'McpElicitation' : 'Bash' },
  ] } } } as unknown as IProvider];
  assert.deepEqual(getPendingQuestionSessionIds(['ask', 'elicitation', 'tool']), ['ask', 'elicitation', 'idle']);
}));
