import fsSync, { promises as fs } from 'node:fs';
import path from 'node:path';

import mime from 'mime-types';

import { getGlobalImageAssetsDir, toPosixPath } from '@/shared/image-attachments.js';

/**
 * Image mime types accepted for chat attachment uploads. SVG is allowed for
 * storage/preview even though some providers (Claude API) skip it at send time.
 */
const ALLOWED_IMAGE_MIME_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/gif',
  'image/webp',
  'image/svg+xml',
]);

// Used only by this service and the assets routes via the barrel file.
type StoredImageAsset = {
  /** Original upload filename, for display. */
  name: string;
  /** Absolute posix-normalized path inside the global assets folder. */
  path: string;
  size: number;
  mimeType: string;
};

// Shape of one multer-stored file; kept local because only this module reads it.
type UploadedImageFile = {
  originalname: string;
  filename: string;
  size: number;
  mimetype: string;
};

type UploadedAttachmentFile = UploadedImageFile;

/** Returns whether one uploaded mime type may be stored as a chat image asset. */
export function isAllowedImageMimeType(mimeType: string): boolean {
  return ALLOWED_IMAGE_MIME_TYPES.has(mimeType);
}

/** Creates the global `~/.cloudcli/assets` folder if needed and returns it. */
export async function ensureImageAssetsDir(): Promise<string> {
  const assetsDir = getGlobalImageAssetsDir();
  await fs.mkdir(assetsDir, { recursive: true });
  return assetsDir;
}

/**
 * Maps multer-stored upload files to the attachment records returned to the
 * chat composer. The absolute path is what providers receive and what session
 * history carries back to the UI.
 */
export function buildStoredImageRecords(files: UploadedImageFile[]): StoredImageAsset[] {
  const assetsDir = getGlobalImageAssetsDir();
  return files.map((file) => ({
    name: file.originalname,
    path: toPosixPath(path.join(assetsDir, file.filename)),
    size: file.size,
    mimeType: file.mimetype,
  }));
}

/**
 * Maps multer-stored files to provider-neutral attachment records for the
 * assets route. The shared storage format intentionally matches image records
 * so one uploaded file can move through queueing and provider dispatch.
 */
export function buildStoredAttachmentRecords(files: UploadedAttachmentFile[]): StoredImageAsset[] {
  return buildStoredImageRecords(files);
}

/**
 * Resolves one asset filename to its absolute path inside the global assets
 * folder, or null when the name is empty, contains path separators/traversal,
 * or would escape the folder. This is the only lookup the serving route uses,
 * so nothing outside `~/.cloudcli/assets` can ever be read through it.
 */
export function resolveImageAssetFile(filename: string): string | null {
  const trimmed = typeof filename === 'string' ? filename.trim() : '';
  if (!trimmed || trimmed.includes('/') || trimmed.includes('\\') || trimmed.includes('..')) {
    return null;
  }

  const assetsDir = path.resolve(getGlobalImageAssetsDir());
  const resolved = path.resolve(assetsDir, trimmed);
  if (!resolved.startsWith(assetsDir + path.sep)) {
    return null;
  }

  return resolved;
}

/**
 * Resolves a general chat attachment for the assets serving route. It shares
 * the image resolver's strict direct-child containment boundary.
 */
export function resolveAttachmentAssetFile(filename: string): string | null {
  return resolveImageAssetFile(filename);
}

/**
 * Validate an attachment before issuing its download grant. The file stream
 * is created only when the browser requests the bytes.
 */
export async function prepareStoredAttachmentAsset(filename: string) {
  const resolved = resolveAttachmentAssetFile(filename);
  if (!resolved) {
    return { status: 'invalid' as const };
  }

  const metadata = await fs.lstat(resolved).catch(() => null);
  if (!metadata?.isFile()) {
    return { status: 'missing' as const };
  }

  return {
    status: 'found' as const,
    contentType: mime.lookup(resolved) || 'application/octet-stream',
    open: async () => {
      // The grant may sit unused for a few seconds. Check the opened file again
      // before returning bytes so a replacement cannot redirect the download.
      const handle = await fs.open(resolved, fsSync.constants.O_RDONLY | fsSync.constants.O_NOFOLLOW);
      try {
        const current = await handle.stat();
        if (!current.isFile() || current.dev !== metadata.dev || current.ino !== metadata.ino) {
          throw new Error('Attachment changed');
        }
        return { size: current.size, stream: handle.createReadStream() };
      } catch (error) {
        await handle.close();
        throw error;
      }
    },
  };
}

/** The image and file preview routes need the original stream immediately. */
export async function openStoredAttachmentAsset(filename: string) {
  const asset = await prepareStoredAttachmentAsset(filename);
  if (asset.status !== 'found') return asset;
  try {
    return { status: asset.status, contentType: asset.contentType, ...await asset.open() };
  } catch {
    return { status: 'missing' as const };
  }
}

/** Reads one validated image and includes a source version for derived-memory-cache keys. */
export async function readStoredImageAsset(filename: string) {
  const resolved = resolveImageAssetFile(filename);
  if (!resolved) return { status: 'invalid' as const };
  try {
    const metadata = await fs.stat(resolved);
    if (!metadata.isFile()) return { status: 'invalid' as const };
    if (metadata.size > 32 * 1024 * 1024) return { status: 'too-large' as const };
    const content = await fs.readFile(resolved);
    return { status: 'found' as const, content, contentType: mime.lookup(resolved) || 'application/octet-stream',
      sourceKey: `asset:${filename}:${metadata.size}:${metadata.mtimeMs}` };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { status: 'missing' as const };
    throw error;
  }
}
