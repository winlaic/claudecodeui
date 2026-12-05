import { useCallback, useRef, useState } from 'react';

import type { PendingSteer } from '@/shared/types';

const STORAGE_KEY = 'cloudcli:pending-steers';
function readPending(): PendingSteer[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '[]');
    if (!Array.isArray(saved)) return [];
    return saved.filter((item) => typeof item?.messageId === 'string' && typeof item?.sessionKey === 'string' && typeof item?.content === 'string')
      .map((item) => ({ ...item, attachments: [], uploadedAttachments: Array.isArray(item.uploadedAttachments) ? item.uploadedAttachments : [], status: item.status === 'accepted' ? 'accepted' : 'unknown' }));
  } catch { return []; }
}

/** Composer retains submitted text and uploaded descriptors across refresh while acceptance or delivery is unresolved. */
export function usePendingSteers() {
  // Unresolved submissions must outlive page reloads and session switches.
  const [pendingSteers, setPendingSteers] = useState<PendingSteer[]>(readPending);
  // Realtime acknowledgements can arrive between renders, so updates use the
  // same synchronous snapshot that is persisted before notifying React.
  const pendingSteersRef = useRef(pendingSteers);
  const updatePendingSteers = useCallback((update: (current: PendingSteer[]) => PendingSteer[]) => {
    const next = update(pendingSteersRef.current);
    pendingSteersRef.current = next;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next.map(({ attachments: _attachments, ...item }) => item)));
    } catch { /* The live form retains browser files and text even if storage is full. */ }
    setPendingSteers(next);
  }, []);
  return { pendingSteers, pendingSteersRef, updatePendingSteers };
}
