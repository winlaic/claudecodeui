import { randomUUID } from 'node:crypto';

// web-push has no bundled declarations; its public API is constrained at the delivery boundary below.
// @ts-ignore
import webPush from 'web-push';

import { notificationPreferencesDb, pushSubscriptionsDb } from '@/modules/database/index.js';
import { broadcastToConnectedClients } from '@/modules/websocket/index.js';
import type { AsyncQuestionMessage, NotificationEvent, SessionNotificationPayload } from '@/shared/index.js';
import { readObjectRecord } from '@/shared/index.js';
import { sendDesktopNotification } from '@/modules/notifications/services/desktop-notification-clients.service.js';
import { webhookNotificationsService } from '@/modules/notifications/services/webhook-notifications.service.js';
import { notificationHistoryService } from '@/modules/notifications/services/notification-history.service.js';
import { normalizeNotificationSession, projectSessionNotification } from '@/modules/notifications/services/session-notification.service.js';

// A bounded occurrence ledger replaces time-window filtering. Repeated delivery of the same
// request is suppressed, while each separately completed run has a fresh ID.
const deliveredOccurrences = new Set<string>();
const MAX_DELIVERED_OCCURRENCES = 2048;

/** Used by providers and settings to create one occurrence shared by every notification channel. */
export function createNotificationEvent(input: Partial<NotificationEvent> & { provider: string }): NotificationEvent {
  const kind = input.kind ?? 'info';
  return {
    id: input.id ?? (kind === 'action_required' && input.dedupeKey ? input.dedupeKey : randomUUID()),
    provider: input.provider, sessionId: input.sessionId ?? null, kind, code: input.code ?? 'generic.info',
    meta: input.meta ?? {}, severity: input.severity ?? 'info', dedupeKey: input.dedupeKey ?? null,
    requiresUserAction: input.requiresUserAction ?? false, createdAt: input.createdAt ?? new Date().toISOString(),
  };
}

function readEvent(value: unknown): NotificationEvent | undefined {
  const record = readObjectRecord(value);
  if (!record || typeof record.provider !== 'string') return;
  return createNotificationEvent(record as Partial<NotificationEvent> & { provider: string });
}

/** Used by channel delivery and tests; projects the same project title and two-line conversation/type body for all system channels. */
export function buildNotificationPayload(value: unknown): SessionNotificationPayload {
  const event = normalizeNotificationSession(readEvent(value) ?? createNotificationEvent({ provider: 'system' }));
  const notice = projectSessionNotification(event);
  const labels = { question: 'Action required', finished: 'Agent finished', stopped: 'Agent stopped', failed: 'Run failed' };
  return {
    title: notice?.projectName ?? 'CloudCLI',
    body: notice ? `${notice.sessionName}\n${labels[notice.event]}` : event.code === 'push.enabled' ? 'Push notifications are now enabled!' : 'You have a new notification',
    data: { sessionId: event.sessionId, code: event.code, provider: event.provider,
      sessionName: notice?.sessionName ?? null, tag: `cloudcli:${event.id}`, ...(notice ? { notice } : {}) },
  };
}

async function sendWebPushPayload(userId: number, payload: SessionNotificationPayload): Promise<void> {
  const subscriptions = pushSubscriptionsDb.getSubscriptions(userId);
  const results = await Promise.allSettled(subscriptions.map(subscription => webPush.sendNotification({
    endpoint: subscription.endpoint, keys: { p256dh: subscription.keys_p256dh, auth: subscription.keys_auth },
  }, JSON.stringify(payload))));
  for (let index = 0; index < results.length; index++) {
    const result = results[index];
    if (result.status !== 'rejected') continue;
    const status = result.reason?.statusCode;
    if (status === 404 || status === 410) pushSubscriptionsDb.removeSubscription(subscriptions[index].endpoint);
    else console.error('[Notifications] Web Push delivery failed', { status: status ?? null, error: String(result.reason?.message ?? result.reason) });
  }
}

/** Used by providers and settings; filters once, then fans one occurrence out to live clients, Web Push, desktop and webhooks. */
export function notifyUserIfEnabled({ userId, event: value }: { userId: unknown; event: unknown }): void {
  const numericUserId = Number(userId);
  const source = readEvent(value);
  if (!Number.isInteger(numericUserId) || numericUserId <= 0 || !source) return;
  queueMicrotask(() => {
    try { dispatchNotification(numericUserId, source); }
    catch (error) { console.error('[Notifications] Event delivery failed', error); }
  });
}

function dispatchNotification(numericUserId: number, source: NotificationEvent): void {
  const event = normalizeNotificationSession(source);
  const preferences = notificationPreferencesDb.getPreferences(numericUserId);
  const enabled = event.kind === 'action_required' ? preferences.events.actionRequired
    : event.kind === 'stop' ? preferences.events.stop : event.kind === 'error' ? preferences.events.error : true;
  if (!enabled) return;
  const occurrence = `${numericUserId}:${event.id}`;
  if (deliveredOccurrences.has(occurrence)) return;
  deliveredOccurrences.add(occurrence);
  if (deliveredOccurrences.size > MAX_DELIVERED_OCCURRENCES) deliveredOccurrences.delete(deliveredOccurrences.values().next().value!);
  const payload = buildNotificationPayload(event);
  // Realtime cards and background delivery consume this same projection, never transcript events.
  if (payload.data.notice) {
    const record = notificationHistoryService.record(numericUserId, payload.data.notice, event.createdAt);
    if (!record) return;
    payload.data.notice = record;
    try { broadcastToConnectedClients(JSON.stringify({ kind: 'session_notification', sessionId: event.sessionId, provider: event.provider, notice: payload.data.notice })); }
    catch (error) { console.error('[Notifications] Live delivery failed', error); }
  }
  const systemEnabled = preferences.channels.browser ?? preferences.channels.webPush;
  if (systemEnabled && preferences.channels.webPush) void sendWebPushPayload(numericUserId, payload).catch(error => console.error('[Notifications] Push delivery failed', error));
  if (preferences.channels.desktop) sendDesktopNotification(numericUserId, payload);
  void webhookNotificationsService.sendForEvent({ userId: numericUserId, event }).catch(error => console.error('[Notifications] Webhook delivery failed', error));
}

/** Used by provider runtimes for each distinct successful or interrupted run. */
export function notifyRunStopped({ userId, provider, sessionId = null, stopReason = 'completed', sessionName = null }: {
  userId: unknown; provider: string; sessionId?: string | null; stopReason?: string; sessionName?: string | null;
}): void {
  notifyUserIfEnabled({ userId, event: createNotificationEvent({ provider, sessionId, kind: 'stop', code: 'run.stopped', meta: { stopReason, sessionName } }) });
}

/** Used by provider runtimes for background work finishing after its foreground turn. */
export function notifyBackgroundWorkCompleted({ userId, provider, sessionId = null, sessionName = null }: {
  userId: unknown; provider: string; sessionId?: string | null; sessionName?: string | null;
}): void {
  notifyUserIfEnabled({ userId, event: createNotificationEvent({ provider, sessionId, kind: 'stop', code: 'run.background_completed', meta: { sessionName } }) });
}

/** Used by provider runtimes for failures; error detail remains in the chat, while notices use a concise type label. */
export function notifyRunFailed({ userId, provider, sessionId = null, error, sessionName = null }: {
  userId: unknown; provider: string; sessionId?: string | null; error: unknown; sessionName?: string | null;
}): void {
  const message = error instanceof Error ? error.message : String(error ?? 'Unknown error');
  notifyUserIfEnabled({ userId, event: createNotificationEvent({ provider, sessionId, kind: 'error', code: 'run.failed', meta: { error: message, sessionName }, severity: 'error' }) });
}

/** Used by live Codex question projection only; history hydration deliberately never sends notices. */
export function notifySessionQuestion(userId: unknown, message: AsyncQuestionMessage): void {
  if (message.status !== 'pending') return;
  notifyUserIfEnabled({ userId, event: createNotificationEvent({ provider: 'codex', sessionId: message.sessionId,
    kind: 'action_required', code: 'permission.required', dedupeKey: `question:${message.sessionId}:${message.messageId}`, requiresUserAction: true }) });
}
