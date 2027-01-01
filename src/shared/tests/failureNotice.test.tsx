import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';

import '@/modules/i18n';
import { FailureNotice } from '@/shared/ui/FailureNotice';
import { copyTextToClipboard } from '@/shared/utils';

vi.mock('@/shared/utils', () => ({ copyTextToClipboard: vi.fn(async () => true) }));
afterEach(cleanup);

it('copies only the displayed diagnostics and collapses the details on a new error', async () => {
  const details = {
    status: 502, requestId: 'request-1', headers: { cookie: 'private' },
    message: 'Bearer secret https://example.org/?token=secret&key=private <html>proxy</html>',
  };
  const view = render(<FailureNotice title="History" details={details} />);
  const summary = screen.getByText('Error details');
  expect(summary.closest('details')?.open).toBe(false);
  fireEvent.click(summary);
  const text = view.container.querySelector('pre')?.textContent;
  expect(text).toContain('HTTP 502');
  expect(text).toContain('request-1');
  expect(text).not.toMatch(/secret|private|proxy/);
  fireEvent.click(screen.getByRole('button', { name: 'Copy details' }));
  expect(await screen.findByRole('status')).toBeTruthy();
  expect(copyTextToClipboard).toHaveBeenCalledWith(text);

  view.rerender(<FailureNotice title="History" details="HTTP 504" />);
  expect(screen.getByText('Error details').closest('details')?.open).toBe(false);
  expect(screen.queryByRole('status')).toBeNull();
  expect(screen.getByText('The server took too long to respond.')).toBeTruthy();
});

it('leaves retry to the user and keeps dismiss separate from retry', () => {
  const retry = vi.fn();
  const dismiss = vi.fn();
  render(<FailureNotice title="Upload" compact details="Failed to fetch" onRetry={retry} onDismiss={dismiss} />);
  expect(retry).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Close' }));
  expect(dismiss).toHaveBeenCalledOnce();
  expect(retry).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
  expect(retry).toHaveBeenCalledOnce();
});
