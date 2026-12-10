import path from 'node:path';
import { readFile, stat } from 'node:fs/promises';

import mime from 'mime-types';

import { sessionsDb, sessionHistoryOperationsDb, sessionQueueOperationsDb } from '@/modules/database/index.js';
import { providerRegistry } from '@/modules/providers/provider.registry.js';
import { sessionQueueService } from '@/modules/providers/services/session-queue.service.js';
import type { SessionAttachmentSource, SessionRestoredInput } from '@/shared/index.js';
import { AppError } from '@/shared/index.js';

/** Session attachment routes resolve stored ownership before reading local bytes for an edit or recovered draft. */
export async function readSessionAttachment(sessionId: string, source: SessionAttachmentSource, kind: 'images' | 'files', index: number) {
  const session = sessionsDb.getSessionById(sessionId);
  if (!session) throw new AppError('Session was not found.', { code: 'SESSION_NOT_FOUND', statusCode: 404 });
  let input: SessionRestoredInput | undefined;
  if (source.type === 'message') {
    const provider = providerRegistry.resolveProvider(session.provider);
    if (!provider.historyOperations || !session.provider_session_id) throw new AppError('Native input lookup is unavailable.', { code: 'ATTACHMENT_UNAVAILABLE', statusCode: 409 });
    input = await provider.historyOperations.readInput({ nativeSessionId: session.provider_session_id, projectPath: session.project_path ?? '' }, source.turnId, source.itemId);
  } else if (source.type === 'queue') input = (await sessionQueueService.list(sessionId)).queuedInputs.find((entry) => entry.id === source.queuedInputId)?.input;
  else if (source.type === 'queue-operation') {
    const operation = sessionQueueOperationsDb.get(source.operationId)?.operation;
    if (operation?.sessionId === sessionId) input = operation.input;
  }
  else {
    const operation = sessionHistoryOperationsDb.get(source.operationId)?.operation;
    if (operation?.sessionId === sessionId) input = source.input === 'restored' ? operation.restoredInput : source.input === 'replacement' ? operation.replacementInput : operation.cancelledQueuedInputs?.[source.inputIndex ?? -1];
  }
  const attachment = input?.[kind]?.[index];
  if (!attachment) throw new AppError('Attachment owner was not found.', { code: 'ATTACHMENT_OWNER_NOT_FOUND', statusCode: 404 });
  let content: Buffer;
  const filename = attachment.name ?? (attachment.path ? path.basename(attachment.path) : 'restored-image');
  let contentType = attachment.mimeType ?? (mime.lookup(filename) || 'application/octet-stream');
  if (attachment.path) {
    const storedPath = path.resolve(session.project_path ?? '', attachment.path);
    try {
      const metadata = await stat(storedPath);
      if (!metadata.isFile() || metadata.size > 100 * 1024 * 1024) throw new Error('Invalid or oversized stored attachment.');
      content = await readFile(storedPath);
    } catch { throw new AppError('Stored attachment is unavailable. Restore the file before editing.', { code: 'ATTACHMENT_UNAVAILABLE', statusCode: 409 }); }
  } else {
    const inline = attachment.data?.match(/^data:(image\/[a-z0-9.+-]+);base64,([a-zA-Z0-9+/=\s]+)$/);
    if (!inline) throw new AppError('Only stored files or inline images can be restored.', { code: 'ATTACHMENT_UNAVAILABLE', statusCode: 409 });
    content = Buffer.from(inline[2], 'base64'); contentType = inline[1];
  }
  return { content, filename, contentType };
}
