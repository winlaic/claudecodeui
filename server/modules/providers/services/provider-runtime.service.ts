import { sessionsDb, sessionStateDb } from '@/modules/database/index.js';
import { errorMessage } from '@/shared/index.js';
import { providerRegistry } from '@/modules/providers/provider.registry.js';
import { providerModelsService } from '@/modules/providers/services/provider-models.service.js';
import { sessionsService } from '@/modules/providers/services/sessions.service.js';
import { sessionExecutionService } from '@/modules/providers/services/session-execution.service.js';
import { createNativeSessionWriter } from '@/modules/providers/services/session-native-events.service.js';
import type { IProvider, AnyRecord, LLMProvider, ProviderPermissionDecision, ProviderRunFunction, ProviderRuntimeContext, ProviderRuntimeWriter, SideQuestionOutcome, SideQuestionRequest, SideQuestionSink, SessionExecutionLease, ProviderNativeRunRequest } from '@/shared/index.js';

type ProviderRuntimeServiceDependencies = {
  listProviders(): IProvider[];
  resolveHistoryVersion(sessionId: string): number;
  captureSessionSelection(provider: LLMProvider, sessionId: string | undefined, options: AnyRecord): { permission: boolean; model: boolean; effort: boolean };
  resolveProvider(provider: string): IProvider;
  resolveProviderSessionId(sessionId: string | null | undefined): string | null;
  resolveResumeModel(
    provider: LLMProvider,
    sessionId: string | undefined,
    requestedModel?: string | null,
  ): Promise<string | undefined>;
  getProviderModels: typeof providerModelsService.getProviderModels;
  /**
   * Builds the SDK query for a side-question run. Production leaves this
   * unset so the runtime uses the SDK's own; tests supply a scripted stream.
   */
  createQuery?: ProviderRuntimeContext['createQuery'];
};

const defaultDependencies: ProviderRuntimeServiceDependencies = {
  captureSessionSelection(provider, sessionId, options) {
    const previous = sessionId ? sessionsDb.getSessionById(sessionId) : null;
    const changed = { permission: typeof options.permissionMode === 'string' && options.permissionMode !== previous?.permission_mode,
      model: typeof options.model === 'string' && options.model !== previous?.model, effort: typeof options.effort === 'string' && options.effort !== previous?.effort };
    if (sessionId) providerModelsService.recordSessionSelection(provider, sessionId, options);
    return changed;
  },
  resolveHistoryVersion: (sessionId) => sessionStateDb.get(sessionId).historyVersion,
  listProviders: () => providerRegistry.listProviders(),
  resolveProvider: (provider) => providerRegistry.resolveProvider(provider),
  resolveProviderSessionId: (sessionId) => sessionsService.resolveProviderSessionId(sessionId),
  resolveResumeModel: (provider, sessionId, requestedModel) =>
    providerModelsService.resolveResumeModel(provider, sessionId, requestedModel),
  getProviderModels: (provider) => providerModelsService.getProviderModels(provider),
};

/**
 * Creates the application-facing provider runtime dispatcher.
 *
 * The provider registry owns each concrete runtime. This service supplies the
 * registry-backed model/session lookups at execution time so runtime adapters
 * never import services that resolve back through the registry.
 */
export function createProviderRuntimeService(
  dependencyOverrides: Partial<ProviderRuntimeServiceDependencies> = {},
) {
  const dependencies = { ...defaultDependencies, ...dependencyOverrides };

  const createRuntimeContext = (
    provider: IProvider,
    sessionId?: string,
    selection?: { permission: boolean; model: boolean; effort: boolean },
  ): ProviderRuntimeContext => ({
    nativeEventWriter: sessionId ? createNativeSessionWriter(sessionId, null) : undefined,
    applyPermissionMode: selection?.permission,
    applyModelSelection: selection?.model,
    applyEffortSelection: selection?.effort,
    historyVersion: sessionId ? dependencies.resolveHistoryVersion(sessionId) : 0,
    resolveProviderSessionId: dependencies.resolveProviderSessionId,
    resolveResumeModel: (sessionId, requestedModel) =>
      dependencies.resolveResumeModel(provider.id, sessionId, requestedModel),
    getProviderModels: async () => dependencies.getProviderModels(provider.id),
    normalizeMessage: (raw, sessionId) => provider.sessions.normalizeMessage(raw, sessionId),
    async isProviderInstalled() {
      try {
        return (await provider.auth.getStatus()).installed;
      } catch {
        // Preserve the runtime's original error when installation probing fails.
        return true;
      }
    },
  });

  const run = async (
    providerName: LLMProvider,
    command: string,
    options: AnyRecord,
    writer: ProviderRuntimeWriter,
    executionLease?: SessionExecutionLease,
  ): Promise<unknown> => {
    const provider = dependencies.resolveProvider(providerName);
    const sessionId = typeof options.sessionId === 'string' ? options.sessionId : undefined;
    const lease = sessionId ? executionLease ?? sessionExecutionService.acquire(sessionId, 'run') : undefined;
    if (sessionId && executionLease) sessionExecutionService.assertOwned(sessionId, executionLease);
    try { return await provider.runtime.run(command, options, writer, createRuntimeContext(provider, sessionId, dependencies.captureSessionSelection(providerName, sessionId, options))); }
    finally { if (!executionLease) lease?.release(); }
  };

  return {
    run,

    async observeSession(sessionId: string): Promise<void> {
      const session = sessionsDb.getSessionById(sessionId);
      if (!session) return;
      const provider = dependencies.resolveProvider(session.provider);
      const context = createRuntimeContext(provider, sessionId, { permission: false, model: false, effort: false });
      await provider.runtime.observeSession?.({ sessionId }, context.nativeEventWriter!, context);
    },

    async runSessionOperation(providerName: LLMProvider, request: ProviderNativeRunRequest, options: AnyRecord, writer: ProviderRuntimeWriter, executionLease: SessionExecutionLease): Promise<unknown> {
      const provider = dependencies.resolveProvider(providerName);
      const sessionId = String(options.sessionId);
      sessionExecutionService.assertOwned(sessionId, executionLease);
      if (!provider.runtime.runSessionOperation) throw new Error('Native session runs are unavailable.');
      return provider.runtime.runSessionOperation(request, options, writer, createRuntimeContext(provider, sessionId, { permission: false, model: false, effort: false }));
    },

    hasRuntime(providerName: string): boolean {
      try {
        return Boolean(dependencies.resolveProvider(providerName).runtime);
      } catch {
        return false;
      }
    },

    getRunner(provider: LLMProvider): ProviderRunFunction {
      return (command, options, writer) => run(provider, command, options, writer);
    },

    async abort(providerName: LLMProvider, sessionId: string): Promise<boolean> {
      return Boolean(await dependencies.resolveProvider(providerName).runtime.abort(sessionId));
    },

    async stopBackgroundTask(providerName: LLMProvider, sessionId: string, taskId: string): Promise<boolean> {
      // A runtime that never holds background work has no task to stop.
      const { runtime } = dependencies.resolveProvider(providerName);
      return Boolean(await runtime.stopBackgroundTask?.(sessionId, taskId));
    },

    async steer(providerName: LLMProvider, sessionId: string, command: string, options: AnyRecord): Promise<boolean> {
      // A runtime that cannot write into a running turn has nothing to steer.
      const { runtime } = dependencies.resolveProvider(providerName);
      return Boolean(await runtime.steer?.(sessionId, command, options));
    },

    getActiveTurnId(providerName: LLMProvider, sessionId: string): string | null {
      return dependencies.resolveProvider(providerName).runtime.getActiveTurnId?.(sessionId) ?? null;
    },

    async hasInput(providerName: LLMProvider, sessionId: string, messageId: string, expectedThreadId: string | null): Promise<boolean | null> {
      const { runtime } = dependencies.resolveProvider(providerName);
      return runtime.hasInput ? runtime.hasInput(sessionId, messageId, expectedThreadId) : null;
    },

    hasBackgroundWork(sessionId: string): boolean {
      return dependencies.listProviders().some((provider) =>
        (provider.runtime.listBackgroundWork?.() ?? []).some((entry) => entry.sessionId === sessionId));
    },

    resolveToolApproval(requestId: string, decision: ProviderPermissionDecision): void {
      for (const provider of dependencies.listProviders()) {
        provider.runtime.permissions?.resolve(requestId, decision);
      }
    },

    getPendingApprovalsForSession(sessionId: string): unknown[] {
      return dependencies.listProviders().flatMap(
        (provider) => provider.runtime.permissions?.listPending(sessionId) ?? [],
      );
    },

    async askSideQuestion(
      providerName: LLMProvider,
      request: SideQuestionRequest,
      sink: SideQuestionSink,
    ): Promise<SideQuestionOutcome> {
      try {
        const provider = dependencies.resolveProvider(providerName);
        const context: ProviderRuntimeContext = {
          ...createRuntimeContext(provider),
          createQuery: dependencies.createQuery,
        };

        if (provider.runtime.askSideQuestion) {
          return await provider.runtime.askSideQuestion(request, sink, context);
        }

        // No runtime support: name it and stop, instead of guessing at an answer.
        return { status: 'error', error: `Provider "${providerName}" has no side questions.`, answer: '' };
      } catch (error) {
        return { status: 'error', error: errorMessage(error), answer: '' };
      }
    },
  };
}

export const providerRuntimeService = createProviderRuntimeService();
