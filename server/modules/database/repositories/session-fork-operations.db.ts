import { getConnection } from '@/modules/database/connection.js';
import type { SessionForkOperationRecord } from '@/shared/index.js';

/** Providers preserve creation identity independently of source deletion and native RPC completion. */
export const sessionForkOperationsDb = {
  get(operationId: string): SessionForkOperationRecord | undefined {
    const row = getConnection().prepare('SELECT payload FROM session_fork_operations WHERE operation_id = ?').get(operationId) as { payload: string } | undefined;
    return row ? JSON.parse(row.payload) : undefined;
  },
  save(record: SessionForkOperationRecord): void {
    getConnection().prepare(`INSERT INTO session_fork_operations (operation_id, session_id, payload) VALUES (?, ?, ?)
      ON CONFLICT(operation_id) DO UPDATE SET payload = excluded.payload`).run(record.operation.operationId, record.operation.sessionId, JSON.stringify(record));
  },
  list(sessionId: string): SessionForkOperationRecord[] {
    return (getConnection().prepare('SELECT payload FROM session_fork_operations WHERE session_id = ? ORDER BY rowid DESC').all(sessionId) as Array<{ payload: string }>).map((row) => JSON.parse(row.payload));
  },
  pending(): SessionForkOperationRecord[] {
    return (getConnection().prepare('SELECT payload FROM session_fork_operations').all() as Array<{ payload: string }>).map((row) => JSON.parse(row.payload) as SessionForkOperationRecord)
      .filter((record) => record.operation.status === 'submitting' || record.operation.status === 'unknown' || record.operation.needsReconciliation);
  },
};
