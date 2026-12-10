import { requestSessionHistoryPage } from '@/modules/chat/utils/sessionHistoryReader';
import { mergeOlderServerPage } from '@/modules/chat/utils/sessionMessagePagination';
import { ApiRequestError } from '@/shared/api';
import type { NormalizedMessage, TranscriptLoadOptions, SessionHistoryPage } from '@/shared/types';

/** Chat session export reads complete history in bounded pages without replacing the visible message window. */
export async function readCompleteTranscript(sessionId: string, options: TranscriptLoadOptions = {}, canRequest: () => boolean = () => true): Promise<{ messages: NormalizedMessage[]; interactions: SessionHistoryPage['interactions'] }> {
  let messages: NormalizedMessage[] = []; let cursor: string | undefined; let offset = 0;
  let version: number | undefined; let first = true; let interactions: SessionHistoryPage['interactions'] = {};
  const visited = new Set<string>();
  do {
    options.signal?.throwIfAborted();
    if (!canRequest()) throw new DOMException('The export session changed.', 'AbortError');
    const page = await requestSessionHistoryPage(sessionId, { limit: 200, offset, ...(cursor ? { cursor } : {}) }, options.signal);
    options.signal?.throwIfAborted();
    if (!first && page.historyVersion !== version) throw new ApiRequestError('History changed during export. Start the export again.', { code: 'HISTORY_VERSION_CHANGED', status: 409 });
    if (first) { version = page.historyVersion; first = false; }
    interactions = page.interactions;
    messages = mergeOlderServerPage(messages, page.messages).messages;
    offset += page.messages.length; options.onProgress?.(messages.length);
    if (!page.hasMore) break;
    cursor = page.cursor ?? undefined;
    const position = cursor ?? `offset:${offset}`;
    if (visited.has(position) || (!cursor && page.messages.length === 0)) throw new ApiRequestError('History pagination made no progress.', { code: 'HISTORY_PAGING_STALLED', status: 409 });
    visited.add(position);
  } while (canRequest());
  if (!canRequest()) throw new DOMException('The export session changed.', 'AbortError');
  return { messages, interactions };
}
