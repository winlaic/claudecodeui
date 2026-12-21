import { Router } from 'express';

import { getImageVariant, type ImageVariant } from '@/modules/assets/index.js';
import { readSessionAttachment } from '@/modules/providers/services/session-attachments.service.js';
import { readSessionViewedImage } from '@/modules/providers/services/session-viewed-image.service.js';
import type { SessionAttachmentSource } from '@/shared/index.js';
import { AppError, asyncHandler } from '@/shared/index.js';

function id(value: unknown): string {
  if (typeof value !== 'string' || !/^[a-zA-Z0-9._-]{1,120}$/.test(value)) throw new AppError('Invalid attachment owner.', { code: 'INVALID_ATTACHMENT_REQUEST', statusCode: 400 });
  return value;
}

/** Provider router serves attachments and viewed images selected by native or application ownership. */
export const sessionAttachmentsRoutes = Router();
sessionAttachmentsRoutes.get('/sessions/:sessionId/viewed-images/:itemId', asyncHandler(async (req, res) => {
  const requestedVariant = req.query.variant ?? 'original';
  if (!['preview', 'compressed', 'original'].includes(String(requestedVariant))) throw new AppError('Invalid image variant.', { code: 'INVALID_IMAGE_VARIANT', statusCode: 400 });
  const image = await readSessionViewedImage(id(req.params.sessionId), id(req.query.turnId), id(req.params.itemId));
  const delivered = await getImageVariant(`native:${req.params.sessionId}:${req.query.turnId}:${req.params.itemId}`, image.content, image.contentType, requestedVariant as ImageVariant);
  res.setHeader('Content-Type', delivered.contentType);
  res.setHeader('X-Image-Variant', delivered.variant);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'private, no-store');
  if (image.contentType === 'image/svg+xml') res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; sandbox");
  res.send(delivered.content);
}));
sessionAttachmentsRoutes.get('/sessions/:sessionId/attachments', asyncHandler(async (req, res) => {
  const index = Number(req.query.index);
  const kind = req.query.kind;
  if (!Number.isSafeInteger(index) || index < 0 || index > 63 || !['images', 'files'].includes(String(kind))) throw new AppError('Invalid attachment index.', { code: 'INVALID_ATTACHMENT_REQUEST', statusCode: 400 });
  let source: SessionAttachmentSource;
  if (req.query.source === 'message') source = { type: 'message', turnId: id(req.query.turnId), itemId: id(req.query.itemId) };
  else if (req.query.source === 'queue') source = { type: 'queue', queuedInputId: id(req.query.queuedInputId) };
  else if (req.query.source === 'queue-operation') source = { type: 'queue-operation', operationId: id(req.query.operationId) };
  else if (req.query.source === 'operation' && ['restored', 'replacement', 'cancelled'].includes(String(req.query.input))) {
    const inputIndex = req.query.inputIndex === undefined ? undefined : Number(req.query.inputIndex);
    if (inputIndex !== undefined && (!Number.isSafeInteger(inputIndex) || inputIndex < 0 || inputIndex > 255)) throw new AppError('Invalid restored input index.', { code: 'INVALID_ATTACHMENT_REQUEST', statusCode: 400 });
    source = { type: 'operation', operationId: id(req.query.operationId), input: req.query.input as 'restored' | 'replacement' | 'cancelled', inputIndex };
  } else throw new AppError('Invalid attachment source.', { code: 'INVALID_ATTACHMENT_REQUEST', statusCode: 400 });
  const attachment = await readSessionAttachment(id(req.params.sessionId), source, kind as 'images' | 'files', index);
  res.setHeader('Content-Type', attachment.contentType);
  res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(attachment.filename)}`);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.send(attachment.content);
}));
