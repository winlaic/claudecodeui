import { Router } from 'express';

import { sessionReviewSessionsService } from '@/modules/providers/services/session-review-sessions.service.js';
import { readAuthenticatedUserId,AppError,asyncHandler,createApiSuccessResponse } from '@/shared/index.js';
import { sessionNativeRunsService } from '@/modules/providers/services/session-native-runs.service.js';
import type { ProviderNativeRunRequest } from '@/shared/index.js';

function identifier(value: unknown): string {
  if (typeof value !== 'string' || !/^[a-zA-Z0-9._-]{1,120}$/.test(value)) throw new AppError('Invalid operation identity.', { code: 'INVALID_OPERATION_ID', statusCode: 400 });
  return value;
}
function parseRequest(value: unknown): Exclude<ProviderNativeRunRequest, { kind: 'queue' }> {
  if (!value || typeof value !== 'object') throw new AppError('Invalid native request.', { code: 'INVALID_NATIVE_REQUEST', statusCode: 400 });
  const input = value as Record<string, unknown>;
  if (input.kind === 'compact') return { kind: 'compact' };
  const target = input.target as Record<string, unknown> | undefined;
  const field = (name: string) => { const text = target?.[name]; if (typeof text !== 'string' || !text.trim() || text.length > 10000) throw new AppError('Review target is incomplete.', { code: 'INVALID_REVIEW_TARGET', statusCode: 400 }); return text; };
  if (input.kind === 'review' && target) switch (target.type) {
    case 'uncommittedChanges': return { kind: 'review', target: { type: 'uncommittedChanges' } };
    case 'baseBranch': return { kind: 'review', target: { type: 'baseBranch', branch: field('branch') } };
    case 'commit': return { kind: 'review', target: { type: 'commit', sha: field('sha'), title: null } };
    case 'custom': return { kind: 'review', target: { type: 'custom', instructions: field('instructions') } };
  }
  throw new AppError('Invalid review target.', { code: 'INVALID_REVIEW_TARGET', statusCode: 400 });
}

/** Provider router mounts validated native model commands without orchestration in the transport layer. */
export const sessionNativeRunsRoutes = Router();
sessionNativeRunsRoutes.get('/sessions/:sessionId/native-runs', asyncHandler(async (req, res) => {
  res.json(createApiSuccessResponse(sessionNativeRunsService.latest(identifier(req.params.sessionId))));
}));
sessionNativeRunsRoutes.post('/sessions/:sessionId/native-runs', asyncHandler(async (req, res) => {
  if (!Number.isSafeInteger(req.body.historyVersion) || req.body.historyVersion < 0) throw new AppError('History version is required.', { code: 'INVALID_HISTORY_VERSION', statusCode: 400 });
  const request = parseRequest(req.body.request);
  const result = req.body.scope === 'separate' && request.kind === 'review'
    ? await sessionReviewSessionsService.start(identifier(req.params.sessionId), identifier(req.body.operationId), request.target, req.body.historyVersion, readAuthenticatedUserId(req))
    : await sessionNativeRunsService.start(identifier(req.params.sessionId), identifier(req.body.operationId), request, req.body.historyVersion, readAuthenticatedUserId(req));
  res.json(createApiSuccessResponse(result));
}));
sessionNativeRunsRoutes.post('/sessions/:sessionId/native-runs/:operationId/reconcile', asyncHandler(async (req, res) => {
  res.json(createApiSuccessResponse(await sessionNativeRunsService.recover(identifier(req.params.sessionId), identifier(req.params.operationId))));
}));
