import path from 'node:path';

import { projectCodexItem } from '@/modules/providers/list/codex/codex-item.projector.js';
import { appendFilesInputTag, normalizeImageDescriptors } from '@/shared/image-attachments.js';
import type { AnyRecord, ProviderHistoryReference, SessionRestoredInput, SessionInputAttachment } from '@/shared/index.js';

import type { UserInput } from '../../../../../vendor/codex-app-server-protocol/v2/UserInput.js';

function decodeAttachments(value: unknown): SessionInputAttachment[] | undefined {
  if (!Array.isArray(value)) return undefined;
  return value.map((entry: unknown) => {
    if (!entry || typeof entry !== 'object') throw new Error('Invalid restored attachment.');
    const attachment = entry as Record<string, unknown>;
    if (typeof attachment.path !== 'string' && typeof attachment.data !== 'string') throw new Error('Restored attachment has no reference.');
    return { path: typeof attachment.path === 'string' ? attachment.path : undefined,
      data: typeof attachment.data === 'string' ? attachment.data : undefined,
      name: typeof attachment.name === 'string' ? attachment.name : undefined,
      mimeType: typeof attachment.mimeType === 'string' ? attachment.mimeType : undefined,
      size: typeof attachment.size === 'number' ? attachment.size : undefined };
  });
}

/** Native runtime, queue and history adapters share one attachment and text input representation. */
export class CodexInputCodec {
  encode(command: string, options: AnyRecord, cwd: string): UserInput[] {
    const images = normalizeImageDescriptors(options.images);
    const inline = Array.isArray(options.images) ? options.images.filter((entry) => !entry.path && typeof entry.data === 'string').map((entry): UserInput => ({ type: 'image', url: entry.data })) : [];
    const text = appendFilesInputTag(command, options.files);
    // Whitespace is meaningful in pasted code; trim is only a blank-input check.
    const hasText = text.trim().length > 0;
    const submittedText = hasText || images.length === 0 ? text : 'Please analyze the attached image(s).';
    return [{ type: 'text', text: submittedText, text_elements: [] },
      ...images.map((image): UserInput => ({ type: 'localImage', path: path.resolve(cwd, image.path) })), ...inline];
  }

  decode(input: UserInput[], reference: ProviderHistoryReference, turnId = ''): SessionRestoredInput {
    const projected = projectCodexItem({ type: 'userMessage', id: 'restore-input', clientId: null, content: input }, {
      sessionId: null, threadId: reference.nativeSessionId, turnId, primaryInput: true,
    })[0];
    return { content: projected?.content ?? '', images: decodeAttachments(projected?.images), files: decodeAttachments(projected?.files) };
  }
}
