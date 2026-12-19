import { createHash, randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import mime from 'mime-types';

import { ensureImageAssetsDir, isAllowedImageMimeType } from '@/modules/assets/services/image-assets.service.js';

const MAX_VIEWED_IMAGE_BYTES = 32 * 1024 * 1024;
type RetainedViewedImage = { path: string; name: string; assetFilename?: string };
const pending = new Map<string, Promise<RetainedViewedImage>>();

/**
 * Providers archive images referenced by native view events before publishing
 * them. Only trusted provider paths enter here; this is not a client-supplied
 * filesystem lookup. Item identity makes each preview immutable, even when a
 * later tool overwrites/deletes the original screenshot or a thread is forked.
 */
export async function retainViewedImage(source: { provider: string; itemId: string; path: string }): Promise<RetainedViewedImage> {
  let sourcePath = source.path;
  try {
    if (sourcePath.startsWith('file:')) sourcePath = fileURLToPath(sourcePath);
  } catch { /* Invalid native paths stay visible as unavailable media. */ }
  const fallback = { path: sourcePath, name: path.basename(sourcePath) };
  const contentType = mime.lookup(sourcePath);
  if (!path.isAbsolute(sourcePath) || !contentType || !isAllowedImageMimeType(contentType)) return fallback;

  const key = createHash('sha256').update(JSON.stringify([source.provider, source.itemId, sourcePath])).digest('hex');
  const existing = pending.get(key);
  if (existing) return existing;
  const retain = async () => {
    let temporary: string | undefined;
    try {
      const assetsDir = await ensureImageAssetsDir();
      const destination = path.join(assetsDir, `view-${key}${path.extname(sourcePath).toLowerCase()}`);
      try {
        await fs.access(destination);
        return { ...fallback, path: destination, assetFilename: path.basename(destination) };
      } catch { /* First observation: capture while the original still exists. */ }
      const info = await fs.stat(sourcePath);
      if (!info.isFile() || info.size > MAX_VIEWED_IMAGE_BYTES) return fallback;
      temporary = path.join(assetsDir, `.view-${randomUUID()}.tmp`);
      await fs.copyFile(sourcePath, temporary);
      // Atomic publication prevents concurrent readers seeing a partial copy.
      // A competing process may have already published the same native item.
      try { await fs.link(temporary, destination); }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
      return { ...fallback, path: destination, assetFilename: path.basename(destination) };
    } catch {
      return fallback;
    } finally {
      if (temporary) await fs.unlink(temporary).catch(() => {});
    }
  };
  const operation = retain();
  pending.set(key, operation);
  try { return await operation; } finally { pending.delete(key); }
}
