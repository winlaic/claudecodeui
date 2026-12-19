import { Router } from 'express';

import { sessionWriterRecoveryService } from '@/modules/providers/services/session-writer-recovery.service.js';
import { AppError, asyncHandler, createApiSuccessResponse } from '@/shared/index.js';

function id(value: unknown): string {
  if (typeof value !== 'string' || !/^[a-zA-Z0-9._:-]{1,160}$/.test(value)) throw new AppError('Invalid recovery identifier.', { code: 'INVALID_WRITER_RECOVERY', statusCode: 400 });
  return value;
}

/** The provider router exposes a read-only preview and an explicitly confirmed writer termination. */
export const sessionWriterRecoveryRoutes = Router();
sessionWriterRecoveryRoutes.get('/sessions/:sessionId/writer-recovery', asyncHandler(async (req, res) => {
  res.json(createApiSuccessResponse(await sessionWriterRecoveryService.preview(id(req.params.sessionId))));
}));
sessionWriterRecoveryRoutes.post('/sessions/:sessionId/writer-recovery/terminate', asyncHandler(async (req, res) => {
  await sessionWriterRecoveryService.terminate(id(req.params.sessionId), id(req.body?.token));
  res.json(createApiSuccessResponse({ released: true }));
}));
