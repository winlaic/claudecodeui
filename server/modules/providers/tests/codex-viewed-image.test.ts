import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { appendFile, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';

import { codexAppServer } from '@/modules/providers/list/codex/codex-app-server.client.js';
import { readCodexViewedImage } from '@/modules/providers/list/codex/codex-viewed-image.reader.js';
import type { AnyRecord, CodexAppServerConnection } from '@/shared/index.js';

test('viewed images read exact Codex output without copying and respect item ownership and frozen history', async t => {
  await mkdir('tmp/runtime', { recursive: true });
  const root = await mkdtemp(path.resolve('tmp/runtime/native-images-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const source = path.join(root, 'same name.png');
  const baseId = randomUUID();
  const rollout = path.join(root, `rollout-${baseId}.jsonl`);
  const item = { type: 'imageView', id: 'view-b', path: source };
  let filePath = rollout;
  let visible = true;
  const connection = { async call(method: string) {
    if (method === 'thread/read') return { thread: { path: filePath } };
    return { data: visible ? [{ item }] : [] };
  } } as unknown as CodexAppServerConnection;
  t.mock.method(codexAppServer, 'withConnection', async (run: (value: CodexAppServerConnection) => unknown) => run(connection));
  const row = (type: string, payload: AnyRecord) => JSON.stringify({ type, payload }) + '\n';
  const call = row('response_item', { type: 'custom_tool_call', call_id: 'call' });
  const view = (id: string) => row('event_msg', { type: 'item_completed', turn_id: 'turn', item: { type: 'ImageView', id, path: pathToFileURL(source).href } });
  const output = (images: string[]) => row('response_item', { type: 'custom_tool_call_output', call_id: 'call', output: images.map(value => ({ type: 'input_image', image_url: `data:image/png;base64,${Buffer.from(value).toString('base64')}` })) });
  const prefix = call + view('view-a') + view('view-b');
  await writeFile(rollout, prefix + output(['first pixels', 'second pixels']));
  await writeFile(source, 'overwritten file');
  const files = await readdir(root);
  const recorded = await readCodexViewedImage('thread', 'turn', 'view-b');
  assert.equal(recorded.content.toString(), 'second pixels');
  assert.equal(recorded.contentType, 'image/png');
  assert.equal(await readFile(source, 'utf8'), 'overwritten file');
  assert.deepEqual(await readdir(root), files);
  await rm(source);
  assert.equal((await readCodexViewedImage('thread', 'turn', 'view-b')).content.toString(), 'second pixels');
  visible = false;
  await assert.rejects(readCodexViewedImage('thread', 'turn', 'view-b'), { code: 'NATIVE_IMAGE_UNAVAILABLE' });
  visible = true;

  // A fork's frozen prefix has the view event but not the subsequent output.
  // Never read past the native source boundary to recover its pixels.
  const fork = path.join(root, `rollout-${randomUUID()}.jsonl`);
  await writeFile(fork, row('session_meta', { history_base: { thread_id: baseId, end_byte_offset: Buffer.byteLength(prefix) } }));
  filePath = fork;
  await assert.rejects(readCodexViewedImage('fork', 'turn', 'view-b'), { code: 'NATIVE_IMAGE_UNAVAILABLE' });
  filePath = rollout;

  await writeFile(rollout, prefix + output(['ambiguous one image']));
  await assert.rejects(readCodexViewedImage('thread', 'turn', 'view-b'), { code: 'NATIVE_IMAGE_UNAVAILABLE' });
  await writeFile(rollout, prefix);
  await assert.rejects(readCodexViewedImage('thread', 'turn', 'view-b'), { code: 'NATIVE_IMAGE_UNAVAILABLE' });
  await appendFile(rollout, output(['first pixels', 'newly recorded pixels']));
  assert.equal((await readCodexViewedImage('thread', 'turn', 'view-b')).content.toString(), 'newly recorded pixels');

  // Native versions that saved only the authorized original path can still
  // display it, without registering an upload or producing another copy.
  await writeFile(rollout, '');
  await writeFile(source, 'path-only pixels');
  assert.equal((await readCodexViewedImage('thread', 'turn', 'view-b')).content.toString(), 'path-only pixels');
});
