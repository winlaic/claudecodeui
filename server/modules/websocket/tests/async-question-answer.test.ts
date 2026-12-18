import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';

import { closeConnection, initializeDatabase, sessionsDb } from '@/modules/database/index.js';
import { asyncQuestionsService } from '@/modules/providers/index.js';
import { answerAsyncQuestions } from '@/modules/websocket/services/async-question-answer.service.js';
import type { AnyRecord } from '@/shared/types.js';
import { AppError, formatQuestionReply } from '@/shared/utils.js';

type AnswerRuntime = Parameters<typeof answerAsyncQuestions>[1];

async function fixture(run: (sessionId: string) => Promise<void>): Promise<void> {
  await mkdir('tmp', { recursive: true });
  const directory = await mkdtemp(path.resolve('tmp/async-question-'));
  const previous = process.env.DATABASE_PATH;
  closeConnection();
  process.env.DATABASE_PATH = path.join(directory, 'auth.db');
  try {
    await initializeDatabase();
    sessionsDb.createAppSession('question-session', 'codex', directory);
    sessionsDb.assignProviderSessionId('question-session', 'native-thread');
    asyncQuestionsService.record('question-session', 'native-thread', 'message-1', [{ title: 'Which approach?', options: ['A', 'B'] }, { title: 'Any constraints?' }]);
    await run('question-session');
  } finally {
    closeConnection();
    if (previous === undefined) delete process.env.DATABASE_PATH; else process.env.DATABASE_PATH = previous;
    await rm(directory, { recursive: true, force: true });
  }
}

const reply = { sessionId: 'question-session', questionMessageId: 'message-1', submissionId: '0b5c3f8e-6d1a-4c2b-9e7f-1a2b3c4d5e6f', answers: ['A with revision', 'Keep the architecture'] };
const noError = (_session: string, _message: string, error: string) => { throw new Error(error); };

test('active answer uses steer, canonical question IDs and one atomic admission across tabs', async () => fixture(async (sessionId) => {
  const calls: AnyRecord[] = [];
  const runtime = { getActiveTurnId: () => 'turn-1', steer: async (_provider: string, _session: string, command: string, options: AnyRecord) => { calls.push({ command, options }); return true; } } as AnswerRuntime;
  const idle = async () => { throw new Error('Must not start a turn'); };
  await Promise.all([answerAsyncQuestions(reply, runtime, idle, noError), answerAsyncQuestions({ ...reply, submissionId: '12345678-1234-1234-1234-123456789012' }, runtime, idle, noError)]);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].options.expectedTurnId, 'turn-1');
  const payload = JSON.parse(calls[0].command.match(/<send_user_message_question_reply>([\s\S]*?)<\/send_user_message_question_reply>/)[1]);
  assert.equal(payload[0].questionItemId, JSON.stringify(['request_user_input_async', 'message-1', 0]));
  assert.equal(payload[1].questionItemId, JSON.stringify(['request_user_input_async', 'message-1', 1]));
  assert.equal(asyncQuestionsService.list(sessionId)[0].status, 'answered');
  assert.equal(formatQuestionReply(calls[0].command), 'Which approach?\nA with revision\n\nAny constraints?\nKeep the architecture');
}));

test('idle answer starts on the same session and is only marked answered after native acceptance', async () => fixture(async (sessionId) => {
  const runtime: AnswerRuntime = { getActiveTurnId: () => null, steer: async () => { throw new Error('Must not steer an idle thread'); } };
  await answerAsyncQuestions(reply, runtime, async (id, _command, options) => {
    assert.equal(id, sessionId);
    assert.equal(asyncQuestionsService.list(sessionId)[0].status, 'submitting');
    options.onTurnAccepted('turn-2');
    return { started: true, error: null };
  }, noError);
  assert.equal(asyncQuestionsService.list(sessionId)[0].status, 'answered');
  closeConnection();
  await initializeDatabase();
  assert.equal(asyncQuestionsService.list(sessionId)[0].status, 'answered', 'persists across restart');
}));

test('uncertain steering retains answers and admission; reconnect can reconcile an accepted reply', async () => fixture(async (sessionId) => {
  let calls = 0;
  const runtime = { getActiveTurnId: () => 'turn-1', steer: async () => { calls++; throw new AppError('unknown', { code: 'STEER_UNKNOWN' }); } } as unknown as AnswerRuntime;
  const idle = async () => { throw new Error('Unknown acceptance must not start another turn'); };
  await answerAsyncQuestions(reply, runtime, idle, noError);
  await answerAsyncQuestions(reply, runtime, idle, noError);
  assert.equal(calls, 1);
  const message = asyncQuestionsService.list(sessionId)[0];
  assert.equal(message.status, 'submitting');
  assert.deepEqual(message.answers, reply.answers);
  asyncQuestionsService.observeReply(sessionId, asyncQuestionsService.encode(message));
  assert.equal(asyncQuestionsService.list(sessionId)[0].status, 'answered');
}));

test('definitive turn end can select idle; a different active turn cannot', async () => fixture(async (sessionId) => {
  let turnId: string | null = 'turn-1';
  let starts = 0;
  const runtime = { getActiveTurnId: () => turnId, steer: async () => { turnId = 'turn-2'; return false; } } as unknown as AnswerRuntime;
  await answerAsyncQuestions(reply, runtime, async () => { starts++; return { started: true, error: null }; }, noError);
  assert.equal(starts, 0);
  assert.equal(asyncQuestionsService.list(sessionId)[0].status, 'pending');
  runtime.steer = async () => { turnId = null; return false; };
  await answerAsyncQuestions(reply, runtime, async (_id, _command, options) => { starts++; options.onTurnAccepted(); return { started: true, error: null }; }, noError);
  assert.equal(starts, 1);
  assert.equal(asyncQuestionsService.list(sessionId)[0].status, 'answered');
}));

test('foreign thread and partial answers are rejected without sending anything', async () => fixture(async (sessionId) => {
  const errors: string[] = [];
  const report = (_id: string, _message: string, error: string) => { errors.push(error); };
  const runtime = {} as AnswerRuntime;
  const idle = async () => { throw new Error('Must not send'); };
  await answerAsyncQuestions({ ...reply, answers: ['only one'] }, runtime, idle, report);
  assert.equal(asyncQuestionsService.list(sessionId)[0].status, 'pending');
  sessionsDb.assignProviderSessionId(sessionId, 'foreign-thread');
  await answerAsyncQuestions(reply, runtime, idle, report);
  assert.equal(errors.length, 2);
}));

test('malformed reply examples cannot interrupt history or partially answer questions', async () => fixture(async sessionId => {
  const replies = asyncQuestionsService.list(sessionId)[0].questions.map(({ id }) => ({ questionItemId: id, answer: 'A' }));
  for (const invalid of [null, 42, {}, { questionItemId: 'id', answer: false }]) {
    const payload = JSON.stringify([...replies, invalid]);
    asyncQuestionsService.observeReply(sessionId, `<send_user_message_question_reply>${payload}</send_user_message_question_reply>`);
    assert.equal(asyncQuestionsService.list(sessionId)[0].status, 'pending');
  }
}));

test('idle resume rejects a missing question even before the watcher detects a rewind', async () => fixture(async sessionId => {
  const runtime: AnswerRuntime = { getActiveTurnId: () => null, steer: async () => false };
  await answerAsyncQuestions(reply, runtime, async (_id, _command, options) => {
    assert.throws(() => options.verifyQuestionHistory({ id: 'native-thread', turns: [] }), { code: 'QUESTION_RETIRED' });
    options.onTurnRejected(new Error('retired'), false);
    return { started: true, error: null };
  }, noError);
  assert.equal(asyncQuestionsService.list(sessionId)[0].status, 'retired');
}));

test('cancel before dispatch releases the group, disconnect after dispatch reserves it until receipt', async () => fixture(async sessionId => {
  const runtime: AnswerRuntime = { getActiveTurnId: () => null, steer: async () => false };
  let attempts = 0;
  const idle = async (_id: string, _command: string, options: AnyRecord) => {
    attempts++;
    options.verifyQuestionHistory({ id: 'native-thread', turns: [{ items: [{ type: 'agentMessage', id: 'message-1' }] }] });
    options.onTurnRejected(new AppError('disconnected', { code: 'CODEX_APP_SERVER_UNAVAILABLE', statusCode: 502 }), attempts > 1);
    return { started: true, error: null };
  };
  await answerAsyncQuestions(reply, runtime, idle, noError);
  assert.equal(asyncQuestionsService.list(sessionId)[0].status, 'pending');
  await answerAsyncQuestions(reply, runtime, idle, noError);
  await answerAsyncQuestions(reply, runtime, idle, noError);
  assert.equal(attempts, 2);
  const uncertain = asyncQuestionsService.list(sessionId)[0];
  assert.equal(uncertain.status, 'submitting');
  asyncQuestionsService.observeReply(sessionId, asyncQuestionsService.encode(uncertain));
  assert.equal(asyncQuestionsService.list(sessionId)[0].status, 'answered');
}));

test('claim and rejection publish increasing durable question revisions', async () => fixture(async sessionId => {
  const revisions: number[] = [];
  const stop = asyncQuestionsService.subscribe(message => revisions.push(message.revision ?? 0));
  try {
    const claimed = asyncQuestionsService.claim(sessionId, 'message-1', reply.submissionId, reply.answers);
    assert.ok(claimed);
    asyncQuestionsService.settle(claimed, 'pending', 'Retry');
    assert.deepEqual(revisions, [1, 2]);
    assert.equal(asyncQuestionsService.list(sessionId)[0].revision, 2);
  } finally {
    stop();
  }
}));
