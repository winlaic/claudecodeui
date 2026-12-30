import { Router } from 'express';

import { sessionCapabilitiesService } from '@/modules/providers/services/session-capabilities.service.js';
import { sessionForkOperationsService } from '@/modules/providers/services/session-fork-operations.service.js';
import { sessionMetadataService } from '@/modules/providers/services/session-metadata.service.js';
import { sessionMetadataOperationsService } from '@/modules/providers/services/session-metadata-operations.service.js';
import type { ProviderSessionSettings } from '@/shared/index.js';
import { AppError, asyncHandler, createApiSuccessResponse } from '@/shared/index.js';

function sessionId(value: unknown): string {
  if (typeof value !== 'string' || !/^[a-zA-Z0-9._-]{1,120}$/.test(value)) throw new AppError('Invalid session ID.', { code: 'INVALID_SESSION_ID', statusCode: 400 });
  return value;
}

function settingsPayload(value: unknown): ProviderSessionSettings {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new AppError('Settings must be an object.', { code: 'INVALID_SETTINGS', statusCode: 400 });
  const body = value as Record<string, unknown>;
  for (const [key, field] of Object.entries(body)) {
    if (!['model', 'effort', 'serviceTier', 'approvalPolicy', 'approvalsReviewer', 'mode', 'permissions'].includes(key) || (field !== null && (typeof field !== 'string' || field.length > 160))) throw new AppError('Invalid session setting.', { code: 'INVALID_SETTINGS', statusCode: 400 });
  }
  if (body.mode !== undefined && !['default', 'plan'].includes(String(body.mode))) throw new AppError('Invalid collaboration mode.', { code: 'INVALID_MODE', statusCode: 400 });
  if (body.approvalPolicy !== undefined && !['never', 'on-request', 'untrusted'].includes(String(body.approvalPolicy))) throw new AppError('Invalid approval policy.', { code: 'INVALID_POLICY', statusCode: 400 });
  if (body.approvalsReviewer !== undefined && !['user', 'auto_review', 'guardian_subagent'].includes(String(body.approvalsReviewer))) throw new AppError('Invalid approvals reviewer.', { code: 'INVALID_REVIEWER', statusCode: 400 });
  return body as ProviderSessionSettings;
}

/** Provider router mounts native metadata and future-turn settings with application-owned validation. */
export const sessionMetadataRoutes = Router();
sessionMetadataRoutes.get('/sessions/:sessionId/metadata', asyncHandler(async (req, res) => {
  res.json(createApiSuccessResponse(await sessionCapabilitiesService.read(sessionId(req.params.sessionId))));
}));
sessionMetadataRoutes.get('/sessions/:sessionId/permission-profiles', asyncHandler(async (req, res) => {
  res.json(createApiSuccessResponse(await sessionMetadataService.permissionProfiles(sessionId(req.params.sessionId))));
}));
sessionMetadataRoutes.get('/sessions/:sessionId/metadata/operations', asyncHandler(async (req, res) => {
  res.json(createApiSuccessResponse(sessionMetadataOperationsService.latest(sessionId(req.params.sessionId))));
}));
sessionMetadataRoutes.post('/sessions/:sessionId/metadata/operations/:operationId/reconcile', asyncHandler(async (req, res) => {
  res.json(createApiSuccessResponse(await sessionMetadataOperationsService.recover(sessionId(req.params.sessionId), sessionId(req.params.operationId))));
}));
sessionMetadataRoutes.post('/sessions/:sessionId/metadata/adopt-title', asyncHandler(async (req, res) => {
  await sessionMetadataService.adoptNativeTitle(sessionId(req.params.sessionId));
  res.json(createApiSuccessResponse({ adopted: true }));
}));
sessionMetadataRoutes.post('/sessions/:sessionId/metadata/sync-archive', asyncHandler(async (req, res) => {
  const id = sessionId(req.params.sessionId);
  const native = await sessionMetadataService.read(id);
  if (!native) throw new AppError('Native metadata is unavailable.', { code: 'METADATA_UNAVAILABLE', statusCode: 409 });
  await sessionMetadataService.archive(id, native.archived);
  res.json(createApiSuccessResponse({ synchronized: true }));
}));
sessionMetadataRoutes.put('/sessions/:sessionId/settings', asyncHandler(async (req, res) => {
  res.json(createApiSuccessResponse(await sessionMetadataService.updateSettings(sessionId(req.params.sessionId), settingsPayload(req.body))));
}));

sessionMetadataRoutes.get('/sessions/:sessionId/fork/operations', asyncHandler(async (req, res) => {
  res.json(createApiSuccessResponse(sessionForkOperationsService.latest(sessionId(req.params.sessionId))));
}));
sessionMetadataRoutes.post('/sessions/:sessionId/fork/operations/:operationId/reconcile', asyncHandler(async (req, res) => {
  res.json(createApiSuccessResponse(await sessionForkOperationsService.recover(sessionId(req.params.sessionId), sessionId(req.params.operationId))));
}));

sessionMetadataRoutes.post('/sessions/:sessionId/fork/operations/:operationId/associate', asyncHandler(async (req, res) => {
  if (req.body?.confirmed !== true) throw new AppError('Explicit native fork confirmation is required.', { code: 'FORK_CONFIRMATION_REQUIRED', statusCode: 400 });
  res.json(createApiSuccessResponse(await sessionForkOperationsService.associate(sessionId(req.params.sessionId), sessionId(req.params.operationId), sessionId(req.body.nativeSessionId))));
}));
