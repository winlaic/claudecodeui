import { Router } from 'express';

import { sessionQueueService } from '@/modules/providers/services/session-queue.service.js';
import { sessionQueueRunsService } from '@/modules/providers/services/session-queue-runs.service.js';
import { parseSessionInput } from '@/modules/providers/services/session-input.service.js';
import { AppError, asyncHandler, createApiSuccessResponse, isClientMessageId, readAuthenticatedUserId } from '@/shared/index.js';

function identifier(value: unknown): string {
  if (typeof value !== 'string' || !/^[a-zA-Z0-9._-]{1,120}$/.test(value)) throw new AppError('Invalid queue identifier.', { code: 'INVALID_QUEUE_REQUEST', statusCode: 400 });
  return value;
}
function operationId(value: unknown): string {
  if (!isClientMessageId(value)) throw new AppError('A UUID operation ID is required.', { code: 'INVALID_QUEUE_REQUEST', statusCode: 400 });
  return value;
}

/** Provider router exposes native pending inputs, durable mutation results and read-only reconciliation. */
export const sessionQueueRoutes = Router();
sessionQueueRoutes.get('/sessions/:sessionId/queue', asyncHandler(async (req, res) => {
  const sessionId = identifier(req.params.sessionId);
  res.json(createApiSuccessResponse({ ...await sessionQueueService.list(sessionId), legacyDraft: sessionQueueService.legacyDraft(sessionId, readAuthenticatedUserId(req)) }));
}));
sessionQueueRoutes.post('/sessions/:sessionId/queue/import-legacy', asyncHandler(async (req, res) => {
  res.json(createApiSuccessResponse(await sessionQueueService.importLegacy(identifier(req.params.sessionId), readAuthenticatedUserId(req))));
}));
sessionQueueRoutes.post('/sessions/:sessionId/queue', asyncHandler(async (req, res) => {
  const kind = req.body?.kind;
  if (!['add', 'update', 'remove', 'reorder'].includes(kind)) throw new AppError('Invalid queue command.', { code: 'INVALID_QUEUE_REQUEST', statusCode: 400 });
  const ids = kind === 'reorder' ? req.body?.queuedInputIds : undefined;
  if (kind === 'reorder' && (!Array.isArray(ids) || ids.length > 256 || new Set(ids).size !== ids.length)) throw new AppError('Provide each queued input ID once.', { code: 'INVALID_QUEUE_REQUEST', statusCode: 400 });
  res.json(createApiSuccessResponse(await sessionQueueService.execute({
    sessionId: identifier(req.params.sessionId), operationId: operationId(req.body?.operationId), kind,
    clientId: kind === 'add' ? operationId(req.body?.clientId) : undefined,
    queuedInputId: ['update', 'remove'].includes(kind) ? identifier(req.body?.queuedInputId) : undefined,
    queuedInputIds: ids?.map(identifier), input: ['add', 'update'].includes(kind) ? parseSessionInput(req.body?.input) : undefined,
  })));
}));
sessionQueueRoutes.post('/sessions/:sessionId/queue/start', asyncHandler(async (req, res) => {
  const user = (req as typeof req & { user?: { id?: string | number } }).user;
  res.status(202).json(createApiSuccessResponse(await sessionQueueRunsService.start(identifier(req.params.sessionId), operationId(req.body?.operationId), identifier(req.body?.queuedInputId), user?.id ?? null)));
}));
sessionQueueRoutes.post('/sessions/:sessionId/queue/operations/:operationId/reconcile', asyncHandler(async (req, res) => {
  res.json(createApiSuccessResponse(await sessionQueueService.recover(identifier(req.params.sessionId), operationId(req.params.operationId))));
}));
sessionQueueRoutes.post('/sessions/:sessionId/queue/operations/:operationId/cancel-unsubmitted', asyncHandler(async (req, res) => {
  res.json(createApiSuccessResponse(await sessionQueueService.cancelUnsubmitted(identifier(req.params.sessionId), operationId(req.params.operationId), operationId(req.body?.clientId))));
}));
