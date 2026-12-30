import type { AnyRecord, BackgroundTaskSummary, CliVersionProbe, FetchHistoryOptions, FetchHistoryResult, LLMProvider, McpScope, NormalizedMessage, ProviderSkill, ProviderSkillListOptions, ProviderAuthStatus, ProviderCurrentActiveModel, ProviderModelsDefinition, ProviderMcpServer, ProviderSkillCreateInput, ProviderSkillRemoveInput, ProviderRuntimeContext, ProviderRuntimePermissionGateway, ProviderRuntimeWriter, ProviderNativeRunRequest, ProviderSessionActivity, ProviderPermissionProfile, SideQuestionOutcome, SideQuestionRequest, SideQuestionSink, UpsertProviderMcpServerInput, WorkflowAgentActivity, ProviderHistoryReference, ProviderHistorySnapshot, ProviderSessionMetadata, ProviderSessionSettings, SessionTitleRequest, ProviderQueuedInput, SessionRestoredInput, ProviderSubmissionReceipt, ProviderForkResult, ProviderNativeTurnState, SessionMigrationReport, ProviderSessionSearchPage, NativeSubagentHistoryAnchor, NativeSubagentHistoryPage, ProviderSubmissionOutcome } from '@/shared/types.js';

//----------------- PROVIDER CONTRACT INTERFACES ------------

/**
 * Live execution contract implemented by each provider SDK/CLI adapter.
 *
 * The provider registry owns this adapter as one facet of `IProvider`; runtime
 * execution context is supplied by the application service at call time.
 */
export interface IProviderRuntime {
  run(
    command: string,
    options: AnyRecord,
    writer: ProviderRuntimeWriter,
    context: ProviderRuntimeContext,
  ): Promise<unknown>;
  /** Queue and review dispatch share the provider's turn lifecycle without masquerading as ordinary prompts. */
  runSessionOperation?(request: ProviderNativeRunRequest, options: AnyRecord, writer: ProviderRuntimeWriter, context: ProviderRuntimeContext): Promise<unknown>;
  /** Bind native notifications before an operation can trigger an autonomous turn. Does not resume or send input. */
  observeSession?(options: AnyRecord, writer: ProviderRuntimeWriter, context: ProviderRuntimeContext): Promise<void>;
  abort(sessionId: string): boolean | Promise<boolean>;
  permissions?: ProviderRuntimePermissionGateway;
  /**
   * Sessions with background tasks still outstanding, whether or not their
   * turn has ended. Only a runtime that keeps its process open past a turn for
   * such work has anything to report; the others leave this undefined and the
   * running-sessions list falls back to chat runs alone.
   */
  listBackgroundWork?(): Array<{ sessionId: string; tasks: BackgroundTaskSummary[] }>;
  /**
   * Stops one outstanding background task. Resolves false when the session has
   * no live process or that process is not tracking the task — it already
   * settled, or the id was never one of its own. Rejects when the stop does
   * not take, so the caller can report it (`TASK_STOP_FAILED`).
   */
  stopBackgroundTask?(sessionId: string, taskId: string): Promise<boolean>;
  /**
   * Asks a side question on the provider runtime while a session is active.
   *
   * A provider with this method uses its native fork capability; one without it
   * falls back to the history path (the provider runtime service supplies the history
   * and drives the Claude adapter instead). This method never rejects: all outcomes
   * are returned as SideQuestionOutcome (done or error), never thrown.
   */
  askSideQuestion?(
    request: SideQuestionRequest,
    sink: SideQuestionSink,
    context: ProviderRuntimeContext,
  ): Promise<SideQuestionOutcome>;
  /**
   * Delivers a user message into the session's running turn instead of
   * starting a new one: the model reads it at its next tool-call boundary and
   * carries on, with nothing stopped. `options` carries the verified
   * `images`/`files` descriptors and the `messageId` (a UUID) the message is
   * tracked by. Resolves false when the session has no turn that
   * can still take it; the caller then sends it as an ordinary new turn. Only
   * a runtime that keeps its CLI's input open during a turn implements this.
   */
  steer?(sessionId: string, command: string, options: AnyRecord): Promise<boolean>;
  /** Native persisted receipts make retrying the same message after a turn transition safe. */
  hasInput?(sessionId: string, messageId: string, expectedThreadId: string | null): Promise<boolean>;
  /** Native active turn precondition exposed to subscribers; absent for providers without native turn IDs. */
  getActiveTurnId?(sessionId: string): string | null;
}

/**
 * Main provider contract for CLI and SDK integrations.
 *
 * Each concrete provider owns its MCP/auth handlers plus the provider-specific
 * logic for converting native events/history into the app's normalized shape.
 */
export interface IProvider {
  readonly id: LLMProvider;
  readonly runtime: IProviderRuntime;
  readonly models: IProviderModels;
  readonly mcp: IProviderMcp;
  readonly auth: IProviderAuth;
  readonly skills: IProviderSkills;
  readonly sessions: IProviderSessions;
  readonly sessionSynchronizer: IProviderSessionSynchronizer;
  /**
   * Transcript branching. Present only for providers that can materialise a
   * prefix of one conversation as an independent, resumable provider session;
   * its absence is what makes "fork session" unavailable.
   */
  readonly fork?: IProviderFork;
  /** Optional in-place history operations, separated from read-only transcript projection. */
  readonly historyOperations?: IProviderHistoryOperations;
  /** Native pending-input queue, distinct from application scheduled messages. */
  readonly sessionQueue?: IProviderSessionQueue;
  /** Native naming, visibility and future-turn settings; application ownership remains outside the adapter. */
  readonly sessionMetadata?: IProviderSessionMetadata;
  /** Optional isolated title generation, independent of the main conversation and metadata writes. */
  readonly sessionTitles?: IProviderSessionTitles;
  /** Private mutation receipts used to reconcile timed-out native requests. */
  readonly mutationReceipts?: IProviderMutationReceipts;
  /** Native background terminals and child agents, independent of foreground runtime ownership. */
  readonly sessionActivities?: IProviderSessionActivities;
  /** Authoritative native turn outcomes for durable model-operation recovery. */
  readonly sessionRuns?: IProviderSessionRuns;
  /** Explicit official conversion of legacy provider history. */
  readonly historyMigration?: IProviderHistoryMigration;
  /** Native message lookup and precise search-result hydration. */
  readonly sessionSearch?: IProviderSessionSearch;
  /** On-demand source-validated child timelines. */
  readonly subagentHistory?: IProviderSubagentHistory;
}

/** Session activity services query and stop native work only after validating its ownership. */
export interface IProviderSessionActivities {
  read(reference: ProviderHistoryReference): Promise<ProviderSessionActivity[]>;
  stop(reference: ProviderHistoryReference, activityId: string): Promise<boolean>;
}

/** Application journals query and release provider request receipts after durable reconciliation. */
export interface IProviderMutationReceipts {
  outcome(receipt: ProviderSubmissionReceipt): ProviderSubmissionOutcome;
  release(receipt: ProviderSubmissionReceipt): void;
}

/** Application title tasks request one isolated model title through an adapter. */
export interface IProviderSessionTitles {
  generate(request: SessionTitleRequest, signal: AbortSignal): Promise<string>;
}

/** Application session services consume native names, visibility and settings through this facet. */
export interface IProviderSessionMetadata {
  permissionProfiles(reference: ProviderHistoryReference): Promise<ProviderPermissionProfile[]>;
  /** Translate CloudCLI's common permission selector into this provider's native future-turn policy. */
  permissionModeSettings(permissionMode: string): ProviderSessionSettings;
  exists(reference: ProviderHistoryReference): Promise<boolean>;
  read(reference: ProviderHistoryReference): Promise<ProviderSessionMetadata>;
  rename(reference: ProviderHistoryReference, title: string, onSubmitted?: (receipt: ProviderSubmissionReceipt) => void): Promise<void>;
  archive(reference: ProviderHistoryReference, onSubmitted?: (receipt: ProviderSubmissionReceipt) => void): Promise<void>;
  restore(reference: ProviderHistoryReference, onSubmitted?: (receipt: ProviderSubmissionReceipt) => void): Promise<void>;
  delete(reference: ProviderHistoryReference, onSubmitted?: (receipt: ProviderSubmissionReceipt) => void): Promise<void>;
  updateSettings(reference: ProviderHistoryReference, settings: ProviderSessionSettings, onSubmitted?: (receipt: ProviderSubmissionReceipt) => void): Promise<void>;
}

/** Application history coordination cancels and inspects pending provider inputs through this facet. */
export interface IProviderSessionQueue {
  hasInput(reference: ProviderHistoryReference, clientId: string): Promise<boolean>;
  list(reference: ProviderHistoryReference): Promise<ProviderQueuedInput[]>;
  add(reference: ProviderHistoryReference, input: SessionRestoredInput, clientId: string, onSubmitted?: (receipt: ProviderSubmissionReceipt) => void): Promise<ProviderQueuedInput>;
  update(reference: ProviderHistoryReference, queuedInputId: string, input: SessionRestoredInput, onSubmitted?: (receipt: ProviderSubmissionReceipt) => void): Promise<ProviderQueuedInput>;
  reorder(reference: ProviderHistoryReference, queuedInputIds: string[], onSubmitted?: (receipt: ProviderSubmissionReceipt) => void): Promise<void>;
  remove(reference: ProviderHistoryReference, queuedInputId: string, onSubmitted?: (receipt: ProviderSubmissionReceipt) => void): Promise<void>;
}

/** Application history coordination consumes this provider-native mutation boundary. */
export interface IProviderHistoryOperations {
  inspect(reference: ProviderHistoryReference, targetTurnId?: string): Promise<ProviderHistorySnapshot>;
  revert(reference: ProviderHistoryReference, targetTurnId: string, onSubmitted: (receipt: ProviderSubmissionReceipt) => void, expectedTurnIds: readonly string[]): Promise<void>;
  hasInput(reference: ProviderHistoryReference, clientId: string): Promise<boolean>;
  readInput(reference: ProviderHistoryReference, turnId: string, itemId: string): Promise<SessionRestoredInput>;
}

// ---------------------------
//----------------- PROVIDER FORK INTERFACE ------------
/**
 * Transcript-branching contract for one provider.
 */
export interface IProviderFork {
  /**
   * Copies a session's transcript, up to and including `upToAnchorId` (the
   * whole conversation when omitted), into a brand-new provider session.
   *
   * Returns the new provider-native id and the path of the artifact it wrote,
   * so the caller can insert the database row before the filesystem watcher
   * notices the file and indexes it as an unrelated session.
   */
  forkSession(input: {
    providerSessionId: string;
    jsonlPath: string;
    /** The session's working directory — how providers scope a session lookup. */
    projectPath: string;
    upToAnchorId?: string;
    title?: string;
    onSubmitted?: (receipt: ProviderSubmissionReceipt) => void;
    onCreated?: (result: ProviderForkResult) => void;
  }): Promise<ProviderForkResult>;
}

// ---------------------------
//----------------- PROVIDER MODEL INTERFACE ------------
/**
 * Model catalog contract for one provider.
 *
 * Implementations supply CloudCLI's curated predefined models and can inspect
 * provider-native session state. The Providers service merges these immutable
 * source-controlled definitions with user-created SQLite rows at read time.
 */
export interface IProviderModels {
  /**
   * Returns the adapter catalog; refresh bypasses discovery caches when supported.
   */
  getSupportedModels(refresh?: boolean): Promise<ProviderModelsDefinition>;

  /**
   * Reads the model the provider itself believes one session is running with.
   *
   * Only consulted for sessions the app has never recorded a model for — a
   * session started directly in the provider CLI, for example. Selecting a
   * model in the app is persisted on the session row instead, so adapters here
   * are read-only and must fall back to the catalog default when the
   * provider-specific lookup finds nothing.
   */
  getCurrentActiveModel(sessionId?: string): Promise<ProviderCurrentActiveModel>;
}

// ---------------------------
//----------------- PROVIDER AUTH INTERFACE ------------
/**
 * Auth contract for one provider.
 *
 * Implementations should return a complete installation/authentication status
 * without throwing for normal "not installed" or "not authenticated" states.
 */
export interface IProviderAuth {
  /**
   * Checks whether the provider is installed and has usable credentials.
   */
  getStatus(): Promise<ProviderAuthStatus>;
  /**
   * Runs `--version` on the CLI this provider's chats use: the same check
   * `getStatus()` reports as `installed` and `installedVersion`, without the
   * credential lookup (which can take seconds). The providers module's CLI
   * update service reads versions through it.
   */
  checkInstalled(): CliVersionProbe;
}

// ---------------------------
//----------------- PROVIDER SKILLS INTERFACE ------------
/**
 * Skills contract for one provider.
 *
 * Implementations discover provider-native skill markdown locations and return
 * normalized skill records with the exact command syntax expected by that
 * provider. Each skill is read from a `SKILL.md` file under its skill directory.
 */
export interface IProviderSkills {
  /**
   * Lists all skills visible to this provider for the optional workspace.
   */
  listSkills(options?: ProviderSkillListOptions): Promise<ProviderSkill[]>;

  /**
   * Writes one or more global user-scoped skills for this provider.
   *
   * Implementations should install the supplied markdown entries into the
   * provider's writable user skill folder and return the normalized skill
   * records that were written.
   */
  addSkills(input: ProviderSkillCreateInput): Promise<ProviderSkill[]>;

  removeSkill(
    input: ProviderSkillRemoveInput,
  ): Promise<{ removed: boolean; provider: LLMProvider; directoryName: string }>;
}

// ---------------------------
//----------------- PROVIDER MCP INTERFACE ------------
/**
 * MCP contract for one provider.
 *
 * Implementations must map provider-native MCP config formats to shared
 * `ProviderMcpServer` records used by routes and frontend state.
 */
export interface IProviderMcp {
  listServers(options?: { workspacePath?: string }): Promise<Record<McpScope, ProviderMcpServer[]>>;
  listServersForScope(scope: McpScope, options?: { workspacePath?: string }): Promise<ProviderMcpServer[]>;
  upsertServer(input: UpsertProviderMcpServerInput): Promise<ProviderMcpServer>;
  removeServer(
    input: { name: string; scope?: McpScope; workspacePath?: string },
  ): Promise<{ removed: boolean; provider: LLMProvider; name: string; scope: McpScope }>;
}

// ---------------------------
//----------------- PROVIDER SESSION INTERFACE ------------
/**
 * Session/history contract for one provider.
 *
 * Implementations normalize provider-specific events and message history into
 * shared transport shapes consumed by API routes and realtime streams.
 */
export interface IProviderSessions {
  /** Cursor providers bypass full-transcript file caches; legacy providers retain their existing offset path. */
  readonly historyPaging?: 'cursor';
  normalizeMessage(raw: unknown, sessionId: string | null): NormalizedMessage[];
  fetchHistory(sessionId: string, options?: FetchHistoryOptions): Promise<FetchHistoryResult>;

  /**
   * Resolves where a conversation must resume from so that the turn identified
   * by `anchorId`, and everything after it, is replaced.
   *
   * `resumeThroughId` is the last transcript row to KEEP — resuming is
   * inclusive of it — or `null` when the edited turn is the first prompt and
   * the conversation should start over. `found` is false when `anchorId` is not
   * in the transcript, which the caller must report rather than guess at.
   *
   * Implemented only by providers whose transcripts have stable per-row
   * identity; its absence is what makes "edit this message" unavailable.
   */
  resolveEditAnchor?(
    sessionId: string,
    anchorId: string,
  ): Promise<{ found: boolean; resumeThroughId: string | null }>;


  /**
   * Reads what one agent of a workflow run did, from the transcript the run
   * wrote for it, with the status its journal gives it. Returns `null` when the
   * run left no transcript for that agent.
   *
   * Implemented only by providers whose runtime spawns workflow agents; its
   * absence is what makes an agent's timeline unavailable in the card.
   */
  readWorkflowAgentActivity?(
    sessionId: string,
    runId: string,
    agentId: string,
  ): Promise<WorkflowAgentActivity | null>;
}

// ---------------------------
//----------------- PROVIDER SESSION SYNCHRONIZER INTERFACE ------------
/**
 * Session indexing contract for one provider.
 *
 * Implementations scan provider-specific session artifacts on disk and upsert
 * normalized session metadata into the database. The service layer uses this
 * interface for both full rescans and single-file incremental sync triggered
 * by filesystem watcher events.
 */
export interface IProviderSessionSynchronizer {
  /**
   * Scans provider session artifacts and upserts discovered sessions into DB.
   */
  synchronize(since?: Date): Promise<number>;

  /**
   * Parses and upserts one provider artifact file without running a full scan.
   */
  synchronizeFile(filePath: string): Promise<string | null>;
}

/** Native model-operation journals inspect authoritative turn outcomes after a foreground waiter disappears. */
export interface IProviderSessionRuns {
  readTurn(reference: ProviderHistoryReference, turnId: string): Promise<ProviderNativeTurnState | null>;
}

/** Official format migration remains a separate provider facet from in-place conversation edits. */
export interface IProviderHistoryMigration {
  inspect(reference: ProviderHistoryReference): Promise<SessionMigrationReport>;
  apply(reference: ProviderHistoryReference, onSubmitted: (receipt: ProviderSubmissionReceipt) => void): Promise<import('@/shared/types.js').SessionMigrationReport>;
  outcome(receipt: ProviderSubmissionReceipt): ProviderSubmissionOutcome;
}

/** Session search keeps native lookup and item hydration inside the provider boundary. */
export interface IProviderSessionSearch {
  search(reference: ProviderHistoryReference, query: string, scope: 'messages' | 'all', cursor?: string, signal?: AbortSignal): Promise<ProviderSessionSearchPage>;
  readTurn(reference: ProviderHistoryReference, turnId: string): Promise<NormalizedMessage[]>;
}

/** On-demand native child history preserves Task timelines without full child reads on every parent history page. */
export interface IProviderSubagentHistory {
  readPage(reference: ProviderHistoryReference, anchor: NativeSubagentHistoryAnchor, cursor?: string): Promise<NativeSubagentHistoryPage>;
}
