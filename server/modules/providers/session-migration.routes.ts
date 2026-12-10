import { Router } from 'express';

import { sessionMigrationService } from '@/modules/providers/services/session-migration.service.js';
import { AppError, asyncHandler, createApiSuccessResponse, isClientMessageId } from '@/shared/index.js';

function identifier(value: unknown): string {
  if (typeof value !== 'string' || !/^[a-zA-Z0-9._-]{1,120}$/.test(value)) throw new AppError('Invalid session identity.', { code: 'INVALID_SESSION_ID', statusCode: 400 });
  return value;
}
/** Provider router exposes official single-session migration previews and confirmed application intents. */
export const sessionMigrationRoutes = Router();
sessionMigrationRoutes.get('/sessions/:sessionId/migration', asyncHandler(async (req, res) => {
  res.json(createApiSuccessResponse(sessionMigrationService.latest(identifier(req.params.sessionId))));
}));
sessionMigrationRoutes.post('/sessions/:sessionId/migration/preview', asyncHandler(async (req, res) => {
  res.json(createApiSuccessResponse(await sessionMigrationService.preview(identifier(req.params.sessionId))));
}));
sessionMigrationRoutes.post('/sessions/:sessionId/migration', asyncHandler(async (req, res) => {
  if (req.body?.confirmed !== true || !isClientMessageId(req.body.operationId) || !Number.isSafeInteger(req.body.historyVersion) || req.body.historyVersion < 0) throw new AppError('Confirm the official migration preview first.', { code: 'MIGRATION_CONFIRMATION_REQUIRED', statusCode: 400 });
  res.json(createApiSuccessResponse(await sessionMigrationService.start(identifier(req.params.sessionId), req.body.operationId, req.body.historyVersion)));
}));
sessionMigrationRoutes.post('/sessions/:sessionId/migration/:operationId/reconcile', asyncHandler(async (req, res) => {
  res.json(createApiSuccessResponse(await sessionMigrationService.recover(identifier(req.params.sessionId), identifier(req.params.operationId))));
}));
