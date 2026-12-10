import { getConnection } from '@/modules/database/connection.js';
import type { ProviderSubmissionReceipt, SessionQueueOperation, SessionQueueSnapshot } from '@/shared/index.js';

/** Provider queue coordination uses immutable command IDs and private receipt journals across reconnects. */
export const sessionQueueOperationsDb = {
  get(operationId: string): { operation: SessionQueueOperation; before?: SessionQueueSnapshot; providerReceipt?: ProviderSubmissionReceipt } | undefined {
    const row = getConnection().prepare('SELECT payload, before_snapshot, provider_receipt FROM session_queue_operations WHERE operation_id = ?').get(operationId) as { payload: string; before_snapshot: string | null; provider_receipt: string | null } | undefined;
    return row ? { operation: JSON.parse(row.payload), before: row.before_snapshot ? JSON.parse(row.before_snapshot) : undefined, providerReceipt: row.provider_receipt ? JSON.parse(row.provider_receipt) : undefined } : undefined;
  },
  save(operation: SessionQueueOperation, before?: SessionQueueSnapshot, providerReceipt?: ProviderSubmissionReceipt): void {
    getConnection().prepare(`INSERT INTO session_queue_operations (operation_id, session_id, kind, queued_input_id, client_id, status, needs_reconciliation, payload, before_snapshot, provider_receipt)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(operation_id) DO UPDATE SET status = excluded.status, needs_reconciliation = excluded.needs_reconciliation, queued_input_id = excluded.queued_input_id,
        payload = excluded.payload, before_snapshot = COALESCE(excluded.before_snapshot, before_snapshot), provider_receipt = COALESCE(excluded.provider_receipt, provider_receipt), updated_at = CURRENT_TIMESTAMP`)
      .run(operation.operationId, operation.sessionId, operation.kind, operation.queuedInputId ?? null, operation.clientId ?? null, operation.status, operation.needsReconciliation ? 1 : 0,
        JSON.stringify(operation), before ? JSON.stringify(before) : null, providerReceipt ? JSON.stringify(providerReceipt) : null);
  },
  list(sessionId: string): SessionQueueOperation[] {
    return (getConnection().prepare('SELECT payload FROM session_queue_operations WHERE session_id = ? ORDER BY rowid DESC LIMIT 50').all(sessionId) as Array<{ payload: string }>).map((row) => JSON.parse(row.payload));
  },
  pending(): SessionQueueOperation[] {
    return (getConnection().prepare("SELECT payload FROM session_queue_operations WHERE status IN ('submitting', 'unknown') OR needs_reconciliation = 1").all() as Array<{ payload: string }>).map((row) => JSON.parse(row.payload));
  },
};
