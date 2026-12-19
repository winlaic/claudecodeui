import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';

import { retainViewedImage } from '@/modules/assets/services/viewed-image-assets.service.js';

test('view snapshots survive deletion, preserve original bytes and are isolated by native item', async t => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'view-snapshot-'));
  const source = path.join(directory, '截图 with space.png');
  const retained = new Set<string>();
  t.after(async () => {
    await rm(directory, { recursive: true, force: true });
    await Promise.all([...retained].map(file => rm(file, { force: true })));
  });
  const firstSource = { provider: 'codex', itemId: randomUUID(), path: pathToFileURL(source).href };
  await writeFile(source, 'first screenshot');
  const copies = await Promise.all(Array.from({ length: 6 }, () => retainViewedImage(firstSource)));
  for (const copy of copies) {
    retained.add(copy.path);
    assert.equal(copy.name, '截图 with space.png');
    assert.equal(copy.assetFilename, path.basename(copy.path));
    assert.equal(await readFile(copy.path, 'utf8'), 'first screenshot');
    assert.notEqual(copy.path, source);
  }
  assert.equal(new Set(copies.map(copy => copy.path)).size, 1);
  await writeFile(source, 'second screenshot');
  const same = await retainViewedImage(firstSource);
  assert.equal(await readFile(same.path, 'utf8'), 'first screenshot');
  const second = await retainViewedImage({ ...firstSource, itemId: randomUUID() });
  retained.add(second.path);
  assert.notEqual(second.path, same.path);
  assert.equal(await readFile(second.path, 'utf8'), 'second screenshot');
  await rm(source);
  assert.deepEqual(await retainViewedImage(firstSource), same);
});

test('missing, malformed and non-image sources retain an honest unavailable descriptor', async () => {
  const missing = path.join(os.tmpdir(), `${randomUUID()}.png`);
  assert.deepEqual(await retainViewedImage({ provider: 'codex', itemId: randomUUID(), path: pathToFileURL(missing).href }),
    { path: missing, name: path.basename(missing) });
  for (const source of ['file://bad-host/image.png', 'relative.png', '/tmp/document.txt']) {
    const result = await retainViewedImage({ provider: 'codex', itemId: randomUUID(), path: source });
    assert.equal(result.assetFilename, undefined);
  }
});
