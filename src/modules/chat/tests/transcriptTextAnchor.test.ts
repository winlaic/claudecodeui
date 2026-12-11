import { afterEach, expect, it, vi } from 'vitest';

import { captureTranscriptTextAnchor, readTranscriptAnchorRect } from '@/modules/chat/utils/transcriptTextAnchor';

const SELECTOR = '[data-transcript-block]';
const originalDescriptors = [
  { target: document, key: 'caretRangeFromPoint', descriptor: Object.getOwnPropertyDescriptor(document, 'caretRangeFromPoint') },
  { target: document, key: 'caretPositionFromPoint', descriptor: Object.getOwnPropertyDescriptor(document, 'caretPositionFromPoint') },
  { target: Range.prototype, key: 'getBoundingClientRect', descriptor: Object.getOwnPropertyDescriptor(Range.prototype, 'getBoundingClientRect') },
];
afterEach(() => {
  vi.restoreAllMocks();
  for (const { target, key, descriptor } of originalDescriptors) {
    if (descriptor) Object.defineProperty(target, key, descriptor);
    else Reflect.deleteProperty(target, key);
  }
});

it('resolves a text offset after Markdown recreates and splits its text nodes', () => {
  const row = document.createElement('div');
  const block = document.createElement('div'); block.dataset.transcriptBlock = 'paragraph'; row.appendChild(block);
  const original = document.createTextNode('abcdefghij'); block.appendChild(original);
  const caret = document.createRange(); caret.setStart(original, 7); caret.collapse(true);
  Object.defineProperty(document, 'caretRangeFromPoint', { configurable: true, value: () => caret });
  Object.defineProperty(document, 'caretPositionFromPoint', { configurable: true, value: undefined });
  const starts: { node: Node; offset: number }[] = [];
  Object.defineProperty(Range.prototype, 'getBoundingClientRect', { configurable: true, value: function(this: Range) {
    starts.push({ node: this.startContainer, offset: this.startOffset });
    return { top: 180, bottom: 200, height: 20 } as DOMRect;
  } });
  const anchor = captureTranscriptTextAnchor(row, 100, 190, SELECTOR)!;
  expect(anchor.textOffset).toBe(7); expect(anchor.blockIndex).toBe(0);
  block.replaceChildren(document.createTextNode('abc'), document.createTextNode('defghij'));
  expect(readTranscriptAnchorRect(row, anchor, SELECTOR).top).toBe(180);
  expect(starts.at(-1)).toEqual({ node: block.lastChild, offset: 4 });
});

it('uses the preceding visible glyph when the caret addresses an invisible newline', () => {
  const row = document.createElement('div'); const block = document.createElement('div'); block.dataset.transcriptBlock = 'paragraph'; row.appendChild(block);
  const text = document.createTextNode('abc'); block.append(text, document.createElement('br'), document.createTextNode('\n'));
  const caret = document.createRange(); caret.setStart(text, 3); caret.collapse(true);
  Object.defineProperty(document, 'caretRangeFromPoint', { configurable: true, value: () => caret });
  Object.defineProperty(document, 'caretPositionFromPoint', { configurable: true, value: undefined });
  Object.defineProperty(Range.prototype, 'getBoundingClientRect', { configurable: true, value: function(this: Range) {
    return { top: 180, height: this.startContainer.textContent === '\n' ? 0 : 20 } as DOMRect;
  } });
  const anchor = captureTranscriptTextAnchor(row, 100, 190, SELECTOR)!;
  expect(anchor.textOffset).toBe(3); expect(anchor.rect.height).toBe(20);
  expect(readTranscriptAnchorRect(row, anchor, SELECTOR).height).toBe(20);
});
