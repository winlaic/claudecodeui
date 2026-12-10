import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { randomUUID } from 'node:crypto';

import { closeConnection, initializeDatabase, sessionsDb, sessionQueueOperationsDb } from '@/modules/database/index.js';
import { providerRegistry } from '@/modules/providers/provider.registry.js';
import { readSessionAttachment } from '@/modules/providers/services/session-attachments.service.js';

test('restored attachments resolve native item ownership and refuse operation references from another session', async (t) => {
  await mkdir('tmp/runtime', { recursive: true }); const root = await mkdtemp(path.resolve('tmp/runtime/attachment-owners-'));
  const previous = process.env.DATABASE_PATH; closeConnection(); process.env.DATABASE_PATH = path.join(root, 'app.db'); await initializeDatabase();
  for (const id of ['owner-a', 'owner-b']) { sessionsDb.createAppSession(id, 'codex', root, id); sessionsDb.assignProviderSessionId(id, `native-${id}`); }
  const filePath = path.join(root, 'attachment.txt'); await writeFile(filePath, 'owned bytes');
  const provider = providerRegistry.resolveProvider('codex');
  t.mock.method(provider.historyOperations!, 'readInput', async (reference: { nativeSessionId: string }, turnId: string, itemId: string) => {
    assert.equal(reference.nativeSessionId, 'native-owner-a'); assert.equal(turnId, 'source-turn'); assert.equal(itemId, 'source-item');
    return { content: 'original input', files: [{ path: filePath, name: 'attachment.txt' }] };
  });
  t.after(async () => { t.mock.restoreAll(); closeConnection(); if (previous === undefined) delete process.env.DATABASE_PATH; else process.env.DATABASE_PATH = previous; await rm(root, { recursive: true, force: true }); });
  const restored = await readSessionAttachment('owner-a', { type: 'message', turnId: 'source-turn', itemId: 'source-item' }, 'files', 0);
  assert.equal(restored.content.toString(), 'owned bytes');
  const operationId = randomUUID();
  sessionQueueOperationsDb.save({ operationId, sessionId: 'owner-b', kind: 'add', clientId: randomUUID(), status: 'applied', input: { content: '', files: [{ path: filePath }] } });
  await assert.rejects(readSessionAttachment('owner-a', { type: 'queue-operation', operationId }, 'files', 0), { code: 'ATTACHMENT_OWNER_NOT_FOUND' });
  const own = await readSessionAttachment('owner-b', { type: 'queue-operation', operationId }, 'files', 0);
  assert.equal(own.content.toString(), 'owned bytes');
  await rm(filePath);
  await assert.rejects(readSessionAttachment('owner-b', { type: 'queue-operation', operationId }, 'files', 0), { code: 'ATTACHMENT_UNAVAILABLE' });
});
