import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import test from 'node:test';
import express from 'express';
import type { NextFunction, Request, Response } from 'express';

import { closeConnection, initializeDatabase, sessionNotificationsDb, userDb } from '@/modules/database/index.js';
import routes from '@/modules/notifications/notifications.routes.js';
import { AppError } from '@/shared/index.js';

test('history routes enforce ownership, validate cursors and clear persisted content', async () => {
  const root = await mkdtemp(path.resolve('tmp/notification-history-api-'));
  const previous = process.env.DATABASE_PATH;
  closeConnection(); process.env.DATABASE_PATH = path.join(root, 'auth.db'); await initializeDatabase();
  const owner = Number(userDb.createUser('owner', 'x').id), other = Number(userDb.createUser('other', 'x').id);
  const notice = { id: 'event', sessionId: 'session', provider: 'codex', projectName: 'Project', sessionName: 'Conversation', event: 'finished' as const };
  const record = sessionNotificationsDb.append(owner, notice, new Date().toISOString())!;
  const app = express();
  app.use((req: Request, _res: Response, next: NextFunction) => { (req as Request & { user: { id: number } }).user = { id: Number(req.header('test-user') ?? owner) }; next(); });
  app.use('/api/notifications', routes);
  app.use((error: unknown, _req: Request, res: Response, _next: NextFunction) => { if (error instanceof AppError) res.status(error.statusCode).json({ error: error.message }); else res.status(500).json({ error: String(error) }); });
  const server = app.listen(0, '127.0.0.1'); await once(server, 'listening');
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/notifications/history`;
  try {
    const read = await fetch(base); assert.equal(read.status, 200); assert.equal((await read.json() as any).data.notifications[0].id, 'event');
    assert.equal((await (await fetch(base, { headers: { 'test-user': String(other) } })).json() as any).data.notifications.length, 0);
    assert.equal((await fetch(`${base}?cursor=wrong`)).status, 400); assert.equal((await fetch(`${base}?limit=101`)).status, 400);
    const forbidden = await fetch(`${base}/${record.sequence}`, { method: 'DELETE', headers: { 'test-user': String(other) } });
    assert.equal((await forbidden.json() as any).data.removed, false);
    const cleared = await fetch(base, { method: 'DELETE' }); assert.equal((await cleared.json() as any).data.clearedThrough, record.sequence);
    assert.equal((await (await fetch(base)).json() as any).data.notifications.length, 0);
    assert.equal(sessionNotificationsDb.append(owner, notice, new Date().toISOString()), null);
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
    closeConnection(); if (previous === undefined) delete process.env.DATABASE_PATH; else process.env.DATABASE_PATH = previous;
    await rm(root, { recursive: true, force: true });
  }
});
