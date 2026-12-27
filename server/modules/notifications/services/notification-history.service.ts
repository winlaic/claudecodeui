import { sessionNotificationsDb } from '@/modules/database/index.js';
import { broadcastToConnectedClients } from '@/modules/realtime/index.js';
import type { SessionNotificationNotice } from '@/shared/index.js';

function announceHistoryChange(): void {
  // History clients refetch their own authenticated endpoint; no other user's persisted rows are broadcast.
  try { broadcastToConnectedClients(JSON.stringify({ kind: 'notification_history_changed' })); }
  catch (error) { console.error('[Notifications] History change broadcast failed', error); }
}

/** Notification orchestration records before broadcasting; the history routes expose only the authenticated user's entries. */
export const notificationHistoryService = {
  /** Input receipts capture this before dispatch and commit it only after native input acceptance. */
  inputReceipt(userId: unknown, sessionId: string): () => void {
    const id = Number(userId);
    if (!Number.isSafeInteger(id) || id <= 0) return () => {};
    let through: number;
    try { through = sessionNotificationsDb.latestSequence(id); }
    catch (error) { console.error('[Notifications] Could not capture read boundary', error); return () => {}; }
    return () => {
      try { if (sessionNotificationsDb.readSession(id, sessionId, through)) announceHistoryChange(); }
      catch (error) { console.error('[Notifications] Could not mark conversation read', error); }
    };
  },
  /** Resolved question/permission occurrences are removed for every account that received that exact request. */
  resolve(occurrenceId: string) {
    // Creation also runs in a microtask; let an immediately answered request record before retracting it.
    queueMicrotask(() => {
      try { if (sessionNotificationsDb.resolveOccurrence(occurrenceId)) announceHistoryChange(); }
      catch (error) { console.error('[Notifications] Could not retract resolved request', error); }
    });
  },
  /** Gateway permission resolution uses each provider's existing occurrence identity. */
  resolveRequest(provider: string, sessionId: string, requestId: string) {
    for (const kind of ['permission', 'question', 'elicitation']) notificationHistoryService.resolve(`${provider}:${kind}:${sessionId}:${requestId}`);
    if (provider === 'codex') notificationHistoryService.resolve(`permission:${sessionId}:${requestId}`);
  },
  record(userId: number, notice: SessionNotificationNotice, createdAt: string) { return sessionNotificationsDb.append(userId, notice, createdAt); },
  list(userId: number, limit = 50, cursor?: number) { return sessionNotificationsDb.list(userId, limit, cursor); },
  clear(userId: number) { const result = sessionNotificationsDb.clear(userId); announceHistoryChange(); return result; },
  remove(userId: number, sequence: number) { const removed = sessionNotificationsDb.remove(userId, sequence); if (removed) announceHistoryChange(); return { removed }; },
};
