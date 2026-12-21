import assert from 'node:assert/strict';
import test from 'node:test';

import sharp from 'sharp';

import { getImageVariant } from '@/modules/assets/services/image-variants.service.js';

test('image variants are generated on demand and reused from the in-memory cache', async () => {
  const source = await sharp({ create: { width: 2400, height: 1200, channels: 3, background: '#829ab1' } }).jpeg().toBuffer();
  const original = await getImageVariant('test:three-variants', source, 'image/jpeg', 'original');
  assert.strictEqual(original.content, source);
  assert.equal(original.contentType, 'image/jpeg');

  const preview = await getImageVariant('test:three-variants', source, 'image/jpeg', 'preview');
  assert.equal(preview.variant, 'preview');
  assert.equal(preview.contentType, 'image/webp');
  assert.deepEqual(await sharp(preview.content).metadata().then(({ width, height }) => [width, height]), [480, 240]);
  assert.strictEqual((await getImageVariant('test:three-variants', source, 'image/jpeg', 'preview')).content, preview.content);

  const compressed = await getImageVariant('test:three-variants', source, 'image/jpeg', 'compressed');
  assert.equal(compressed.variant, 'compressed');
  assert.deepEqual(await sharp(compressed.content).metadata().then(({ width, height }) => [width, height]), [1920, 960]);
  assert.notStrictEqual(compressed.content, preview.content);
});

test('unsupported formats keep their original bytes instead of being flattened', async () => {
  const source = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>');
  const result = await getImageVariant('test:svg', source, 'image/svg+xml', 'preview');
  assert.strictEqual(result.content, source);
  assert.equal(result.variant, 'original');
});
