import { act, cleanup, render, renderHook, screen } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';

import { useToast } from '@/shared/hooks/useToast';
import { Toast } from '@/shared/ui/Toast';

afterEach(() => { cleanup(); vi.useRealTimers(); });
test('shared warning feedback remains visible for the existing three-second lifetime and repeated messages reset it', () => {
  vi.useFakeTimers();
  const view = renderHook(useToast);
  act(() => view.result.current.showToast('Existing project selected', 'warning'));
  act(() => vi.advanceTimersByTime(2000));
  expect(view.result.current.toast?.type).toBe('warning');
  act(() => view.result.current.showToast('Existing project selected', 'warning'));
  act(() => vi.advanceTimersByTime(2000));
  expect(view.result.current.toast?.message).toBe('Existing project selected');
  act(() => vi.advanceTimersByTime(1000));
  expect(view.result.current.toast).toBeNull();
});

test('warning and error toasts retain appropriate accessible feedback semantics in a body portal', () => {
  const view = render(<Toast toast={{message:'Existing project selected',type:'warning'}} />);
  expect(screen.getByRole('status').textContent).toBe('Existing project selected');
  view.rerender(<Toast toast={{message:'Could not save',type:'error'}} />);
  expect(screen.getByRole('alert').textContent).toBe('Could not save');
});
