import { codexAppServer } from '@/modules/providers/list/codex/codex-app-server.client.js';
import { CodexProtocolClient } from '@/modules/providers/list/codex/codex-protocol.client.js';
import { codexPersistedSettingsReader } from '@/modules/providers/list/codex/codex-persisted-settings.reader.js';
import type { IProviderSessionMetadata, CodexAppServerConnection, ProviderHistoryReference, ProviderSessionMetadata, ProviderSessionSettings, ProviderPermissionProfile, ProviderSubmissionReceipt } from '@/shared/index.js';
import { AppError } from '@/shared/index.js';

import type { ThreadStartResponse } from '../../../../../vendor/codex-app-server-protocol/v2/ThreadStartResponse.js';
import type { ThreadResumeResponse } from '../../../../../vendor/codex-app-server-protocol/v2/ThreadResumeResponse.js';
import type { ReasoningEffort } from '../../../../../vendor/codex-app-server-protocol/ReasoningEffort.js';
import type { ThreadSettingsUpdatedNotification } from '../../../../../vendor/codex-app-server-protocol/v2/ThreadSettingsUpdatedNotification.js';
import type { ThreadSourceKind } from '../../../../../vendor/codex-app-server-protocol/v2/ThreadSourceKind.js';
import type { PermissionProfileListResponse } from '../../../../../vendor/codex-app-server-protocol/v2/PermissionProfileListResponse.js';

const sourceKinds: ThreadSourceKind[] = ['cli', 'vscode', 'exec', 'appServer', 'subAgent', 'subAgentReview', 'subAgentCompact', 'subAgentThreadSpawn', 'subAgentOther', 'unknown'];

class CodexSessionMetadata implements IProviderSessionMetadata {
  private readonly observed = new WeakMap<CodexAppServerConnection, Map<string, ProviderSessionSettings>>();
  // Concurrent metadata consumers share one native hydration per thread and connection.
  private readonly settingsLoads = new WeakMap<CodexAppServerConnection, Map<string, ReturnType<typeof codexPersistedSettingsReader.read>>>();
  // Turn snapshots stay frozen while the thread's editable settings continue changing.
  private readonly lastTurns = new WeakMap<CodexAppServerConnection, Map<string, NonNullable<ProviderSessionMetadata['lastTurn']>>>();

  /** Main runtime registers before resume so native settings notifications are not missed. */
  observe(connection: CodexAppServerConnection): void {
    if (this.observed.has(connection)) return;
    const settings = new Map<string, ProviderSessionSettings>();
    const loads = new Map<string, ReturnType<typeof codexPersistedSettingsReader.read>>();
    const turns = new Map<string, NonNullable<ProviderSessionMetadata['lastTurn']>>();
    this.observed.set(connection, settings);
    this.settingsLoads.set(connection, loads);
    this.lastTurns.set(connection, turns);
    connection.onNotification((method, raw) => {
      if (method === 'thread/closed' || method === 'thread/deleted') { settings.delete((raw as { threadId: string }).threadId); turns.delete((raw as { threadId: string }).threadId); return; }
      if (method === 'turn/started') {
        const { threadId, turn } = raw as { threadId: string; turn: { id: string } };
        const current = settings.get(threadId);
        if (current) turns.set(threadId, { id: turn.id, settings: { ...current } });
        return;
      }
      if (method !== 'thread/settings/updated') return;
      const notification = raw as ThreadSettingsUpdatedNotification;
      const native = notification.threadSettings;
      settings.set(notification.threadId, {
        model: native.model, effort: native.effort, serviceTier: native.serviceTier,
        approvalPolicy: typeof native.approvalPolicy === 'string' ? native.approvalPolicy : undefined,
        approvalsReviewer: native.approvalsReviewer,
        mode: native.collaborationMode.mode === 'plan' ? 'plan' : 'default',
        permissions: native.activePermissionProfile?.id,
      });
    });
    connection.onExit(() => { settings.clear(); loads.clear(); turns.clear(); });
  }

  private async loadSettings(connection: CodexAppServerConnection, threadId: string, filePath: string | null): ReturnType<typeof codexPersistedSettingsReader.read> {
    const observed = this.observed.get(connection)?.get(threadId);
    const lastTurn = this.lastTurns.get(connection)?.get(threadId);
    if (observed && lastTurn) return { settings: observed, lastTurn };
    const loads = this.settingsLoads.get(connection)!;
    let load = loads.get(threadId);
    if (!load) {
      // thread/read omits settings; thread/resume cannot inspect archived
      // threads and can activate queued work. Read the native checkpoint instead.
      load = codexPersistedSettingsReader.read(filePath, threadId).finally(() => { loads.delete(threadId); });
      loads.set(threadId, load);
    }
    const persisted = await load;
    // Live notifications received during the file read remain authoritative.
    return { settings: this.observed.get(connection)?.get(threadId) ?? persisted.settings,
      lastTurn: this.lastTurns.get(connection)?.get(threadId) ?? persisted.lastTurn };
  }

  /** Seed before turn/started, including new threads where turn_context omits the service tier and default mode. */
  rememberThread(connection: CodexAppServerConnection, result: ThreadResumeResponse | ThreadStartResponse, firstMode: ProviderSessionSettings['mode'] = 'default'): void {
    this.observe(connection);
    this.observed.get(connection)!.set(result.thread.id, {
      model: result.model, effort: result.reasoningEffort, serviceTier: result.serviceTier,
      approvalPolicy: typeof result.approvalPolicy === 'string' ? result.approvalPolicy : undefined,
      approvalsReviewer: result.approvalsReviewer,
      mode: 'collaborationMode' in result
        ? result.collaborationMode?.mode === 'plan' ? 'plan' : result.collaborationMode ? 'default' : undefined
        : firstMode,
      permissions: result.activePermissionProfile?.id,
    });
  }

  permissionProfiles(reference: ProviderHistoryReference): Promise<ProviderPermissionProfile[]> {
    return codexAppServer.withConnection(async (connection) => {
      const rpc = new CodexProtocolClient(connection);
      const profiles: ProviderPermissionProfile[] = [];
      let cursor: string | null = null;
      do {
        const page: PermissionProfileListResponse = await rpc.call('permissionProfile/list', { cwd: reference.projectPath, cursor, limit: 100 });
        profiles.push(...page.data); cursor = page.nextCursor;
      } while (cursor);
      return profiles;
    });
  }

  read(reference: ProviderHistoryReference): Promise<ProviderSessionMetadata> {
    return codexAppServer.withConnection(async (connection) => {
      this.observe(connection);
      const rpc = new CodexProtocolClient(connection);
      const { thread } = await rpc.call('thread/read', { threadId: reference.nativeSessionId });
      const archived = await rpc.call('thread/list', { includedThreadIds: [thread.id], archived: true, limit: 1, sourceKinds });
      const { settings: known, lastTurn } = await this.loadSettings(connection, thread.id, thread.path);
      return { nativeSessionId: thread.id, forkedFromId: thread.forkedFromId, title: thread.name, path: thread.path, archived: archived.data.some((entry) => entry.id === thread.id),
        historyMode: thread.historyMode, active: thread.status.type === 'active', modelProvider: thread.modelProvider,
        // Native thread summaries use null for unavailable values; a full observed resume remains authoritative.
        settings: { ...known, model: thread.model ?? known?.model, effort: thread.reasoningEffort ?? known?.effort }, settingsKnown: Boolean(known?.mode), lastTurn };
    });
  }

  exists(reference: ProviderHistoryReference): Promise<boolean> {
    return codexAppServer.withConnection(async (connection) => {
      const rpc = new CodexProtocolClient(connection);
      for (const archived of [false, true]) if ((await rpc.call('thread/list', { includedThreadIds: [reference.nativeSessionId], archived, sourceKinds, limit: 1 })).data.some((thread) => thread.id === reference.nativeSessionId)) return true;
      return false;
    });
  }

  async rename(reference: ProviderHistoryReference, title: string, onSubmitted?: (receipt: ProviderSubmissionReceipt) => void): Promise<void> {
    await codexAppServer.withConnection((connection) => new CodexProtocolClient(connection).call('thread/name/set', { threadId: reference.nativeSessionId, name: title }, onSubmitted));
  }
  async archive(reference: ProviderHistoryReference, onSubmitted?: (receipt: ProviderSubmissionReceipt) => void): Promise<void> {
    await codexAppServer.withConnection((connection) => new CodexProtocolClient(connection).call('thread/archive', { threadId: reference.nativeSessionId }, onSubmitted));
  }
  async restore(reference: ProviderHistoryReference, onSubmitted?: (receipt: ProviderSubmissionReceipt) => void): Promise<void> {
    await codexAppServer.withConnection((connection) => new CodexProtocolClient(connection).call('thread/unarchive', { threadId: reference.nativeSessionId }, onSubmitted));
  }
  async delete(reference: ProviderHistoryReference, onSubmitted?: (receipt: ProviderSubmissionReceipt) => void): Promise<void> {
    await codexAppServer.withConnection((connection) => new CodexProtocolClient(connection).call('thread/delete', { threadId: reference.nativeSessionId }, onSubmitted));
  }
  async updateSettings(reference: ProviderHistoryReference, settings: ProviderSessionSettings, onSubmitted?: (receipt: ProviderSubmissionReceipt) => void): Promise<void> {
    await codexAppServer.withConnection(async (connection) => {
      this.observe(connection);
      const rpc = new CodexProtocolClient(connection);
      this.rememberThread(connection, await rpc.call('thread/resume', { threadId: reference.nativeSessionId, excludeTurns: true }));
      const mode = settings.mode ?? this.observed.get(connection)?.get(reference.nativeSessionId)?.mode;
      if (settings.effort === null && !mode) throw new AppError('Load the native collaboration mode before resetting reasoning effort.', { code: 'SETTINGS_NOT_KNOWN', statusCode: 409 });
      await rpc.call('thread/settings/update', { threadId: reference.nativeSessionId,
        permissions: settings.permissions,
        model: settings.model, effort: settings.effort as ReasoningEffort | undefined, serviceTier: settings.serviceTier, approvalPolicy: settings.approvalPolicy,
        approvalsReviewer: settings.approvalsReviewer,
        ...(settings.mode || settings.effort === null ? { collaborationMode: { mode: mode!, settings: {
          model: settings.model ?? this.observed.get(connection)?.get(reference.nativeSessionId)?.model ?? (await rpc.call('thread/read', { threadId: reference.nativeSessionId })).thread.model!,
          reasoning_effort: (settings.effort === undefined ? this.observed.get(connection)?.get(reference.nativeSessionId)?.effort : settings.effort) as ReasoningEffort ?? null, developer_instructions: null,
        } } } : {}),
      }, onSubmitted);
      this.rememberThread(connection, await rpc.call('thread/resume', { threadId: reference.nativeSessionId, excludeTurns: true }));
    });
  }
  permissionModeSettings(permissionMode: string): ProviderSessionSettings {
    if (!['default', 'acceptEdits', 'bypassPermissions'].includes(permissionMode)) throw new AppError('Unsupported Codex permission mode.', { code: 'INVALID_PERMISSION_MODE', statusCode: 400 });
    return permissionMode === 'bypassPermissions' ? { permissions: ':danger-full-access', approvalPolicy: 'never' }
      : { permissions: ':workspace', approvalPolicy: permissionMode === 'acceptEdits' ? 'never' : 'on-request' };
  }
}

/** Provider registry exposes this facet; main runtime observes settings before native thread resume. */
export const codexSessionMetadata = new CodexSessionMetadata();
