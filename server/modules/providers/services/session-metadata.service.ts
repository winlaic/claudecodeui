import { sessionsDb, sessionStateDb } from '@/modules/database/index.js';
import { providerRegistry } from '@/modules/providers/provider.registry.js';
import { sessionTitleService } from '@/modules/providers/services/session-title.service.js';
import { sessionExecutionService } from '@/modules/providers/services/session-execution.service.js';
import { sessionMetadataMirrorService } from '@/modules/providers/services/session-metadata-mirror.service.js';
import { sessionMetadataOperationsService } from '@/modules/providers/services/session-metadata-operations.service.js';
import { broadcastSessionUpserted } from '@/modules/websocket/index.js';
import type { LLMProvider, ProviderHistoryReference, ProviderSessionMetadata, ProviderSessionSettings } from '@/shared/index.js';
import { AppError } from '@/shared/index.js';

function resolve(sessionId: string) {
  const session = sessionsDb.getSessionById(sessionId);
  if (!session) throw new AppError('Session was not found.', { code: 'SESSION_NOT_FOUND', statusCode: 404 });
  const provider = providerRegistry.resolveProvider(session.provider);
  const reference: ProviderHistoryReference | null = session.provider_session_id ? { nativeSessionId: session.provider_session_id, projectPath: session.project_path ?? '' } : null;
  return { session, provider, reference };
}

/** Session routes and lifecycle services synchronize native metadata; mutation receipts and mirror commits have separate owners. */
export const sessionMetadataService = {
  async permissionProfiles(sessionId: string) {
    const { provider, reference } = resolve(sessionId);
    return provider.sessionMetadata && reference ? provider.sessionMetadata.permissionProfiles(reference) : [];
  },
  async updateComposerSelection(providerName: LLMProvider, sessionId: string, settings: ProviderSessionSettings): Promise<ProviderSessionMetadata | null> {
    const session = sessionsDb.getSessionById(sessionId);
    if (!session) return null;
    if (session.provider !== providerName) throw new AppError('The model selection belongs to another provider.', { code: 'PROVIDER_MISMATCH', statusCode: 409 });
    return providerRegistry.resolveProvider(session.provider).sessionMetadata && session.provider_session_id ? sessionMetadataService.updateSettings(sessionId, settings) : null;
  },
  async updateComposerPermissionMode(providerName: LLMProvider, sessionId: string, permissionMode: string): Promise<void> {
    const session = sessionsDb.getSessionById(sessionId);
    if (!session) return;
    if (session.provider !== providerName) throw new AppError('The permission selection belongs to another provider.', { code: 'INVALID_PERMISSION_MODE', statusCode: 400 });
    const { provider, reference } = resolve(sessionId);
    if (provider.sessionMetadata && reference) await sessionMetadataService.updateSettings(sessionId, provider.sessionMetadata.permissionModeSettings(permissionMode));
  },
  async read(sessionId: string): Promise<ProviderSessionMetadata | null> {
    const { provider, reference } = resolve(sessionId);
    if (!provider.sessionMetadata || !reference) return null;
    const version = sessionStateDb.get(sessionId).historyVersion;
    const native = await provider.sessionMetadata.read(reference);
    if (sessionStateDb.get(sessionId).historyVersion === version && !sessionExecutionService.unresolvedOperation(sessionId)) sessionMetadataMirrorService.commit(sessionId, native);
    return native;
  },
  async rename(sessionId: string, title: string): Promise<void> {
    const { provider, reference } = resolve(sessionId);
    // Manual intent precedes cancellation; cancellation finishes before the writer lease to avoid waiting on its own title job.
    sessionStateDb.update(sessionId, { ...sessionStateDb.get(sessionId), titleSource: 'manual' });
    await sessionTitleService.cancel(sessionId);
    if (provider.sessionMetadata && reference) await sessionMetadataOperationsService.requireApplied({ sessionId, kind: 'rename', title, origin: 'manual' });
    else { sessionsDb.updateSessionCustomName(sessionId, title); sessionStateDb.update(sessionId, { ...sessionStateDb.get(sessionId), nativeTitle: null }); }
    await broadcastSessionUpserted(sessionId);
  },
  async adoptNativeTitle(sessionId: string): Promise<void> {
    const { provider, reference } = resolve(sessionId);
    if (!provider.sessionMetadata || !reference) throw new AppError('No native title is available.', { code: 'NATIVE_TITLE_UNAVAILABLE', statusCode: 409 });
    const native = await provider.sessionMetadata.read(reference);
    if (!native.title) throw new AppError('The native conversation has no title.', { code: 'NATIVE_TITLE_UNAVAILABLE', statusCode: 409 });
    sessionStateDb.update(sessionId, { ...sessionStateDb.get(sessionId), nativeTitle: native.title, titleSource: 'native' });
    sessionMetadataMirrorService.commit(sessionId, native);
    await broadcastSessionUpserted(sessionId);
  },
  async archive(sessionId: string, archived: boolean): Promise<void> {
    const { provider, reference } = resolve(sessionId);
    if (provider.sessionMetadata && reference) await sessionMetadataOperationsService.requireApplied({ sessionId, kind: archived ? 'archive' : 'restore' });
    else {
      const lease = sessionExecutionService.acquire(sessionId, 'mutation');
      try { sessionsDb.updateSessionIsArchived(sessionId, archived); } finally { lease.release(); }
    }
  },
  async updateSettings(sessionId: string, settings: ProviderSessionSettings): Promise<ProviderSessionMetadata> {
    await sessionMetadataOperationsService.requireApplied({ sessionId, kind: 'settings', settings });
    return (await sessionMetadataService.read(sessionId))!;
  },
  async deleteNative(sessionId: string): Promise<boolean> {
    const { provider, reference } = resolve(sessionId);
    if (!provider.sessionMetadata || !reference) return false;
    const lease = sessionExecutionService.acquire(sessionId, 'mutation');
    try { if (!await provider.sessionMetadata.exists(reference)) return true; }
    finally { lease.release(); }
    await sessionMetadataOperationsService.requireApplied({ sessionId, kind: 'delete' });
    return true;
  },
};
