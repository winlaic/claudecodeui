import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';

import { publishSessionQuestionNotification } from '@/modules/websocket/services/session-notification-broadcast.service.js';
import { connectedClients } from '@/modules/websocket/services/websocket-state.service.js';
import type { AsyncQuestionMessage } from '@/shared/index.js';

afterEach(() => connectedClients.clear());

test('new pending questions use stable identities; resolved questions are not announced', () => {
  const frames: Array<Record<string, unknown>> = [];
  connectedClients.add({ readyState: 1, send: value => { frames.push(JSON.parse(value)); } });
  const message: AsyncQuestionMessage = { sessionId: 'app-session', threadId: 'native-thread', messageId: 'question-id', createdAt: new Date().toISOString(), status: 'pending', questions: [] };
  publishSessionQuestionNotification(message);
  publishSessionQuestionNotification(message);
  publishSessionQuestionNotification({ ...message, status: 'answered' });
  publishSessionQuestionNotification({ ...message, status: 'revoked' });
  assert.equal(frames.length, 2);
  assert.equal(frames[0].kind, 'session_questioned');
  assert.equal(frames[0].sessionId, 'app-session');
  assert.equal(frames[0].notificationId, frames[1].notificationId);
});
