import { expect, test } from 'vitest';

import { isBinaryFile } from '@/modules/code-editor/utils/binaryFile';
import { isBinaryContent } from '@/protocol/fileContent';

test('Android packages cannot enter the text editor', () => {
  expect(isBinaryFile('release.apk')).toBe(true);
  expect(isBinaryFile('release.AAB')).toBe(true);
});

test('content detection rejects binary signatures and invalid UTF-8 while allowing multilingual text', () => {
  expect(isBinaryContent(new TextEncoder().encode('你好，text\n'))).toBe(false);
  expect(isBinaryContent(new TextEncoder().encode('PKG_CONFIG=value'))).toBe(false);
  expect(isBinaryContent(new Uint8Array([0xff, 0xfe]))).toBe(true);
  expect(isBinaryContent(new Uint8Array([80, 75, 3, 4]))).toBe(true);
  expect(isBinaryContent(new Uint8Array([65, 0, 66]))).toBe(true);
  expect(isBinaryContent(new Uint8Array([0xe4, 0xbd]))).toBe(false);
});
