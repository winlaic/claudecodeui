import { getConnection } from '@/modules/database/connection.js';
import type { SessionMigrationRecord } from '@/shared/index.js';

/** Provider migration coordination restores official subprocess outcomes without replaying an apply command. */
export const sessionMigrationOperationsDb = {
  get(operationId: string): SessionMigrationRecord | undefined {
    const row = getConnection().prepare('SELECT payload FROM session_migration_operations WHERE operation_id = ?').get(operationId) as { payload: string } | undefined;
    return row ? JSON.parse(row.payload) : undefined;
  },
  save(record: SessionMigrationRecord): void {
    getConnection().prepare(`INSERT INTO session_migration_operations (operation_id, session_id, payload) VALUES (?, ?, ?)
      ON CONFLICT(operation_id) DO UPDATE SET payload = excluded.payload`).run(record.operation.operationId, record.operation.sessionId, JSON.stringify(record));
  },
  latest(sessionId: string): SessionMigrationRecord | null {
    const row = getConnection().prepare('SELECT payload FROM session_migration_operations WHERE session_id = ? ORDER BY rowid DESC LIMIT 1').get(sessionId) as { payload: string } | undefined;
    return row ? JSON.parse(row.payload) : null;
  },
  pending(): SessionMigrationRecord[] {
    return (getConnection().prepare('SELECT payload FROM session_migration_operations').all() as Array<{ payload: string }>).map((row) => JSON.parse(row.payload) as SessionMigrationRecord)
      .filter((record) => ['submitting', 'unknown'].includes(record.operation.status) || record.operation.needsReconciliation);
  },
};
