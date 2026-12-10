import { Router } from 'express';

import { sessionSubagentHistoryService } from '@/modules/providers/services/session-subagent-history.service.js';
import { sessionActivitiesService } from '@/modules/providers/services/session-activities.service.js';
import { AppError, asyncHandler, createApiSuccessResponse } from '@/shared/index.js';

function id(value: unknown): string {
  if (typeof value !== 'string' || !/^[a-zA-Z0-9._:-]{1,160}$/.test(value)) throw new AppError('Invalid activity identifier.', { code: 'INVALID_ACTIVITY', statusCode: 400 });
  return value;
}

/** Provider router exposes background activity and individually scoped native task stops. */
export const sessionActivitiesRoutes = Router();
sessionActivitiesRoutes.get('/sessions/:sessionId/activities', asyncHandler(async (req, res) => { res.json(createApiSuccessResponse(await sessionActivitiesService.read(id(req.params.sessionId)))); }));
sessionActivitiesRoutes.post('/sessions/:sessionId/activities/stop', asyncHandler(async (req, res) => { res.json(createApiSuccessResponse({ stopped: await sessionActivitiesService.stop(id(req.params.sessionId), id(req.body?.activityId)) })); }));

sessionActivitiesRoutes.post('/sessions/:sessionId/activities/history', asyncHandler(async (req, res) => {
  const body = req.body;
  if (body?.historyVersion !== undefined && (!Number.isSafeInteger(body.historyVersion) || body.historyVersion < 0)) throw new AppError('Invalid history version.', { code: 'INVALID_HISTORY_VERSION', statusCode: 400 });
  res.json(createApiSuccessResponse(await sessionSubagentHistoryService.read(id(req.params.sessionId), {
    sourceThreadId: id(body?.sourceThreadId), sourceTurnId: id(body?.sourceTurnId), sourceItemId: id(body?.sourceItemId), childThreadId: id(body?.childThreadId),
  }, body?.cursor ? id(body.cursor) : undefined, body?.historyVersion)));
}));
