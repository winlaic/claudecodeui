import { getConnection } from '@/modules/database/connection.js';
import type { ProviderHistorySnapshot, SessionHistoryOperation } from '@/shared/types.js';

/** Application history coordination records operation intent before calling native mutations. */
export const sessionHistoryOperationsDb = {
  get(operationId: string): { operation: SessionHistoryOperation; before?: ProviderHistorySnapshot } | undefined {
    const row = getConnection().prepare('SELECT payload, before_snapshot FROM session_history_operations WHERE operation_id = ?').get(operationId) as { payload: string; before_snapshot: string | null } | undefined;
    if (!row) return;
    return { operation: JSON.parse(row.payload), before: row.before_snapshot ? JSON.parse(row.before_snapshot) : undefined };
  },
  save(operation: SessionHistoryOperation, before?: ProviderHistorySnapshot): void {
    getConnection().prepare(`INSERT INTO session_history_operations (operation_id, session_id, payload, before_snapshot) VALUES (?, ?, ?, ?)
      ON CONFLICT(operation_id) DO UPDATE SET payload = excluded.payload, before_snapshot = COALESCE(excluded.before_snapshot, before_snapshot), updated_at = CURRENT_TIMESTAMP`)
      .run(operation.operationId, operation.sessionId, JSON.stringify(operation), before ? JSON.stringify(before) : null);
  },
  latest(sessionId: string): SessionHistoryOperation | null {
    const row = getConnection().prepare('SELECT payload FROM session_history_operations WHERE session_id = ? ORDER BY rowid DESC LIMIT 1').get(sessionId) as { payload: string } | undefined;
    return row ? JSON.parse(row.payload) : null;
  },
  pending(): SessionHistoryOperation[] {
    const rows = getConnection().prepare('SELECT payload FROM session_history_operations').all() as Array<{ payload: string }>;
    return rows.map((row) => JSON.parse(row.payload) as SessionHistoryOperation).filter((operation) => operation.status === 'submitting' || operation.status === 'unknown' || operation.sendStatus === 'submitting' || operation.sendStatus === 'unknown');
  },
};
