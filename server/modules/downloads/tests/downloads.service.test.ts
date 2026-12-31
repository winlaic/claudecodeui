import assert from 'node:assert/strict';
import test from 'node:test';

import { createDownloadGrant, takeDownload } from '@/modules/downloads/downloads.service.js';

const open = async (): Promise<never> => { throw new Error('Issuing a grant must not read file contents'); };

test('repeat clicks have independent proofs and can start in either order', () => {
  const first = createDownloadGrant('release.apk', open);
  const second = createDownloadGrant('release.apk', open);
  assert.notEqual(first.id, second.id);
  assert.notEqual(first.proof, second.proof);
  assert.equal(takeDownload(first.id, undefined), undefined);
  assert.equal(takeDownload(first.id, second.proof), undefined);
  assert.equal(takeDownload(second.id, second.proof)?.open, open);
  assert.equal(takeDownload(first.id, first.proof)?.open, open);
  assert.equal(takeDownload(first.id, first.proof), undefined);
});

test('the server rejects expired proofs even if the cleanup timer is delayed', context => {
  const now = Date.now();
  context.mock.method(Date, 'now', () => now);
  const grant = createDownloadGrant('release.apk', open);
  context.mock.method(Date, 'now', () => now + grant.maxAge);
  assert.equal(takeDownload(grant.id, grant.proof), undefined);
});
