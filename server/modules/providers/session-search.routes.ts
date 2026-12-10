import { Router } from 'express';

import { sessionSearchService } from '@/modules/providers/services/session-search.service.js';
import { AppError, asyncHandler, createApiSuccessResponse } from '@/shared/index.js';

function identifier(value: unknown): string {
  if (typeof value !== 'string' || !/^[a-zA-Z0-9._-]{1,120}$/.test(value)) throw new AppError('Invalid search identity.', { code: 'INVALID_SEARCH_INPUT', statusCode: 400 });
  return value;
}
/** Provider router mounts native search lookup and version-checked turn hydration. */
export const sessionSearchRoutes = Router();
sessionSearchRoutes.post('/sessions/:sessionId/search', asyncHandler(async (req, res) => {
  if (typeof req.body?.query !== 'string' || !req.body.query.trim() || req.body.query.length > 500 || !['messages', 'all'].includes(req.body.scope)) throw new AppError('Invalid search query.', { code: 'INVALID_SEARCH_INPUT', statusCode: 400 });
  const controller = new AbortController(); const cancel = () => controller.abort(); res.once('close', cancel);
  try { res.json(createApiSuccessResponse(await sessionSearchService.search(identifier(req.params.sessionId), req.body.query, req.body.scope, req.body.cursor ? identifier(req.body.cursor) : undefined, controller.signal))); }
  finally { res.removeListener('close', cancel); }
}));
sessionSearchRoutes.post('/sessions/:sessionId/search/turn', asyncHandler(async (req, res) => {
  if (!Number.isSafeInteger(req.body?.historyVersion) || req.body.historyVersion < 0) throw new AppError('History version is required.', { code: 'INVALID_HISTORY_VERSION', statusCode: 400 });
  res.json(createApiSuccessResponse(await sessionSearchService.readTurn(identifier(req.params.sessionId), identifier(req.body.turnId), req.body.historyVersion)));
}));
