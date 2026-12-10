import { CodexSubagentHistoryProvider } from '@/modules/providers/list/codex/codex-subagent-history.provider.js';
import { CodexSessionSearchProvider } from '@/modules/providers/list/codex/codex-session-search.provider.js';
import { CodexHistoryMigrationProvider } from '@/modules/providers/list/codex/codex-history-migration.provider.js';
import { CodexSessionRunsProvider } from '@/modules/providers/list/codex/codex-session-runs.provider.js';
import { CodexMutationReceiptsProvider } from '@/modules/providers/list/codex/codex-mutation-receipts.provider.js';
import { codexSessionActivities } from '@/modules/providers/list/codex/codex-session-activities.provider.js';
import { CodexTitleProvider } from '@/modules/providers/list/codex/codex-title.provider.js';
import { codexSessionMetadata } from '@/modules/providers/list/codex/codex-session-metadata.provider.js';
import { AbstractProvider } from '@/modules/providers/shared/base/abstract.provider.js';
import { CodexProviderAuth } from '@/modules/providers/list/codex/codex-auth.provider.js';
import { CodexForkProvider } from '@/modules/providers/list/codex/codex-fork.provider.js';
import { CodexProviderModels } from '@/modules/providers/list/codex/codex-models.provider.js';
import { codexRuntime } from '@/modules/providers/list/codex/codex-runtime.provider.js';
import { CodexMcpProvider } from '@/modules/providers/list/codex/codex-mcp.provider.js';
import { CodexSessionSynchronizer } from '@/modules/providers/list/codex/codex-session-synchronizer.provider.js';
import { CodexSessionsProvider } from '@/modules/providers/list/codex/codex-sessions.provider.js';
import { CodexSkillsProvider } from '@/modules/providers/list/codex/codex-skills.provider.js';
import { CodexHistoryOperations } from '@/modules/providers/list/codex/codex-history-operations.provider.js';
import { CodexQueueProvider } from '@/modules/providers/list/codex/codex-queue.provider.js';
import type { IProviderAuth, IProviderFork, IProviderModels, IProviderRuntime, IProviderSessionSynchronizer, IProviderSkills, IProviderSessions } from '@/shared/index.js';

export class CodexProvider extends AbstractProvider {
  readonly runtime: IProviderRuntime = codexRuntime;
  readonly models: IProviderModels = new CodexProviderModels();
  readonly mcp = new CodexMcpProvider();
  readonly auth: IProviderAuth = new CodexProviderAuth();
  readonly skills: IProviderSkills = new CodexSkillsProvider();
  readonly sessions: IProviderSessions = new CodexSessionsProvider();
  readonly fork: IProviderFork = new CodexForkProvider();
  readonly historyOperations = new CodexHistoryOperations();
  readonly mutationReceipts = new CodexMutationReceiptsProvider();
  readonly sessionTitles = new CodexTitleProvider();
  readonly sessionMetadata = codexSessionMetadata;
  readonly sessionQueue = new CodexQueueProvider();
  readonly sessionActivities = codexSessionActivities;
  readonly sessionRuns = new CodexSessionRunsProvider();
  readonly historyMigration = new CodexHistoryMigrationProvider();
  readonly sessionSearch = new CodexSessionSearchProvider();
  readonly subagentHistory = new CodexSubagentHistoryProvider();
  readonly sessionSynchronizer: IProviderSessionSynchronizer = new CodexSessionSynchronizer();

  constructor() {
    super('codex');
  }
}
