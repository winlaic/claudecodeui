import path from 'node:path';

import { AppError, parseFilesInputTag } from '@/shared/index.js';
import { appendFilesInputTag, normalizeImageDescriptors } from '@/shared/image-attachments.js';
import type { AnyRecord, ProviderHistoryReference, SessionRestoredInput, SessionInputAttachment } from '@/shared/index.js';

import type { UserInput } from '../../../../../vendor/codex-app-server-protocol/v2/UserInput.js';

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

  decode(input: UserInput[], _reference: ProviderHistoryReference, _turnId = ''): SessionRestoredInput {
    // A display projection loses opaque references and rewrites question replies.
    // Fail before any destructive mutation if the composer cannot restore a part.
    const images: SessionInputAttachment[] = [];
    const text: string[] = [];
    for (const part of input) {
      if (part.type === 'text') text.push(part.text);
      else if (part.type === 'localImage') images.push({ path: part.path });
      else if (part.type === 'image' && 'url' in part) images.push({ data: part.url });
      else throw new AppError('This input contains an attachment or reference that cannot be restored. Keep the original message and reattach it manually.', {
        code: 'UNRESTORABLE_NATIVE_INPUT', statusCode: 409,
      });
    }
    const parsed = parseFilesInputTag(text.join('\n'));
    return { content: parsed.text, images: images.length ? images : undefined, files: parsed.attachments.length ? parsed.attachments : undefined };
  }
}
