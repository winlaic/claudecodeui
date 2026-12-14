import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

import HistoryLoadingStatus from '@/modules/chat/transcript/HistoryLoadingStatus';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: () => 'Loading older messages...' }) }));

it('keeps prefetch silent and follows reaching/leaving the physical scroll boundary', () => {
  const container = document.createElement('div');
  container.scrollTop = 400;
  render(<HistoryLoadingStatus containerRef={{ current: container }} isLoading />);
  expect(screen.queryByRole('status')).toBeNull();
  container.scrollTop = 0;
  fireEvent.scroll(container);
  expect(screen.getByRole('status').textContent).toBe('Loading older messages...');
  container.scrollTop = 20;
  fireEvent.scroll(container);
  expect(screen.queryByRole('status')).toBeNull();
  container.scrollTop = 0;
  fireEvent.scroll(container);
  expect(screen.getByRole('status')).toBeTruthy();
});

it('shows feedback only while history is pending, including a request starting at the boundary', () => {
  const containerRef = { current: document.createElement('div') };
  const view = render(<HistoryLoadingStatus containerRef={containerRef} isLoading={false} />);
  expect(screen.queryByRole('status')).toBeNull();
  view.rerender(<HistoryLoadingStatus containerRef={containerRef} isLoading />);
  expect(screen.getByRole('status')).toBeTruthy();
  view.rerender(<HistoryLoadingStatus containerRef={containerRef} isLoading={false} />);
  expect(screen.queryByRole('status')).toBeNull();
});

it('does not treat partial consumption of the buffer as reaching the top', () => {
  const container = document.createElement('div');
  container.scrollTop = 2;
  render(<HistoryLoadingStatus containerRef={{ current: container }} isLoading />);
  expect(screen.queryByRole('status')).toBeNull();
  container.scrollTop = 0.5;
  fireEvent.scroll(container);
  expect(screen.getByRole('status')).toBeTruthy();
});

it('ignores a previous scroll container after the viewed conversation is replaced', () => {
  const previous = document.createElement('div');
  const next = document.createElement('div');
  next.scrollTop = 300;
  const view = render(<HistoryLoadingStatus containerRef={{ current: previous }} isLoading />);
  expect(screen.getByRole('status')).toBeTruthy();
  view.rerender(<HistoryLoadingStatus containerRef={{ current: next }} isLoading />);
  fireEvent.scroll(previous);
  expect(screen.queryByRole('status')).toBeNull();
  next.scrollTop = 0;
  fireEvent.scroll(next);
  expect(screen.getByRole('status')).toBeTruthy();
});

it('does not announce a loading boundary without a mounted scroll viewport', () => {
  render(<HistoryLoadingStatus containerRef={{ current: null }} isLoading />);
  expect(screen.queryByRole('status')).toBeNull();
});
