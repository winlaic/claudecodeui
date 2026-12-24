import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { i18n } from '@/modules/i18n';
import { api } from '@/shared/api';
import type { NormalizedMessage } from '@/shared/types';
import { normalizedToChatMessages } from '@/modules/chat/hooks/useChatMessages';
import MessageComponent from '@/modules/chat/transcript/MessageComponent';
import { TranscriptRenderContext } from '@/modules/chat/context/TranscriptRenderContext';
import { TranscriptSessionContext } from '@/modules/chat/context/TranscriptSessionContext';

const base = { sessionId: 'session', provider: 'codex' as const, timestamp: '2026-12-19T08:00:00Z' };
const row = (message: NormalizedMessage) => <MessageComponent
  message={normalizedToChatMessages([message])[0]} prevMessage={null} createDiff={() => []}
  provider="codex" selectedProject={{ projectId: 'project', displayName: 'Project', fullPath: '/tmp' }} />;

afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it('shows an image-view notice with its actual image and an expandable preview', async () => {
  vi.stubGlobal('URL', { createObjectURL: vi.fn(() => 'blob:preview'), revokeObjectURL: vi.fn() });
  vi.spyOn(api.assets, 'image').mockResolvedValue({ ok: false } as Response);
  const file = vi.spyOn(api, 'readFileBlob').mockResolvedValue({ ok: true, blob: async () => new Blob(['image']) } as Response);
  const message: NormalizedMessage = { ...base, id: 'image', kind: 'task_notification', notificationType: 'image_view',
    summary: 'imageView', status: 'completed', images: [{ path: '/tmp/chart.png' }] };
  const { container } = render(row(message));
  expect(screen.getByText('Viewed image')).toBeDefined();
  expect(screen.queryByText('imageView')).toBeNull();
  expect(container.querySelector('.transcript-inline-note .lucide-image')).not.toBeNull();
  expect((await screen.findByRole('img', { name: 'chart.png' })).getAttribute('src')).toBe('blob:preview');
  expect(file).toHaveBeenCalledWith('project', '/tmp/chart.png', expect.objectContaining({ signal: expect.any(AbortSignal) }), 'preview');
  fireEvent.click(screen.getByRole('button', { name: /chart.png/ }));
  expect(screen.getByRole('dialog', { name: 'chart.png' })).toBeDefined();
  // Native modal dialogs receive cancel on Escape; jsdom does not synthesize it.
  fireEvent(screen.getByRole('dialog', { name: 'chart.png' }), new Event('cancel', { cancelable: true }));
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('reads the native record by session and item without reading a temporary file or an extra stored asset', async () => {
  vi.stubGlobal('URL', { createObjectURL: vi.fn(() => 'blob:native'), revokeObjectURL: vi.fn() });
  const asset = vi.spyOn(api.assets, 'image');
  const recorded = vi.spyOn(api.sessionHistory, 'viewedImage').mockResolvedValue({ ok: true, blob: async () => new Blob(['pixels']) } as Response);
  const file = vi.spyOn(api, 'readFileBlob');
  render(<TranscriptSessionContext.Provider value={{ sessionId: 'session' }}>{row({ ...base, id: 'image', kind: 'task_notification', notificationType: 'image_view',
    summary: 'Viewed image', images: [{ path: '/tmp/screen.png', name: 'screen.png', nativeSource: { turnId: 'turn', itemId: 'image' } }] })}</TranscriptSessionContext.Provider>);
  expect((await screen.findByRole('img', { name: 'screen.png' })).getAttribute('src')).toBe('blob:native');
  expect(recorded).toHaveBeenCalledWith('session', 'turn', 'image', expect.anything(), 'preview');
  expect(asset).not.toHaveBeenCalled();
  expect(file).not.toHaveBeenCalled();
});

it('decodes legacy file URIs and explains unavailable media without showing an unrelated basename match', async () => {
  const OriginalURL = URL;
  vi.stubGlobal('URL', class extends OriginalURL {
    static createObjectURL = vi.fn();
    static revokeObjectURL = vi.fn();
  });
  const asset = vi.spyOn(api.assets, 'image');
  const file = vi.spyOn(api, 'readFileBlob').mockResolvedValue({ ok: false } as Response);
  render(row({ ...base, id: 'image', kind: 'task_notification', notificationType: 'image_view',
    images: [{ path: 'file:///project/screen%20shot.png' }] }));
  await screen.findByText('Image unavailable; the source file may have been removed.');
  expect(file).toHaveBeenCalledWith('project', '/project/screen shot.png', expect.anything(), 'preview');
  expect(asset).not.toHaveBeenCalled();
  expect(screen.queryByRole('img')).toBeNull();
});

it('uses the unavailable state for browser decode errors as well as failed HTTP requests', async () => {
  render(row({ ...base, id: 'image', kind: 'task_notification', notificationType: 'image_view',
    images: [{ data: 'data:image/png;base64,invalid', name: 'screen.png' }] }));
  fireEvent.error(screen.getByRole('img', { name: 'screen.png' }));
  expect(screen.getByText('Image unavailable; the source file may have been removed.')).toBeDefined();
  expect(screen.queryByRole('img')).toBeNull();
});

it('distinguishes running, completed and failed compaction without a colored dot', () => {
  const compaction: NormalizedMessage = { ...base, id: 'compact', kind: 'text', role: 'assistant', content: '', compact: { phase: 'running' } };
  const { container, rerender } = render(row(compaction));
  expect(screen.getByText('Compacting conversation…')).toBeDefined();
  expect(container.querySelector('.lucide-loader-circle.animate-spin')).not.toBeNull();
  rerender(row({ ...compaction, compact: { phase: 'done' } }));
  expect(screen.getByText('Conversation compacted')).toBeDefined();
  expect(container.querySelector('.lucide-archive')).not.toBeNull();
  expect(container.querySelector('.animate-spin')).toBeNull();
  rerender(row({ ...compaction, compact: { phase: 'failed' } }));
  expect(screen.getByText('Conversation compaction failed')).toBeDefined();
  expect(container.querySelector('.lucide-triangle-alert')).not.toBeNull();
});

it('retains the compaction summary disclosure and includes it in exports', () => {
  const rows = normalizedToChatMessages([
    { ...base, id: 'compact', kind: 'text', role: 'assistant', content: '', compact: { phase: 'done' } },
    { ...base, id: 'summary', kind: 'text', role: 'assistant', content: 'Summary body', isCompactSummary: true },
  ]);
  const content = <MessageComponent message={rows[0]} prevMessage={null} createDiff={() => []} provider="codex" />;
  const { container, rerender } = render(content);
  const disclosure = container.querySelector('details')!;
  expect(disclosure.open).toBe(false);
  expect(screen.getByText('Conversation compacted').closest('summary')).not.toBeNull();
  fireEvent.click(screen.getByText('Conversation compacted'));
  expect(disclosure.open).toBe(true);
  expect(screen.getByText('Summary body')).toBeDefined();
  rerender(<TranscriptRenderContext.Provider value={{ isExporting: true }}>{content}</TranscriptRenderContext.Provider>);
  expect(container.querySelector('details')?.open).toBe(true);
});

it('keeps ordinary task notices neutral and uses localized native image and compaction labels', async () => {
  const { container, rerender } = render(row({ ...base, id: 'notice', kind: 'task_notification', summary: 'Review completed', status: 'info' }));
  expect(screen.getByText('Review completed')).toBeDefined();
  expect(container.querySelector('.transcript-inline-note .lucide-info')).not.toBeNull();
  try {
    await i18n.changeLanguage('zh-CN');
    rerender(row({ ...base, id: 'image', kind: 'task_notification', notificationType: 'image_view', summary: 'imageView' }));
    await waitFor(() => expect(screen.getByText('已查看图片')).toBeDefined());
    rerender(row({ ...base, id: 'compact', kind: 'text', compact: { phase: 'done' } }));
    expect(screen.getByText('对话已压缩')).toBeDefined();
  } finally { await i18n.changeLanguage('en'); }
});
