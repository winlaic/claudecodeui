import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import test from 'node:test';

import express from 'express';

import { sessionWriterRecoveryRoutes } from '@/modules/providers/session-writer-recovery.routes.js';
import { sessionWriterRecoveryService } from '@/modules/providers/services/session-writer-recovery.service.js';
import { AppError } from '@/shared/index.js';

test('recovery routes validate identifiers and pass a server-issued token, never a client-supplied PID', async (t) => {
  const preview = t.mock.method(sessionWriterRecoveryService, 'preview', async () => ({ token: 'token', threadId: 'thread', writer: null, expiresAt: 1 }));
  const terminate = t.mock.method(sessionWriterRecoveryService, 'terminate', async () => {});
  const app = express();
  app.use(express.json(), sessionWriterRecoveryRoutes);
  app.use((error: Error, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    res.status(error instanceof AppError ? error.statusCode : 500).json({ error: error.message });
  });
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', resolve));
  t.after(() => new Promise<void>(resolve => server.close(() => resolve())));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/sessions/session/writer-recovery`;
  const read = await fetch(base);
  assert.equal(((await read.json()) as { data: { token: string } }).data.token, 'token');
  assert.deepEqual(preview.mock.calls[0].arguments, ['session']);
  for (const body of [{ pid: 1 }, { token: {} }, { token: '../lock' }]) {
    assert.equal((await fetch(`${base}/terminate`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).status, 400);
  }
  assert.equal(terminate.mock.callCount(), 0);
  assert.equal((await fetch(`${base}/terminate`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: 'token', pid: 1 }) })).status, 200);
  assert.deepEqual(terminate.mock.calls[0].arguments, ['session', 'token']);
});
