import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';

import type { ProviderSubmissionReceipt, CodexRequestIdentity } from '@/shared/index.js';
import { CodexRpcTransport } from '@/modules/providers/list/codex/codex-rpc.transport.js';
import { CodexConnectionService } from '@/modules/providers/list/codex/codex-connection.service.js';
import { AppError } from '@/shared/index.js';

async function fixture() {
  const parent = path.resolve('tmp/rpc-transport-tests');
  await fs.mkdir(parent, { recursive: true });
  const root = await fs.mkdtemp(path.join(parent, 'run-'));
  const script = path.join(root, 'rpc.cjs');
  await fs.writeFile(script, `
const readline = require('node:readline');
const pending = new Map();
const send = (frame) => process.stdout.write(JSON.stringify(frame) + '\\n');
readline.createInterface({input:process.stdin}).on('line', line => {
  const message = JSON.parse(line);
  if (!message.method) {
    const request = pending.get(message.id);
    if (request) { pending.delete(message.id); send({id:message.id,result:message.result}); }
    return;
  }
  if (!('id' in message)) return;
  if (message.method === 'collision') {
    pending.set(message.id,message);
    send({id:message.id,method:'item/tool/requestUserInput',params:{threadId:message.params.threadId}});
    return;
  }
  const reply = () => send({id:message.id,result:{pid:process.pid,value:message.params?.value}});
  if (message.method === 'delayed') setTimeout(reply,100);
  else if (message.method === 'initialize' && process.env.INIT_DELAY) setTimeout(reply,100);
  else reply();
});
`);
  return { launch: { command: process.execPath, args: [script], env: { ...process.env } }, close: () => fs.rm(root, { recursive: true, force: true }) };
}

test('transport keeps colliding server IDs separate and routes requests to their own thread', async (t) => {
  const fake = await fixture();
  const transport = new CodexRpcTransport(fake.launch);
  t.after(async () => { await transport.close(); await fake.close(); });
  const handled: string[] = [];
  for (const threadId of ['A', 'B']) transport.onRequest((id) => { handled.push(threadId); transport.respond(id, { owner: threadId }); }, threadId);
  assert.deepEqual(await Promise.all(['B', 'A'].map((threadId) => transport.call('collision', { threadId }))), [{ owner: 'B' }, { owner: 'A' }]);
  assert.deepEqual(handled, ['B', 'A']);
});

test('transport timeout is explicitly uncertain and late replies do not settle subsequent requests', async (t) => {
  const fake = await fixture();
  const transport = new CodexRpcTransport(fake.launch, 20);
  t.after(async () => { await transport.close(); await fake.close(); });
  // Wait for process startup separately from the deliberately short RPC deadline.
  await new Promise((resolve) => setTimeout(resolve, 100));
  await assert.rejects(transport.call('delayed', { value: 'late' }), (error: unknown) => error instanceof AppError && error.code === 'CODEX_APP_SERVER_TIMEOUT');
  assert.equal((await transport.call('who', { value: 'current' }) as { value: string }).value, 'current');
  await new Promise((resolve) => setTimeout(resolve, 120));
  assert.equal((await transport.call('who', { value: 'after' }) as { value: string }).value, 'after');
});

test('connection leases share a process only for the same effective runtime identity', async (t) => {
  const fake = await fixture();
  const manager = new CodexConnectionService(5000);
  t.after(async () => { await manager.closeAll(); await fake.close(); });
  const pid = (owner: string) => manager.withConnection(fake.launch, async ({ call }) => (await call('who', {}) as { pid: number }).pid, undefined, owner);
  const simultaneous = await Promise.all([pid('user-a'), pid('user-a')]);
  assert.equal(simultaneous[0], simultaneous[1]);
  assert.equal(await pid('user-a'), simultaneous[0]);
  assert.notEqual(await pid('user-b'), simultaneous[0]);
});

test('canceling a shared handshake releases only the canceled caller', async (t) => {
  const fake = await fixture();
  fake.launch.env.INIT_DELAY = '1';
  const manager = new CodexConnectionService(5000);
  t.after(async () => { await manager.closeAll(); await fake.close(); });
  const canceled = new AbortController();
  const first = manager.withConnection(fake.launch, async () => 'unexpected', canceled.signal, 'shared-user');
  const rejection = assert.rejects(first, (error: unknown) => error instanceof AppError && error.code === 'CODEX_APP_SERVER_ABORTED');
  const second = manager.withConnection(fake.launch, async ({ call }) => call('who', {}), undefined, 'shared-user');
  canceled.abort();
  await rejection;
  assert.equal(typeof (await second as { pid: number }).pid, 'number');
});


test('a timed-out mutation retains a late response receipt until the application releases it', async (t) => {
  const fake = await fixture();
  const transport = new CodexRpcTransport(fake.launch, 20);
  t.after(async () => { await transport.close(); await fake.close(); });
  await new Promise((resolve) => setTimeout(resolve, 100));
  let receipt!: ProviderSubmissionReceipt;
  await assert.rejects(transport.call('delayed', {}, (value) => { receipt = value; }), { code: 'CODEX_APP_SERVER_TIMEOUT' });
  const identity = receipt.payload as CodexRequestIdentity;
  assert.equal(transport.requestOutcome(identity.requestId), 'pending');
  await new Promise((resolve) => setTimeout(resolve, 120));
  assert.equal(transport.requestOutcome(identity.requestId), 'succeeded');
  transport.releaseReceipt(identity.requestId);
  assert.equal(transport.requestOutcome(identity.requestId), 'unknown');
});

test('receipt recovery proves a retired local writer is closed without signalling it', async (t) => {
  const fake = await fixture();
  const manager = new CodexConnectionService(5000);
  t.after(async () => { await manager.closeAll(); await fake.close(); });
  let receipt!: ProviderSubmissionReceipt;
  await manager.withConnection(fake.launch, async (connection) => { await connection.call('who', {}, (value) => { receipt = value; }); }, undefined, 'configured-account');
  assert.equal(manager.requestOutcome(receipt), 'succeeded');
  manager.releaseReceipt(receipt);
  assert.equal(manager.requestOutcome(receipt), 'unknown');
  await manager.closeAll();
  assert.equal(manager.requestOutcome(receipt), 'closed');
});

test('native store maintenance rejects active leases and serializes maintenance with connection admission', async (t) => {
  const fake = await fixture(); const manager = new CodexConnectionService(5000);
  t.after(async () => { await manager.closeAll(); await fake.close(); });
  let unpin!: () => void;
  await manager.withConnection(fake.launch, async (connection) => { unpin = connection.retain!(); }, undefined, 'configured-account');
  await assert.rejects(manager.withMaintenance(fake.launch, async () => undefined), { code: 'CODEX_ACCOUNT_BUSY' }); unpin();
  const order: string[] = []; let finish!: () => void;
  const held = new Promise<void>((resolve) => { finish = resolve; });
  const first = manager.withMaintenance(fake.launch, async () => { order.push('first'); await held; order.push('first-done'); });
  const second = manager.withMaintenance(fake.launch, async () => { order.push('second'); });
  const read = manager.withConnection(fake.launch, async () => { order.push('read'); }, undefined, 'configured-account');
  for (let attempt = 0; attempt < 100 && !order.includes('first'); attempt++) await new Promise((resolve) => setTimeout(resolve, 5));
  assert.deepEqual(order, ['first']); finish(); await Promise.all([first, second, read]);
  assert.deepEqual(order, ['first', 'first-done', 'second', 'read']);
});
