import { Router } from 'express';

import { sessionHistoryOperationsService } from '@/modules/providers/services/session-history-operations.service.js';
import { AppError, asyncHandler, createApiSuccessResponse, isClientMessageId } from '@/shared/utils.js';

function requiredId(value: unknown, name: string): string {
  if (typeof value !== 'string' || !/^[a-zA-Z0-9._-]{1,120}$/.test(value)) throw new AppError(`Invalid ${name}.`, { code: 'INVALID_IDENTIFIER', statusCode: 400 });
  return value;
}

/** Provider router mounts these thin endpoints for preview, mutation and read-only recovery. */
export const sessionHistoryRoutes = Router();

sessionHistoryRoutes.post('/sessions/:sessionId/history/preview', asyncHandler(async (req, res) => {
  const result = await sessionHistoryOperationsService.preview(requiredId(req.params.sessionId, 'sessionId'), requiredId(req.body?.targetTurnId, 'targetTurnId'));
  res.json(createApiSuccessResponse(result));
}));

sessionHistoryRoutes.post('/sessions/:sessionId/history/revert', asyncHandler(async (req, res) => {
  if (!Number.isSafeInteger(req.body?.historyVersion) || req.body.historyVersion < 0 || !isClientMessageId(req.body?.operationId)) throw new AppError('A preview version and UUID operationId are required.', { code: 'INVALID_HISTORY_OPERATION', statusCode: 400 });
  const operation = await sessionHistoryOperationsService.execute({
    sessionId: requiredId(req.params.sessionId, 'sessionId'), targetTurnId: requiredId(req.body?.targetTurnId, 'targetTurnId'),
    operationId: req.body.operationId, historyVersion: req.body.historyVersion, kind: 'revert',
  });
  res.json(createApiSuccessResponse(operation));
}));

sessionHistoryRoutes.get('/sessions/:sessionId/history/operations', asyncHandler(async (req, res) => {
  res.json(createApiSuccessResponse(sessionHistoryOperationsService.latest(requiredId(req.params.sessionId, 'sessionId'))));
}));

sessionHistoryRoutes.get('/sessions/:sessionId/history/operations/:operationId', asyncHandler(async (req, res) => {
  res.json(createApiSuccessResponse(sessionHistoryOperationsService.get(requiredId(req.params.sessionId, 'sessionId'), requiredId(req.params.operationId, 'operationId'))));
}));

sessionHistoryRoutes.post('/sessions/:sessionId/history/operations/:operationId/reconcile', asyncHandler(async (req, res) => {
  res.json(createApiSuccessResponse(await sessionHistoryOperationsService.recover(requiredId(req.params.sessionId, 'sessionId'), requiredId(req.params.operationId, 'operationId'))));
}));
