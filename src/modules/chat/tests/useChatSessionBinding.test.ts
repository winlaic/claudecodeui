import { renderHook } from '@testing-library/react';
import { expect, test } from 'vitest';

import { useChatSessionBinding } from '@/modules/chat/hooks/useChatSessionBinding';

test('callbacks retained by an interaction follow the committed navigation and binding', () => {
  const initialProps: { route: string | null; bound: string | null } = { route: 'A', bound: 'A' };
  const view = renderHook(({ route, bound }) => (
    useChatSessionBinding(route, bound)
  ), { initialProps });
  const retainedCheck = view.result.current.isCurrentSession;
  expect(retainedCheck('A')).toBe(true);

  view.rerender({ route: 'B', bound: 'A' });
  expect(view.result.current.isSessionBound).toBe(false);
  expect(retainedCheck()).toBe(false);
  expect(retainedCheck('A')).toBe(false);

  view.rerender({ route: 'B', bound: 'B' });
  expect(view.result.current.isSessionBound).toBe(true);
  expect(retainedCheck('A')).toBe(false);
  expect(retainedCheck('B')).toBe(true);

  view.rerender({ route: null, bound: null });
  expect(retainedCheck()).toBe(true);
  expect(retainedCheck('B')).toBe(false);
});
