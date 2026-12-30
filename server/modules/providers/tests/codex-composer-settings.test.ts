import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';

import express from 'express';
import type { ErrorRequestHandler } from 'express';

import { readCodexComposerSettings } from '@/modules/providers/list/codex/codex-composer-settings.js';
import providerRouter from '@/modules/providers/provider.routes.js';
import { sessionMetadataService } from '@/modules/providers/services/session-metadata.service.js';
import { providerModelsService } from '@/modules/providers/services/provider-models.service.js';

test('startup settings accept native approval reviewers and reject unknown routing', () => {
  for (const approvalsReviewer of ['user', 'auto_review', 'guardian_subagent']) {
    assert.deepEqual(readCodexComposerSettings({ approvalsReviewer, approvalPolicy: 'on-request', serviceTier: 'priority' }),
      { approvalsReviewer, approvalPolicy: 'on-request', serviceTier: 'priority' });
  }
  for (const approvalsReviewer of ['never', null, {}, true]) {
    assert.throws(() => readCodexComposerSettings({ approvalsReviewer }), { code: 'INVALID_REVIEWER' });
  }
});

test('session settings route passes native reviewers to metadata and rejects unknown values', async (t) => {
  const update = t.mock.method(sessionMetadataService, 'updateSettings', async (_id: string, settings: unknown) => ({ settings }));
  const app = express();
  app.use(express.json(), providerRouter);
  const errors: ErrorRequestHandler = (error, _req, res, _next) => { res.status(error.statusCode ?? 500).json({ code: error.code }); };
  app.use(errors);
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise<void>((resolve) => { server.close(() => resolve()); }));
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const url = `http://127.0.0.1:${address.port}/sessions/test-session/settings`;
  for (const approvalsReviewer of ['user', 'auto_review', 'guardian_subagent']) {
    const response = await fetch(url, { method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ approvalsReviewer, approvalPolicy: 'on-request' }) });
    assert.equal(response.status, 200);
    assert.deepEqual(update.mock.calls.at(-1)?.arguments, ['test-session', { approvalsReviewer, approvalPolicy: 'on-request' }]);
  }
  const response = await fetch(url, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ approvalsReviewer: 'unknown' }) });
  assert.equal(response.status, 400);
  assert.equal(update.mock.callCount(), 3);
  const models = t.mock.method(providerModelsService, 'getProviderModels', async () => ({ OPTIONS: [], DEFAULT: 'test-model' }));
  const modelsUrl = `http://127.0.0.1:${address.port}/codex/models`;
  assert.equal((await fetch(`${modelsUrl}?refresh=true`)).status, 200);
  assert.deepEqual(models.mock.calls.at(-1)?.arguments, ['codex', true]);
  assert.equal((await fetch(modelsUrl)).status, 200);
  assert.deepEqual(models.mock.calls.at(-1)?.arguments, ['codex', false]);
  assert.equal((await fetch(`${modelsUrl}?refresh=invalid`)).status, 400);
  assert.equal(models.mock.callCount(), 2);
});
