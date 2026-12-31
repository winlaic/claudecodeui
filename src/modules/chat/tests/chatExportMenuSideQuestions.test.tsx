import assert from 'node:assert/strict';

import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, it, vi } from 'vitest';
import type * as ReactI18nextModule from 'react-i18next';

import ChatExportMenu from '@/modules/chat/transcript/ChatExportMenu';
import { api } from '@/shared/api';
import type * as ChatExportModule from '@/modules/chat/utils/chatExport';

const downloadTranscriptExport = vi.fn();

vi.mock('react-i18next', async (importOriginal) => ({
  ...(await importOriginal<typeof ReactI18nextModule>()),
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en' } }),
}));

vi.mock('@/modules/chat/utils/chatExport', async (importOriginal) => {
  const actual = await importOriginal<typeof ChatExportModule>();
  return { ...actual, downloadTranscriptExport: (...args: unknown[]) => downloadTranscriptExport(...args) };
});

const target = { sessionId: 'other', sessionName: 'S', provider: 'claude', projectId: 'project' } as const;
const openMenu = () => {
  const onClose = vi.fn();
  render(<ChatExportMenu target={target} onClose={onClose} />);
  return onClose;
};

beforeEach(() => {
  downloadTranscriptExport.mockReset().mockResolvedValue(undefined);
  vi.spyOn(api.providers, 'sessionMessages').mockImplementation(async () => new Response(JSON.stringify({
    success: true,
    data: {
      messages: [{ id: 'm1', kind: 'text', role: 'user', sessionId: 'other', content: 'hello', timestamp: '2026-10-26T10:00:00.000Z' }],
      sideQuestions: [{ id: 'q1', sessionId: 'other', question: 'aside', answer: 'reply', status: 'done', createdAt: '2026-10-26T10:01:00.000Z' }],
      hasMore: false,
    },
  })));
});
afterEach(() => vi.restoreAllMocks());

describe('ChatExportMenu side-question option', () => {
  it.each([false, true])('exports only the chosen session with includeSideQuestions=%s', async include => {
    const onClose = openMenu();
    const toggle = screen.getByRole('switch', { name: 'export.includeSideQuestions' });
    assert.equal(toggle.getAttribute('aria-checked'), 'false');
    if (include) fireEvent.click(toggle);
    fireEvent.click(screen.getByText('export.markdown.label'));
    await waitFor(() => assert.equal(onClose.mock.calls.length, 1));
    assert.equal(vi.mocked(api.providers.sessionMessages).mock.calls[0][0], 'other');
    const [format, input] = downloadTranscriptExport.mock.calls[0];
    assert.equal(format, 'markdown');
    assert.equal(input.includeSideQuestions, include);
    assert.deepEqual(input.messages.map((message: { content: string }) => message.content), include ? ['hello', 'aside', 'reply'] : ['hello']);
  });

  it('keeps cancellation available and suppresses a pending download', async () => {
    let finish!: () => void;
    downloadTranscriptExport.mockReturnValue(new Promise<void>(resolve => { finish = resolve; }));
    const onClose = openMenu();
    fireEvent.click(screen.getByText('export.markdown.label'));
    await waitFor(() => assert.equal(downloadTranscriptExport.mock.calls.length, 1));
    fireEvent.click(screen.getByText('export.cancel'));
    assert.equal(downloadTranscriptExport.mock.calls[0][2].aborted, true);
    await act(async () => finish());
    assert.equal(onClose.mock.calls.length, 0);
    assert.equal(screen.queryByText('export.cancel'), null);
  });
});
