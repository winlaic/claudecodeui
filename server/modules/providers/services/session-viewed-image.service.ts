import { sessionsDb } from '@/modules/database/index.js';
import { readCodexViewedImage } from '@/modules/providers/list/codex/codex-viewed-image.reader.js';
import { AppError } from '@/shared/index.js';

/** Session attachment routes bind image identities to the session's effective Codex history. */
export async function readSessionViewedImage(sessionId: string, turnId: string, itemId: string) {
  const session = sessionsDb.getSessionById(sessionId);
  if (!session || session.provider !== 'codex' || !session.provider_session_id) {
    throw new AppError('Native image owner was not found.', { code: 'NATIVE_IMAGE_OWNER_NOT_FOUND', statusCode: 404 });
  }
  return readCodexViewedImage(session.provider_session_id, turnId, itemId);
}
