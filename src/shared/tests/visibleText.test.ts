import { expect, it } from 'vitest';

import { hasVisibleText } from '@/shared/utils';

it.each([undefined, null, '', ' \n\t', '\u200b'.repeat(27), '\u200c\u200d\u2060\u200e\u200f\ufe0f', ' \u00ad\u034f '])('recognizes invisible-only text (%j)', text => {
  expect(hasVisibleText(text)).toBe(false);
});

it.each(['**Checking files**', '\u200b检查中\u200b', '👩‍💻', 'می\u200cروم', '\u200fمرحبا', '❤️'])('preserves visible text with meaningful Unicode formatting (%j)', text => {
  expect(hasVisibleText(text)).toBe(true);
});
