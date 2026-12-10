import { api } from '@/shared/api';
import type { SessionRestoredInput } from '@/shared/types';

/** ChatInterface restores uploaded and inline attachments to browser files before offering a reverted draft. */
export async function restoreHistoryDraftAttachments(input: SessionRestoredInput): Promise<File[]> {
  return Promise.all([...(input.images ?? []), ...(input.files ?? [])].map(async (attachment) => {
    const response = attachment.path
      ? await api.assets.file(attachment.path.split(/[\\/]/).pop()!)
      : 'data' in attachment && typeof attachment.data === 'string' ? await fetch(attachment.data) : null;
    if (!response?.ok) throw new Error(`Could not restore attachment: ${attachment.name ?? attachment.path ?? 'image'}`);
    return new File([await response.blob()], attachment.name ?? 'restored-attachment', { type: attachment.mimeType ?? response.headers.get('content-type') ?? 'application/octet-stream' });
  }));
}
