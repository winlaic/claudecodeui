import sharp from 'sharp';

export type ImageVariant = 'preview' | 'compressed' | 'original';
type DeliveredImage = { content: Buffer; contentType: string; variant: ImageVariant };

const MAX_CACHE_BYTES = 64 * 1024 * 1024;
const MAX_CACHE_ENTRIES = 128;
const MAX_TRANSFORM_SOURCE_BYTES = 32 * 1024 * 1024;
const cache = new Map<string, DeliveredImage>();
const pending = new Map<string, Promise<DeliveredImage>>();
let cacheBytes = 0;

/** Return an on-demand image variant, caching only derived bytes in a bounded in-memory LRU. */
export async function getImageVariant(sourceKey: string, source: Buffer, sourceType: string, requested: ImageVariant): Promise<DeliveredImage> {
  if (requested === 'original' || source.length > MAX_TRANSFORM_SOURCE_BYTES
    || !['image/jpeg', 'image/png', 'image/webp'].includes(sourceType)) {
    return { content: source, contentType: sourceType, variant: 'original' };
  }

  const key = `${sourceKey}:${requested}`;
  const cached = cache.get(key);
  if (cached) {
    cache.delete(key);
    cache.set(key, cached);
    return cached;
  }
  const active = pending.get(key);
  if (active) return active;

  const work = (async (): Promise<DeliveredImage> => {
    try {
      const image = sharp(source, { limitInputPixels: 64_000_000, animated: false });
      const metadata = await image.metadata();
      if (metadata.pages && metadata.pages > 1) return { content: source, contentType: sourceType, variant: 'original' };
      const preview = requested === 'preview';
      const content = await image.rotate().resize({ width: preview ? 480 : 1920, height: preview ? 480 : 1920,
        fit: 'inside', withoutEnlargement: true }).webp({ quality: preview ? 68 : 82 }).toBuffer();
      if (requested === 'compressed' && content.length >= source.length) {
        return { content: source, contentType: sourceType, variant: 'original' };
      }
      const result: DeliveredImage = { content, contentType: 'image/webp', variant: requested };
      if (content.length <= MAX_CACHE_BYTES) {
        cache.set(key, result);
        cacheBytes += content.length;
        while (cacheBytes > MAX_CACHE_BYTES || cache.size > MAX_CACHE_ENTRIES) {
          const oldest = cache.keys().next().value;
          if (oldest === undefined) break;
          cacheBytes -= cache.get(oldest)!.content.length;
          cache.delete(oldest);
        }
      }
      return result;
    } catch {
      return { content: source, contentType: sourceType, variant: 'original' };
    } finally {
      pending.delete(key);
    }
  })();
  pending.set(key, work);
  return work;
}
