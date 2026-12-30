import { codexAppServer } from '@/modules/providers/list/codex/codex-app-server.client.js';
import { CodexProtocolClient } from '@/modules/providers/list/codex/codex-protocol.client.js';

async function readWindows() {
  return codexAppServer.withConnection(async connection => {
    const response = await new CodexProtocolClient(connection).call('account/rateLimits/read', { excludeResetCreditDetails: true });
    const limits = response.rateLimitsByLimitId?.codex ?? response.rateLimits;
    // Only expose the configured account's ordinary Codex windows. Other buckets may represent separate products.
    if (!limits || (limits.limitId && limits.limitId !== 'codex')) return [];
    return [limits.primary, limits.secondary].flatMap(window => {
      if (!window || !Number.isFinite(window.usedPercent)) return [];
      return [{
        usedPercent: Math.min(100, Math.max(0, window.usedPercent)),
        windowDurationMins: window.windowDurationMins ?? null,
        resetsAt: window.resetsAt ?? null,
      }];
    });
  }, AbortSignal.timeout(12_000));
}

let pending: ReturnType<typeof readWindows> | undefined;

/** Provider routes share concurrent reads across tabs without persisting account metadata or credentials. */
export function readCodexUsageWindows() {
  pending ??= readWindows().finally(() => { pending = undefined; });
  return pending;
}
