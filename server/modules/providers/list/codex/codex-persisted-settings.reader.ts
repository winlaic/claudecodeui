import { codexRolloutStorage } from '@/modules/providers/list/codex/codex-rollout-storage.js';
import type { AnyRecord, ProviderSessionMetadata, ProviderSessionSettings } from '@/shared/index.js';
import { readObjectRecord } from '@/shared/index.js';

function projectSettings(snapshot: AnyRecord): ProviderSessionSettings {
  const collaboration = readObjectRecord(snapshot.collaboration_mode);
  const mode = collaboration?.mode;
  // Native turn_context uses effort, while thread_settings_applied uses reasoning_effort.
  const effort = snapshot.effort ?? snapshot.reasoning_effort ?? readObjectRecord(collaboration?.settings)?.reasoning_effort;
  const approvalPolicy = snapshot.approval_policy;
  const reviewer = snapshot.approvals_reviewer;
  const sandbox = readObjectRecord(snapshot.sandbox_policy)?.type;
  const permissions = readObjectRecord(snapshot.active_permission_profile)?.id
    ?? (sandbox === 'danger-full-access' ? ':danger-full-access' : sandbox === 'workspace-write' ? ':workspace' : undefined);
  return {
    model: typeof snapshot.model === 'string' ? snapshot.model : undefined,
    effort: typeof effort === 'string' ? effort : null,
    serviceTier: typeof snapshot.service_tier === 'string' ? snapshot.service_tier : null,
    mode: mode === 'default' || mode === 'plan' ? mode : undefined,
    approvalPolicy: approvalPolicy === 'never' || approvalPolicy === 'on-request' || approvalPolicy === 'untrusted' ? approvalPolicy : undefined,
    approvalsReviewer: reviewer === 'user' || reviewer === 'auto_review' || reviewer === 'guardian_subagent' ? reviewer : undefined,
    permissions: typeof permissions === 'string' ? permissions : undefined,
  };
}

/** Metadata uses native persisted checkpoints when its connection has no live settings; reading never loads or runs the thread. */
export const codexPersistedSettingsReader = {
  async read(filePath: string | null, threadId: string): Promise<{ settings?: ProviderSessionSettings; lastTurn?: ProviderSessionMetadata['lastTurn'] }> {
    if (!filePath) return {};
    let sourceId: string | undefined;
    let owned: ProviderSessionSettings | undefined;
    let applied: ProviderSessionSettings | undefined;
    let turn: ProviderSessionSettings | undefined;
    let lastTurn: ProviderSessionMetadata['lastTurn'];
    for await (const line of codexRolloutStorage.readLines(filePath)) {
      let entry: AnyRecord | undefined;
      try { entry = readObjectRecord(JSON.parse(line)) ?? undefined; } catch { continue; }
      const payload = readObjectRecord(entry?.payload);
      if (entry?.type === 'session_meta') {
        sourceId = typeof payload?.id === 'string' ? payload.id : undefined;
      } else if (entry?.type === 'event_msg' && payload?.type === 'thread_settings_applied') {
        // Frozen fork history may contain another owner's settings. Match the
        // native resume rule: owned updates outrank a running turn's context.
        if (payload.thread_id === threadId || (payload.thread_id == null && sourceId === threadId)) {
          const snapshot = readObjectRecord(payload.thread_settings);
          if (snapshot) {
            applied = projectSettings(snapshot);
            if (payload.thread_id === threadId) owned = applied;
          }
        } else if (payload.thread_id != null) {
          // An unattributed checkpoint before a foreign owner cannot replace
          // this thread's last owned checkpoint (the native resume boundary).
          applied = owned;
        }
      } else if (entry?.type === 'turn_context' && payload && sourceId === threadId) {
        turn = projectSettings(payload);
        if (typeof payload.turn_id === 'string') lastTurn = { id: payload.turn_id, settings: turn };
      }
    }
    return { settings: applied ?? turn, lastTurn };
  },
};
