import { getConnection } from '@/modules/database/connection.js';
import type { ProviderSessionMetadata, ProviderSubmissionReceipt, SessionMetadataOperation } from '@/shared/index.js';

/** Metadata coordination persists intent and private RPC identity before the native writer can change state. */
export const sessionMetadataOperationsDb = {
  get(operationId: string): { operation: SessionMetadataOperation; before: ProviderSessionMetadata; existed: boolean; receipt?: ProviderSubmissionReceipt } | undefined {
    const row = getConnection().prepare('SELECT payload, before_snapshot, existed, provider_receipt FROM session_metadata_operations WHERE operation_id = ?').get(operationId) as { payload: string; before_snapshot: string; existed: number; provider_receipt: string | null } | undefined;
    return row ? { operation: JSON.parse(row.payload), before: JSON.parse(row.before_snapshot), existed: Boolean(row.existed), receipt: row.provider_receipt ? JSON.parse(row.provider_receipt) : undefined } : undefined;
  },
  save(operation: SessionMetadataOperation, before?: ProviderSessionMetadata, existed?: boolean, receipt?: ProviderSubmissionReceipt): void {
    getConnection().prepare(`INSERT INTO session_metadata_operations (operation_id, session_id, payload, before_snapshot, existed, provider_receipt) VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(operation_id) DO UPDATE SET payload = excluded.payload, provider_receipt = COALESCE(excluded.provider_receipt, provider_receipt), updated_at = CURRENT_TIMESTAMP`)
      .run(operation.operationId, operation.sessionId, JSON.stringify(operation), before ? JSON.stringify(before) : '{}', existed ? 1 : 0, receipt ? JSON.stringify(receipt) : null);
  },
  latest(sessionId: string): SessionMetadataOperation | null {
    const row = getConnection().prepare('SELECT payload FROM session_metadata_operations WHERE session_id = ? ORDER BY rowid DESC LIMIT 1').get(sessionId) as { payload: string } | undefined;
    return row ? JSON.parse(row.payload) : null;
  },
  pending(): SessionMetadataOperation[] {
    return (getConnection().prepare('SELECT payload FROM session_metadata_operations').all() as Array<{ payload: string }>).map((row) => JSON.parse(row.payload) as SessionMetadataOperation)
      .filter((operation) => operation.status === 'submitting' || operation.status === 'unknown' || operation.needsReconciliation);
  },
};
