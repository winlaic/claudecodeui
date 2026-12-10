import path from 'node:path';
import { access, realpath } from 'node:fs/promises';

import { getGlobalImageAssetsDir } from '@/shared/image-attachments.js';
import type { SessionRestoredInput, SessionInputAttachment } from '@/shared/index.js';
import { AppError } from '@/shared/index.js';

/** Queue transport parses user input without trusting any attachment ownership claimed by the client. */
export function parseSessionInput(value: unknown): SessionRestoredInput {
  if (!value || typeof value !== 'object') throw new AppError('Invalid input.', { code: 'INVALID_INPUT', statusCode: 400 });
  const body = value as Record<string, unknown>;
  if (typeof body.content !== 'string' || body.content.length > 1_000_000) throw new AppError('Invalid input text.', { code: 'INVALID_INPUT', statusCode: 400 });
  const parse = (value: unknown): SessionInputAttachment[] | undefined => {
    if (value === undefined) return undefined;
    if (!Array.isArray(value) || value.length > 64) throw new AppError('Invalid attachments.', { code: 'INVALID_ATTACHMENTS', statusCode: 400 });
    return value.map((entry: unknown) => {
      if (!entry || typeof entry !== 'object') throw new AppError('Invalid attachment.', { code: 'INVALID_ATTACHMENTS', statusCode: 400 });
      const source = entry as Record<string, unknown>;
      if ((typeof source.path !== 'string' || !source.path) && (typeof source.data !== 'string' || !source.data)) throw new AppError('Attachment reference is required.', { code: 'INVALID_ATTACHMENTS', statusCode: 400 });
      return { path: typeof source.path === 'string' ? source.path : undefined, data: typeof source.data === 'string' ? source.data : undefined,
        name: typeof source.name === 'string' ? source.name : undefined, mimeType: typeof source.mimeType === 'string' ? source.mimeType : undefined,
        size: typeof source.size === 'number' ? source.size : undefined };
    });
  };
  const input = { content: body.content, images: parse(body.images), files: parse(body.files) };
  if (!input.content.trim() && !input.images?.length && !input.files?.length) throw new AppError('Input is empty.', { code: 'INVALID_INPUT', statusCode: 400 });
  return input;
}

/** Queue coordination and native edit admission verify uploads or attachments resolved from an existing native input. */
export async function verifySessionInput(value: unknown, trustedInput?: SessionRestoredInput, projectPath?: string): Promise<SessionRestoredInput> {
  const input = parseSessionInput(value);
  const root = path.resolve(getGlobalImageAssetsDir());
  for (const kind of ['images', 'files'] as const) for (const attachment of input[kind] ?? []) {
    const owned = trustedInput?.[kind]?.some((existing) => existing.path === attachment.path && existing.data === attachment.data);
    if (!attachment.path) {
      if (kind !== 'images' || !owned || !attachment.data?.match(/^data:image\/[a-z0-9.+-]+;base64,[a-zA-Z0-9+/=\s]+$/)) throw new AppError('Restore or upload this image before submitting.', { code: 'INVALID_ATTACHMENTS', statusCode: 400 });
      continue;
    }
    const resolved = path.resolve(owned ? projectPath ?? root : root, attachment.path);
    if (!owned && path.dirname(resolved) !== root) throw new AppError('Attachment is outside the upload store.', { code: 'INVALID_ATTACHMENTS', statusCode: 400 });
    try {
      if (!owned && path.dirname(await realpath(resolved)) !== await realpath(root)) throw new Error('Attachment symlink leaves upload store.');
      await access(resolved);
    } catch { throw new AppError('An attachment is unavailable. Restore or upload it before submitting.', { code: 'ATTACHMENT_UNAVAILABLE', statusCode: 409 }); }
  }
  return input;
}
