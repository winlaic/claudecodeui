import assert from 'node:assert/strict';
import test from 'node:test';

import { codexAppServer } from '@/modules/providers/list/codex/codex-app-server.client.js';
import { CodexSubagentHistoryProvider } from '@/modules/providers/list/codex/codex-subagent-history.provider.js';
import type { AnyRecord, CodexAppServerConnection } from '@/shared/index.js';

test('child history validates the exact spawn and retained lineage, pages by native cursor and reports terminal status', async (t) => {
  let latestStatus = 'completed'; let retainedSpawn = true; const calls: Array<{ method: string; input: AnyRecord }> = [];
  const connection = { async call(method: string, input: AnyRecord) {
    calls.push({ method, input });
    if (method === 'thread/read') return { thread: { id: input.threadId, historyMode: 'paginated', forkedFromId: null, parentThreadId: input.threadId === 'nested-source' ? 'root' : null, status: { type: 'idle' } } };
    if (method === 'thread/items/read' && input.itemIds.includes('activity-item')) return { data: [{ turnId: 'spawn-turn', item: { id: 'activity-item', type: 'subAgentActivity', agentThreadId: 'child' } }] };
    if (method === 'thread/items/read') return { data: [{ turnId: 'spawn-turn', item: { id: 'spawn-item', type: 'collabAgentToolCall', receiverThreadIds: ['child'] } }] };
    if (method === 'thread/turns/list') return { data: [{ id: 'child-turn', status: latestStatus }], nextCursor: null };
    if (input.threadId === 'root') return { data: retainedSpawn ? [{ turnId: 'spawn-turn', item: { type: 'collabAgentToolCall', receiverThreadIds: ['nested-source'] } }] : [], nextCursor: null };
    return { data: [{ turnId: 'child-turn', item: { id: input.cursor ? 'older-output' : 'latest-output', type: 'agentMessage', text: 'child history' } }], nextCursor: input.cursor ? null : 'native-next' };
  } } as unknown as CodexAppServerConnection;
  t.mock.method(codexAppServer, 'withConnection', async (callback: (connection: CodexAppServerConnection) => unknown) => callback(connection));
  const provider = new CodexSubagentHistoryProvider();
  const reference = { nativeSessionId: 'root', projectPath: '.' };
  const anchor = { sourceThreadId: 'root', sourceTurnId: 'spawn-turn', sourceItemId: 'spawn-item', childThreadId: 'child' };
  const activity = { ...anchor, sourceItemId: 'activity-item' };
  assert.equal((await provider.readPage(reference, activity)).activity[0].id, 'latest-output');
  await assert.rejects(provider.readPage(reference, { ...activity, childThreadId: 'other' }), { code: 'SUBAGENT_OWNER_MISMATCH' });
  const first = await provider.readPage(reference, anchor);
  assert.equal(first.status, 'completed'); assert.equal(first.cursor, 'native-next'); assert.equal(first.activity[0].id, 'latest-output');
  const next = await provider.readPage(reference, anchor, first.cursor!);
  assert.equal(next.activity[0].id, 'older-output'); assert.equal(next.cursor, null);
  assert.equal([...calls].reverse().find((call) => call.method === 'thread/items/list')!.input.cursor, 'native-next');
  latestStatus = 'failed'; assert.equal((await provider.readPage(reference, anchor)).status, 'failed');
  latestStatus = 'interrupted'; assert.equal((await provider.readPage(reference, anchor)).status, 'stopped');
  await assert.rejects(provider.readPage(reference, { ...anchor, childThreadId: 'unrelated' }), { code: 'SUBAGENT_OWNER_MISMATCH' });
  const nested = { ...anchor, sourceThreadId: 'nested-source' };
  await provider.readPage(reference, nested);
  retainedSpawn = false;
  await assert.rejects(provider.readPage(reference, nested), { code: 'SUBAGENT_OWNER_MISMATCH', statusCode: 409 });
});
