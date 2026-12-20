import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

import '@/modules/i18n';
import MessageCopyControl from '@/modules/chat/transcript/MessageCopyControl';
import { copyTextToClipboard } from '@/shared/utils';

vi.mock('@/shared/utils', () => ({ copyTextToClipboard: vi.fn(async () => true) }));

it('copies either format directly without a format picker', async () => {
  const content = '# Heading\n\n**Bold** and `code`';
  render(<MessageCopyControl content={content} messageType="assistant" />);
  expect(screen.getAllByRole('button')).toHaveLength(2);
  fireEvent.click(screen.getByRole('button', { name: 'Copy as markdown' }));
  await waitFor(() => expect(copyTextToClipboard).toHaveBeenLastCalledWith(content));
  fireEvent.click(screen.getByRole('button', { name: 'Copy as text' }));
  await waitFor(() => expect(copyTextToClipboard).toHaveBeenLastCalledWith('Heading\n\nBold and code'));
  expect(screen.queryByRole('menu')).toBeNull();
});

it('retains a single copy action for user messages', async () => {
  render(<MessageCopyControl content="A plain prompt" messageType="user" />);
  expect(screen.getAllByRole('button')).toHaveLength(1);
  fireEvent.click(screen.getByRole('button', { name: 'Copy message' }));
  await waitFor(() => expect(copyTextToClipboard).toHaveBeenLastCalledWith('A plain prompt'));
});
