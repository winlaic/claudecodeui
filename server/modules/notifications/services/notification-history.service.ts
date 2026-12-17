import { sessionNotificationsDb } from '@/modules/database/index.js';
import { broadcastToConnectedClients } from '@/modules/websocket/index.js';
import type { SessionNotificationNotice } from '@/shared/index.js';

function announceHistoryChange(): void {
  // History clients refetch their own authenticated endpoint; no other user's persisted rows are broadcast.
  try { broadcastToConnectedClients(JSON.stringify({ kind: 'notification_history_changed' })); }
  catch (error) { console.error('[Notifications] History change broadcast failed', error); }
}

/** Notification orchestration records before broadcasting; the history routes expose only the authenticated user's entries. */
export const notificationHistoryService = {
  record(userId: number, notice: SessionNotificationNotice, createdAt: string) { return sessionNotificationsDb.append(userId, notice, createdAt); },
  list(userId: number, limit = 50, cursor?: number) { return sessionNotificationsDb.list(userId, limit, cursor); },
  clear(userId: number) { const result = sessionNotificationsDb.clear(userId); announceHistoryChange(); return result; },
  remove(userId: number, sequence: number) { const removed = sessionNotificationsDb.remove(userId, sequence); if (removed) announceHistoryChange(); return { removed }; },
};
