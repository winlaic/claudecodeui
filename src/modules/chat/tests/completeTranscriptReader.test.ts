import { afterEach, expect, test, vi } from 'vitest';

import { api } from '@/shared/api';
import { readCompleteTranscript } from '@/modules/chat/utils/completeTranscriptReader';
import type { NormalizedMessage } from '@/shared/types';

const row = (id: string): NormalizedMessage => ({ id, sessionId: 'session', provider: 'codex', timestamp: `2026-12-11T00:00:0${id}.000Z`, kind: 'text', role: 'assistant', content: id });
const page = (messages: NormalizedMessage[], cursor: string | null, historyVersion = 2) => new Response(JSON.stringify({ success: true, data: { messages, cursor, hasMore: Boolean(cursor), historyVersion, total: messages.length } }));
afterEach(() => vi.restoreAllMocks());

test('complete export reads native cursors, merges overlap and reports actual progress', async () => {
  const calls: unknown[] = []; const progress: number[] = [];
  vi.spyOn(api.providers, 'sessionMessages').mockImplementation(async (_id, options) => {
    calls.push(options);
    return calls.length === 1 ? page([row('3'), row('4')], 'older-1') : calls.length === 2 ? page([row('2'), row('3')], 'older-2') : page([row('1'), row('2')], null);
  });
  const result = await readCompleteTranscript('session', { onProgress: (count) => progress.push(count) });
  expect(result.messages.map((message) => message.id)).toEqual(['1', '2', '3', '4']);
  expect(progress).toEqual([2, 3, 4]); expect(calls[1]).toMatchObject({ cursor: 'older-1' });
});

test('export refuses mixed history revisions instead of returning a partial transcript', async () => {
  vi.spyOn(api.providers, 'sessionMessages').mockResolvedValueOnce(page([row('3')], 'older', 2)).mockResolvedValueOnce(page([row('1')], null, 3));
  await expect(readCompleteTranscript('session')).rejects.toMatchObject({ code: 'HISTORY_VERSION_CHANGED' });
});

test('cancelled export stops before another page and does not return the tail as a complete file', async () => {
  const controller = new AbortController(); const request = vi.spyOn(api.providers, 'sessionMessages').mockResolvedValue(page([row('3')], 'older'));
  await expect(readCompleteTranscript('session', { signal: controller.signal, onProgress: () => controller.abort() })).rejects.toBeDefined();
  expect(request).toHaveBeenCalledTimes(1);
});

test('an HTTP history failure is surfaced instead of silently exporting cached messages', async () => {
  vi.spyOn(api.providers, 'sessionMessages').mockResolvedValue(new Response(JSON.stringify({ error: { code: 'NATIVE_UNAVAILABLE', message: 'Native history is unavailable' } }), { status: 503 }));
  await expect(readCompleteTranscript('session')).rejects.toMatchObject({ code: 'NATIVE_UNAVAILABLE' });
});
