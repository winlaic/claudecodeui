import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { closeConnection, initializeDatabase, sessionsDb } from '@/modules/database/index.js';
import { handleChatConnection } from '@/modules/websocket/services/chat-websocket.service.js';
import { chatRunRegistry } from '@/modules/websocket/services/chat-run-registry.service.js';
import { connectedClients } from '@/modules/websocket/services/websocket-state.service.js';
import type { AnyRecord } from '@/shared/index.js';

const SESSION_ID = 'steer-session';
const MESSAGE_ID = '0b5c3f8e-6d1a-4c2b-9e7f-1a2b3c4d5e6f';

function createFakeSocket() {
  const socket = new EventEmitter() as EventEmitter & {
    readyState: number;
    frames: Array<Record<string, unknown>>;
    send: (data: string) => void;
  };
  socket.readyState = 1;
  socket.frames = [];
  socket.send = (data: string) => socket.frames.push(JSON.parse(data) as Record<string, unknown>);
  return socket;
}

type SteerCall = { provider: string; sessionId: string; command: string; options: AnyRecord };

/**
 * A gateway whose runtime accepts or refuses every steer as `accepts` says.
 * `running` decides whether the session has a chat run in progress.
 */
async function withGateway(
  { accepts, running, received = false, duringSteer }: { accepts: boolean; running: boolean; received?: boolean; duringSteer?: () => void },
  runTest: (context: { socket: ReturnType<typeof createFakeSocket>; steers: SteerCall[]; sends: Array<{ content: string; options: AnyRecord }> }) => Promise<void>,
): Promise<void> {
  const previousDatabasePath = process.env.DATABASE_PATH;
  const tempDirectory = await mkdtemp(path.join(os.tmpdir(), 'chat-steer-'));

  closeConnection();
  process.env.DATABASE_PATH = path.join(tempDirectory, 'auth.db');
  await initializeDatabase();

  const steers: SteerCall[] = [];
  const sends: Array<{ content: string; options: AnyRecord }> = [];
  const socket = createFakeSocket();

  try {
    sessionsDb.createAppSession(SESSION_ID, 'claude', tempDirectory);
    if (running) {
      chatRunRegistry.startRun({
        appSessionId: SESSION_ID,
        provider: 'claude',
        providerSessionId: null,
        connection: null,
        userId: 1,
      });
    }

    handleChatConnection(
      socket as never,
      { user: { id: 1 } } as never,
      {
        runtime: {
          hasRuntime: () => true,
          hasInput: async () => received,
          run: async (_provider: string, content: string, options: AnyRecord) => { sends.push({ content, options }); },
          steer: async (provider: string, sessionId: string, command: string, options: AnyRecord) => {
            steers.push({ provider, sessionId, command, options });
            duringSteer?.();
            return accepts;
          },
        } as never,
      },
    );

    await runTest({ socket, steers, sends });
  } finally {
    connectedClients.clear();
    chatRunRegistry.clearAll();
    closeConnection();
    if (previousDatabasePath === undefined) {
      delete process.env.DATABASE_PATH;
    } else {
      process.env.DATABASE_PATH = previousDatabasePath;
    }
    await rm(tempDirectory, { recursive: true, force: true });
  }
}

/** The handler is async and the socket listener does not await it. */
const settle = () => new Promise((resolve) => { setTimeout(resolve, 30); });

for (const received of [true, false]) test(`an explicit ordinary-send receipt lookup never submits again (received: ${received})`, async () => {
  await withGateway({ accepts: true, running: false, received }, async ({ socket, sends, steers }) => {
    socket.emit('message', JSON.stringify({ type: 'chat.reconcile-input', sessionId: SESSION_ID, options: { messageId: MESSAGE_ID } }));
    await settle();
    assert.deepEqual(sends, []); assert.deepEqual(steers, []);
    const receipt = socket.frames.find(frame => frame.kind === 'chat_input_outcome');
    assert.equal(receipt?.outcome, received ? 'delivered' : 'unknown');
    assert.equal(receipt?.messageId, MESSAGE_ID);
  });
});

test('chat.steer hands the message to the session\'s provider runtime', async () => {
  await withGateway({ accepts: true, running: true }, async ({ socket, steers }) => {
    socket.emit('message', JSON.stringify({
      type: 'chat.steer',
      sessionId: SESSION_ID,
      messageId: MESSAGE_ID,
      content: 'change course',
    }));
    await settle();

    assert.equal(steers.length, 1);
    // The provider comes from the session row, never from the frame.
    assert.equal(steers[0].provider, 'claude');
    assert.equal(steers[0].sessionId, SESSION_ID);
    assert.equal(steers[0].command, 'change course');
    assert.equal(steers[0].options.messageId, MESSAGE_ID);
    assert.deepEqual(steers[0].options.images, []);
    assert.deepEqual(steers[0].options.files, []);
    // The sender learns it was taken; the echo comes later on the run stream.
    assert.equal(socket.frames.length, 1);
    assert.equal(socket.frames[0].kind, 'chat_steer_accepted');
    assert.equal(socket.frames[0].messageId, MESSAGE_ID);
    assert.equal(socket.frames[0].sessionId, SESSION_ID);
  });
});

for (const attached of [false, true]) test(`accepted steer streams the echo and reply once (already attached: ${attached})`, async () => {
  await withGateway({
    accepts: true, running: true,
    duringSteer() {
      // Native runtimes may publish the user item before the steer RPC resolves.
      chatRunRegistry.getRun(SESSION_ID)!.writer.send({ kind: 'text', role: 'user', id: MESSAGE_ID, content: 'hi' });
    },
  }, async ({ socket }) => {
    const run = chatRunRegistry.getRun(SESSION_ID)!;
    const original = createFakeSocket();
    chatRunRegistry.attachConnection(SESSION_ID, original as never);
    run.writer.send({ kind: 'text', id: 'earlier', content: 'before steer' });
    if (attached) chatRunRegistry.attachConnection(SESSION_ID, socket as never);
    socket.emit('message', JSON.stringify({ type: 'chat.steer', sessionId: SESSION_ID, messageId: MESSAGE_ID, content: 'hi' }));
    await settle();
    run.writer.send({ kind: 'text', role: 'assistant', id: 'reply', content: 'hello' });
    assert.deepEqual(socket.frames.filter(frame => frame.kind === 'text').map(frame => frame.id), [MESSAGE_ID, 'reply']);
    assert.deepEqual(original.frames.map(frame => frame.id), ['earlier', MESSAGE_ID, 'reply']);
  });
});

test('a refused steer does not add its sender to the run audience', async () => {
  await withGateway({
    accepts: false, running: true,
    duringSteer() {
      chatRunRegistry.getRun(SESSION_ID)!.writer.send({ kind: 'text', content: 'during' });
      throw new Error('refused');
    },
  }, async ({ socket }) => {
    socket.emit('message', JSON.stringify({ type: 'chat.steer', sessionId: SESSION_ID, messageId: MESSAGE_ID, content: 'hi' }));
    await settle();
    chatRunRegistry.getRun(SESSION_ID)!.writer.send({ kind: 'text', content: 'later' });
    assert.deepEqual(socket.frames.map(frame => frame.code), ['STEER_FAILED']);
  });
});

test('a steer with no running turn starts an ordinary send using the same message identity', async () => {
  await withGateway({ accepts: true, running: false }, async ({ socket, steers, sends }) => {
    socket.emit('message', JSON.stringify({ type: 'chat.steer', sessionId: SESSION_ID, messageId: MESSAGE_ID, content: 'hi' }));
    await settle();

    assert.equal(steers.length, 0, 'never reaches the runtime');
    assert.equal(sends.length, 1);
    assert.equal(sends[0].content, 'hi');
    assert.equal(sends[0].options.messageId, MESSAGE_ID);
    assert.equal(socket.frames.at(-1)?.kind, 'chat_steer_accepted');
    assert.equal(socket.frames.at(-1)?.delivered, true);
    assert.equal(socket.frames.at(-1)?.messageId, MESSAGE_ID);
    assert.equal(socket.frames.at(-1)?.sessionId, SESSION_ID);
  });
});

test('a rejected steer waits for completion and starts an ordinary send without a race error', async () => {
  await withGateway({ accepts: false, running: true }, async ({ socket, steers, sends }) => {
    socket.emit('message', JSON.stringify({ type: 'chat.steer', sessionId: SESSION_ID, messageId: MESSAGE_ID, content: 'hi' }));
    await settle();

    assert.equal(steers.length, 1);
    assert.equal(sends.length, 0);
    chatRunRegistry.getRun(SESSION_ID)!.writer.send({ kind: 'text', content: 'prior turn' });
    assert.equal(socket.frames.length, 0);
    chatRunRegistry.completeRun(SESSION_ID, { exitCode: 0 });
    await settle();
    assert.equal(sends.length, 1);
    assert.equal(sends[0].options.messageId, MESSAGE_ID);
    assert.equal(socket.frames.at(-1)?.kind, 'chat_steer_accepted');
    assert.ok(socket.frames.every(frame => !frame.code));
    assert.equal(socket.frames.at(-1)?.messageId, MESSAGE_ID);
  });
});

test('an invalid message id is refused without inventing another submission identity', async () => {
  await withGateway({ accepts: true, running: true }, async ({ steers, socket }) => {
    socket.emit('message', JSON.stringify({ type: 'chat.steer', sessionId: SESSION_ID, messageId: '../etc', content: 'hi' }));
    await settle();

    assert.equal(steers.length, 0);
    assert.equal(socket.frames.at(-1)?.code, 'INVALID_MESSAGE_ID');
    assert.equal(socket.frames.at(-1)?.messageId, '../etc');
  });
});

test('an empty steer is refused before it reaches the runtime', async () => {
  await withGateway({ accepts: true, running: true }, async ({ socket, steers }) => {
    socket.emit('message', JSON.stringify({ type: 'chat.steer', sessionId: SESSION_ID, messageId: MESSAGE_ID, content: '   ' }));
    await settle();

    assert.equal(steers.length, 0);
    assert.equal(socket.frames.at(-1)?.code, 'MESSAGE_REQUIRED');
  });
});
