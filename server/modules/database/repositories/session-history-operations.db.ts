import { getConnection } from '@/modules/database/connection.js';
import type { ProviderHistorySnapshot, SessionHistoryOperation, ProviderSubmissionReceipt } from '@/shared/index.js';

/** Application history coordination records operation intent before calling native mutations. */
export const sessionHistoryOperationsDb = {
  get(operationId: string): { operation: SessionHistoryOperation; before?: ProviderHistorySnapshot; providerReceipt?: ProviderSubmissionReceipt; sendReceipt?: ProviderSubmissionReceipt; cancellationReceipts: ProviderSubmissionReceipt[] } | undefined {
    const row = getConnection().prepare('SELECT payload, before_snapshot, provider_receipt, send_receipt, cancellation_receipts FROM session_history_operations WHERE operation_id = ?').get(operationId) as { payload: string; before_snapshot: string | null; provider_receipt: string | null; send_receipt: string | null; cancellation_receipts: string | null } | undefined;
    if (!row) return;
    return { operation: JSON.parse(row.payload), before: row.before_snapshot ? JSON.parse(row.before_snapshot) : undefined, providerReceipt: row.provider_receipt ? JSON.parse(row.provider_receipt) : undefined, sendReceipt: row.send_receipt ? JSON.parse(row.send_receipt) : undefined, cancellationReceipts: row.cancellation_receipts ? JSON.parse(row.cancellation_receipts) : [] };
  },
  /** History coordinator retains each queue cancellation receipt until the native request has settled. */
  setCancellationReceipts(operationId: string, receipts: ProviderSubmissionReceipt[]): void {
    getConnection().prepare('UPDATE session_history_operations SET cancellation_receipts = ? WHERE operation_id = ?').run(JSON.stringify(receipts), operationId);
  },
  save(operation: SessionHistoryOperation, before?: ProviderHistorySnapshot, providerReceipt?: ProviderSubmissionReceipt, sendReceipt?: ProviderSubmissionReceipt): void {
    getConnection().prepare(`INSERT INTO session_history_operations (operation_id, session_id, payload, before_snapshot, provider_receipt, send_receipt) VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(operation_id) DO UPDATE SET payload = excluded.payload, before_snapshot = COALESCE(excluded.before_snapshot, before_snapshot), provider_receipt = COALESCE(excluded.provider_receipt, provider_receipt), send_receipt = COALESCE(excluded.send_receipt, send_receipt), updated_at = CURRENT_TIMESTAMP`)
      .run(operation.operationId, operation.sessionId, JSON.stringify(operation), before ? JSON.stringify(before) : null, providerReceipt ? JSON.stringify(providerReceipt) : null, sendReceipt ? JSON.stringify(sendReceipt) : null);
  },
  latest(sessionId: string): SessionHistoryOperation | null {
    const row = getConnection().prepare('SELECT payload FROM session_history_operations WHERE session_id = ? ORDER BY rowid DESC LIMIT 1').get(sessionId) as { payload: string } | undefined;
    return row ? JSON.parse(row.payload) : null;
  },
  pending(): SessionHistoryOperation[] {
    const rows = getConnection().prepare('SELECT payload FROM session_history_operations').all() as Array<{ payload: string }>;
    return rows.map((row) => JSON.parse(row.payload) as SessionHistoryOperation).filter((operation) => operation.status === 'submitting' || operation.status === 'unknown' || operation.sendStatus === 'submitting' || operation.sendStatus === 'unknown' || operation.needsReconciliation);
  },
};
