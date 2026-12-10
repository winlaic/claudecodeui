import { api } from '@/shared/api';
import type { SessionRestoredInput } from '@/shared/types';

/** ChatInterface restores uploaded and inline attachments to browser files before offering a reverted draft. */
export async function restoreHistoryDraftAttachments(input: SessionRestoredInput, sessionId?: string): Promise<File[]> {
  const attachments = [...(input.images ?? []).map((attachment, index) => ({ attachment, kind: 'images' as const, index })),
    ...(input.files ?? []).map((attachment, index) => ({ attachment, kind: 'files' as const, index }))];
  return Promise.all(attachments.map(async ({ attachment, kind, index }) => {
    const response = input.attachmentSource && sessionId
      ? await api.sessionHistory.attachment(sessionId, input.attachmentSource, kind, index)
      : attachment.path
      ? await api.assets.file(attachment.path.split(/[\\/]/).pop()!)
      : 'data' in attachment && typeof attachment.data === 'string' ? await fetch(attachment.data) : null;
    if (!response?.ok) throw new Error(`Could not restore attachment: ${attachment.name ?? attachment.path ?? 'image'}`);
    return new File([await response.blob()], attachment.name ?? attachment.path?.split(/[\\/]/).pop() ?? 'restored-attachment', { type: attachment.mimeType ?? response.headers.get('content-type') ?? 'application/octet-stream' });
  }));
}
