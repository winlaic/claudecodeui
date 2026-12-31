import { randomBytes, randomUUID } from 'node:crypto';
import type { Readable } from 'node:stream';

import { secretsMatch } from '@/shared/utils.js';

type PendingDownload = {
  name: string;
  open: () => Promise<{ stream: Readable; size: number }>;
  proof: string;
  expiresAt: number;
  expiry: NodeJS.Timeout;
};

const pending = new Map<string, PendingDownload>();
const LIFETIME_MS = 30_000;

function discard(id: string) {
  const entry = pending.get(id);
  if (entry) clearTimeout(entry.expiry);
  pending.delete(id);
}

/** Authenticated file and asset routes bind a single browser download to an authorized source.
 * Store only the opener, never bytes or open descriptors. Expiry applies to starting the transfer.
 */
export function createDownloadGrant(name: string, open: PendingDownload['open']) {
  if (pending.size >= 512) discard(pending.keys().next().value!);
  const id = randomUUID();
  const proof = randomBytes(32).toString('base64url');
  const filename = name.split(/[\\/]/).pop()?.replace(/[\r\n\0]/g, '_').trim();
  const expiry = setTimeout(() => pending.delete(id), LIFETIME_MS).unref();
  pending.set(id, { name: filename || 'download', open, proof, expiresAt: Date.now() + LIFETIME_MS, expiry });
  return { id, proof, maxAge: LIFETIME_MS };
}

/** Reject a copied URL without spending its grant. Claim valid requests before any async I/O. */
export function takeDownload(id: string, proof: string | undefined) {
  const entry = pending.get(id);
  if (!entry) return;
  if (Date.now() >= entry.expiresAt) {
    discard(id);
    return;
  }
  if (!secretsMatch(proof, entry.proof)) return;
  discard(id);
  return { name: entry.name, open: entry.open };
}
