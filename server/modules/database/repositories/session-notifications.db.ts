import { getConnection } from '@/modules/database/connection.js';
import type { SessionNotificationHistoryPage, SessionNotificationNotice, SessionNotificationRecord } from '@/shared/index.js';

type Row = { sequence: number; payload: string; created_at: string };
function readRow(row: Row): SessionNotificationRecord {
  return { ...JSON.parse(row.payload) as SessionNotificationNotice, sequence: row.sequence, createdAt: row.created_at };
}

/** Notifications owns presentation and delivery; this repository persists user-scoped occurrences and stable cursor pages. */
export const sessionNotificationsDb = {
  append(userId: number, notice: SessionNotificationNotice, createdAt: string): SessionNotificationRecord | null {
    const db = getConnection();
    return db.transaction(() => {
      const row = db.prepare(`INSERT INTO session_notifications (user_id, occurrence_id, payload, created_at)
        VALUES (?, ?, ?, ?) ON CONFLICT(user_id, occurrence_id) DO NOTHING RETURNING sequence, payload, created_at`)
        .get(userId, notice.id, JSON.stringify(notice), createdAt) as Row | undefined;
      if (!row) return null;
      // Independent pending questions must remain visible until their own request is resolved.
      if (notice.event !== 'question') db.prepare(`UPDATE session_notifications SET payload = NULL WHERE user_id = ? AND sequence < ? AND payload IS NOT NULL
        AND json_extract(payload, '$.sessionId') = ? AND json_extract(payload, '$.provider') = ? AND json_extract(payload, '$.event') = ?`)
        .run(userId, row.sequence, notice.sessionId, notice.provider, notice.event);
      return readRow(row);
    })();
  },
  latestSequence(userId: number): number {
    return (getConnection().prepare('SELECT COALESCE(MAX(sequence), 0) AS sequence FROM session_notifications WHERE user_id = ?')
      .get(userId) as { sequence: number }).sequence;
  },
  readSession(userId: number, sessionId: string, through: number): boolean {
    return getConnection().prepare(`UPDATE session_notifications SET payload = NULL WHERE user_id = ? AND sequence <= ? AND payload IS NOT NULL
      AND json_extract(payload, '$.sessionId') = ?
      AND (json_extract(payload, '$.event') != 'question' OR occurrence_id LIKE 'claude:hook:notification:%')`).run(userId, through, sessionId).changes > 0;
  },
  resolveOccurrence(occurrenceId: string): boolean {
    return getConnection().prepare('UPDATE session_notifications SET payload = NULL WHERE occurrence_id = ? AND payload IS NOT NULL')
      .run(occurrenceId).changes > 0;
  },
  list(userId: number, limit: number, cursor?: number): SessionNotificationHistoryPage {
    const rows = getConnection().prepare(`SELECT sequence, payload, created_at FROM session_notifications
      WHERE user_id = ? AND payload IS NOT NULL AND (? IS NULL OR sequence < ?) ORDER BY sequence DESC LIMIT ?`)
      .all(userId, cursor ?? null, cursor ?? null, limit + 1) as Row[];
    const notifications = rows.slice(0, limit).map(readRow);
    const hasMore = rows.length > limit;
    const { total } = getConnection().prepare('SELECT COUNT(*) AS total FROM session_notifications WHERE user_id = ? AND payload IS NOT NULL')
      .get(userId) as { total: number };
    return { notifications, total, hasMore, ...(hasMore ? { nextCursor: notifications.at(-1)!.sequence } : {}) };
  },
  clear(userId: number): { clearedThrough: number } {
    const db = getConnection();
    return db.transaction(() => {
      const row = db.prepare('SELECT COALESCE(MAX(sequence), 0) AS sequence FROM session_notifications WHERE user_id = ?').get(userId) as { sequence: number };
      // Remove content while retaining its occurrence receipt: delayed/replayed events cannot resurrect cleared history.
      db.prepare('UPDATE session_notifications SET payload = NULL WHERE user_id = ? AND payload IS NOT NULL AND sequence <= ?').run(userId, row.sequence);
      return { clearedThrough: row.sequence };
    })();
  },
  remove(userId: number, sequence: number): boolean {
    return getConnection().prepare('UPDATE session_notifications SET payload = NULL WHERE user_id = ? AND sequence = ? AND payload IS NOT NULL')
      .run(userId, sequence).changes > 0;
  },
};
