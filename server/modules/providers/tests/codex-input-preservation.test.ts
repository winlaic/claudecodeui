import assert from 'node:assert/strict';
import test from 'node:test';

import { CodexInputCodec } from '@/modules/providers/list/codex/codex-input.codec.js';

const codec = new CodexInputCodec();
const python = '    def example():\n        value = "  text  "  \n\t\treturn value\n\n';

test('Codex input preserves leading indentation, tabs, blank lines and trailing whitespace', () => {
  const input = codec.encode(python, {}, '/workspace');
  assert.deepEqual(input[0], { type: 'text', text: python, text_elements: [] });
});

test('file attachment encoding appends its references after the complete original pasted input', () => {
  const input = codec.encode(python, { files: [{ path: '/workspace/data.txt', name: 'data.txt' }] }, '/workspace');
  assert.equal(input[0].type, 'text');
  if (input[0].type !== 'text') throw new Error('Expected text input');
  assert.ok(input[0].text.startsWith(`${python}\n\n<files_input>`));
});

test('image-only input still uses the existing analysis prompt', () => {
  const input = codec.encode('   ', { images: [{ path: '/workspace/image.png' }] }, '/workspace');
  assert.deepEqual(input[0], { type: 'text', text: 'Please analyze the attached image(s).', text_elements: [] });
});

test('restoring a Codex input preserves the complete original text', () => {
  const reference = { nativeSessionId: 'native-thread', projectPath: '/workspace' };
  assert.equal(codec.decode(codec.encode(python, {}, '/workspace'), reference).content, python);
});

test('restoring an attached-file prompt preserves the complete original text', () => {
  const reference = { nativeSessionId: 'native-thread', projectPath: '/workspace' };
  assert.equal(codec.decode(codec.encode(python, { files: [{ path: '/workspace/data.txt', name: 'data.txt' }] }, '/workspace'), reference).content, python);
});

test('opaque image IDs cannot silently disappear before revert or queue replacement', () => {
  const reference = { nativeSessionId: 'thread', projectPath: '/tmp' };
  assert.throws(() => codec.decode([{ type: 'image', fileId: 'native-file' }], reference), { code: 'UNRESTORABLE_NATIVE_INPUT' });
  assert.deepEqual(codec.decode([{ type: 'localImage', path: '/tmp/a' }, { type: 'image', url: 'data:image/png;base64,AA==' }], reference).images,
    [{ path: '/tmp/a' }, { data: 'data:image/png;base64,AA==' }]);
});
