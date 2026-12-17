import { randomUUID } from 'node:crypto';

import { broadcastToConnectedClients } from '@/modules/websocket/services/websocket-state.service.js';
import type { AsyncQuestionMessage, NormalizedMessage } from '@/shared/index.js';

function publish(sessionId: string, notificationId: string, kind: 'session_completed' | 'session_questioned', provider?: string): void {
  try {
    broadcastToConnectedClients(JSON.stringify({ kind, sessionId, provider, notificationId, timestamp: Date.now() }));
  } catch (error) {
    // Notification delivery must never prevent the provider event from settling its run.
    console.error('[SessionNotifications] Broadcast failed', error);
  }
}

/** Used by the run registry to announce a confirmed successful completion beyond that run's subscribers. */
export function publishSessionCompletionNotification(message: NormalizedMessage): void {
  if (!message.sessionId || message.aborted || message.success === false
    || (message.exitCode !== undefined && message.exitCode !== 0)) return;
  publish(message.sessionId, randomUUID(), 'session_completed', message.provider);
}

/** Used by the run registry to announce a new user approval/input request to every workspace. */
export function publishSessionPermissionNotification(message: NormalizedMessage): void {
  if (!message.sessionId || typeof message.requestId !== 'string') return;
  publish(message.sessionId, `permission:${message.sessionId}:${message.requestId}`, 'session_questioned', message.provider);
}

/** Used by providers' live Codex events only; history hydration deliberately never publishes a new-question notice. */
export function publishSessionQuestionNotification(message: AsyncQuestionMessage): void {
  if (message.status !== 'pending') return;
  publish(message.sessionId, `question:${message.sessionId}:${message.messageId}`, 'session_questioned', 'codex');
}
