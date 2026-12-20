import { expect, test } from 'vitest';

import { formatTranscriptAnnotations } from '@/modules/chat/utils/formatTranscriptAnnotations';

test('keeps quotes, each comment and reply in separate Markdown blocks', () => {
  expect(formatTranscriptAnnotations('My reply', 'first line\nsecond line', [
    { id: 'one', quote: 'quoted line\nnext line', text: 'First comment', anchorKey: 'row-1' },
    { id: 'two', quote: 'Another quote', text: 'Second comment', anchorKey: 'row-2' },
  ])).toBe('> first line\n> second line\n\n> quoted line\n> next line\n\nFirst comment\n\n> Another quote\n\nSecond comment\n\nMy reply');
});

test('comments can be sent alone, while a quote alone remains an empty reply', () => {
  expect(formatTranscriptAnnotations('', '', [{ id: 'one', quote: 'Agent line', text: 'Please clarify', anchorKey: 'row-1' }]))
    .toBe('> Agent line\n\nPlease clarify');
  expect(formatTranscriptAnnotations('', 'Agent line', [])).toBe('> Agent line');
});

test('leaves an ordinary message exactly as typed', () => {
  expect(formatTranscriptAnnotations('  keep my spacing  \n', '', [])).toBe('  keep my spacing  \n');
});
