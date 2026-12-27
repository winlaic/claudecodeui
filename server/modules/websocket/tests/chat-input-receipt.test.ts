import assert from 'node:assert/strict';
import test from 'node:test';

import { createChatInputReceipt } from '@/modules/websocket/services/chat-input-receipt.service.js';
import { notificationHistoryService } from '@/modules/notifications/index.js';
import { AppError, type AnyRecord } from '@/shared/index.js';

function harness() {
  const messages: AnyRecord[] = [];
  const receipt = createChatInputReceipt('session', 'input', { send: raw => messages.push(raw as AnyRecord) });
  return { receipt, messages, outcomes: () => messages.filter(message => message.kind === 'chat_input_outcome') };
}

test('structured native failures reach the composer without parsing transcript text', () => {
  const { receipt, outcomes } = harness();
  receipt.rejected(new AppError('writer conflict', { code: 'CODEX_THREAD_WRITER_CONFLICT', details: { threadId: 'native' } }), false);
  assert.equal(outcomes()[0].outcome, 'refused');
  assert.equal(outcomes()[0].errorCode, 'CODEX_THREAD_WRITER_CONFLICT');
  assert.deepEqual(outcomes()[0].errorDetails, { threadId: 'native' });
});

test('an explicit pre-submission failure emits one refusal and no transcript error', () => {
  const { receipt, messages, outcomes } = harness();
  receipt.rejected(new Error('thread native-thread already has an active writer'), false);
  receipt.writer.send({ kind: 'error', content: 'thread native-thread already has an active writer' });
  receipt.writer.send({ kind: 'complete', success: false });
  receipt.finish();
  assert.deepEqual(outcomes().map(message => [message.messageId, message.outcome]), [['input', 'refused']]);
  assert.equal(outcomes()[0].error, 'thread native-thread already has an active writer');
  assert.equal(messages.some(message => message.kind === 'error'), false);
  assert.equal(messages.some(message => message.kind === 'complete'), true);
});

test('serialization is not acceptance and uncertain execution preserves the input', () => {
  const { receipt, outcomes } = harness();
  let submitted = false;
  const options: AnyRecord = { onInputSubmitted: () => { submitted = true; } };
  receipt.attach(options);
  options.onInputSubmitted();
  assert.equal(submitted, true);
  assert.deepEqual(outcomes(), []);
  receipt.rejected(new Error('connection closed'), true);
  receipt.finish();
  assert.deepEqual(outcomes().map(message => message.outcome), ['unknown']);
});

test('acceptance is reported once, retains existing callbacks, and later model errors stay in history', () => {
  const { receipt, messages, outcomes } = harness();
  const called: string[] = [];
  const options: AnyRecord = { onTurnAccepted: () => called.push('turn'), onUserInputAccepted: () => called.push('user') };
  receipt.attach(options);
  options.onTurnAccepted('turn'); options.onUserInputAccepted();
  options.onTurnRejected(new Error('model failed'), true);
  receipt.writer.send({ kind: 'error', content: 'model failed' }); receipt.finish();
  assert.deepEqual(called, ['turn', 'user']);
  assert.deepEqual(outcomes().map(message => message.outcome), ['accepted']);
  assert.equal(messages.some(message => message.kind === 'error'), true);
});

test('a successful legacy adapter confirms at completion and a failed one remains uncertain', () => {
  const success = harness(); success.receipt.finish();
  assert.deepEqual(success.outcomes().map(message => message.outcome), ['accepted']);
  const failure = harness(); failure.receipt.writer.send({ kind: 'error', content: 'provider unavailable' }); failure.receipt.finish();
  assert.deepEqual(failure.outcomes().map(message => message.outcome), ['unknown']);
});

test('the receipt writer preserves class-based session identity and reconnection methods', () => {
  class Writer {
    sessionId = 'original'; updates = 0;
    send() {}
    setSessionId(id: string) { this.sessionId = id; }
    getSessionId() { return this.sessionId; }
    updateWebSocket() { this.updates += 1; }
  }
  const original = new Writer();
  const receipt = createChatInputReceipt('session', 'input', original);
  receipt.writer.setSessionId?.('native');
  receipt.writer.updateWebSocket?.({ readyState: 1, send() {} });
  assert.equal(original.sessionId, 'native');
  assert.equal(receipt.writer.getSessionId?.(), 'native');
  assert.equal(original.updates, 1);
});

test('notifications are acknowledged only once after input acceptance, never after submission or refusal', t => {
  const markRead = t.mock.fn();
  const capture = t.mock.method(notificationHistoryService, 'inputReceipt', () => markRead);
  const success = harness();
  const options: AnyRecord = {};
  success.receipt.attach(options);
  assert.equal(capture.mock.callCount(), 1);
  assert.equal(markRead.mock.callCount(), 0);
  options.onUserInputAccepted(); options.onTurnAccepted(); success.receipt.finish();
  assert.equal(markRead.mock.callCount(), 1);
  const failure = harness();
  failure.receipt.rejected(new Error('refused'), false); failure.receipt.finish();
  assert.equal(markRead.mock.callCount(), 1);
});
