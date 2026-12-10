import { getConnection } from '@/modules/database/connection.js';
import type { SessionNativeRunRecord } from '@/shared/index.js';

/** Native run coordinator persists submission identity and outcome without scheduling another model request. */
export const sessionNativeRunOperationsDb = {
  get(operationId: string): SessionNativeRunRecord | undefined {
    const row = getConnection().prepare('SELECT payload FROM session_native_run_operations WHERE operation_id = ?').get(operationId) as { payload: string } | undefined;
    return row ? JSON.parse(row.payload) : undefined;
  },
  save(record: SessionNativeRunRecord): void {
    getConnection().prepare(`INSERT INTO session_native_run_operations (operation_id, session_id, payload) VALUES (?, ?, ?)
      ON CONFLICT(operation_id) DO UPDATE SET payload = excluded.payload`).run(record.operation.operationId, record.operation.sessionId, JSON.stringify(record));
  },
  latest(sessionId: string): SessionNativeRunRecord | null {
    const row = getConnection().prepare("SELECT payload FROM session_native_run_operations WHERE session_id = ? OR json_extract(payload, '$.sourceSessionId') = ? ORDER BY rowid DESC LIMIT 1").get(sessionId, sessionId) as { payload: string } | undefined;
    return row ? JSON.parse(row.payload) : null;
  },
  pending(): SessionNativeRunRecord[] {
    return (getConnection().prepare('SELECT payload FROM session_native_run_operations').all() as Array<{ payload: string }>).map((row) => JSON.parse(row.payload) as SessionNativeRunRecord)
      .filter((record) => ['submitting', 'running', 'unknown'].includes(record.operation.status) || record.operation.needsReconciliation);
  },
};
