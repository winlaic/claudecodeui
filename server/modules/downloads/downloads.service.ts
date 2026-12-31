import { randomUUID } from 'node:crypto';
import type { Readable } from 'node:stream';

type PendingDownload = {
  name: string;
  open: () => Promise<{ stream: Readable; size: number }>;
  expiry: NodeJS.Timeout;
};

const pending = new Map<string, PendingDownload>();

/** Authenticated file and asset routes bind a single browser download to an authorized source.
 * Store only the opener, never bytes or open descriptors. Expiry applies to starting the transfer.
 */
export function issueDownload(name: string, open: PendingDownload['open']): string {
  if (pending.size >= 512) takeDownload(pending.keys().next().value!);
  const id = randomUUID();
  const filename = name.split(/[\\/]/).pop()?.replace(/[\r\n\0]/g, '_').trim();
  const expiry = setTimeout(() => pending.delete(id), 30_000).unref();
  pending.set(id, { name: filename || 'download', open, expiry });
  return id;
}

/** The download route consumes the grant before any asynchronous file access to prevent replay. */
export function takeDownload(id: string) {
  const entry = pending.get(id);
  if (!entry) return;
  clearTimeout(entry.expiry);
  pending.delete(id);
  return entry;
}
