import { useCallback, useRef, useState } from 'react';

import type { PendingChatInput } from '@/shared/types';

const STORAGE_KEY = 'cloudcli:pending-inputs';
const LEGACY_STORAGE_KEY = 'cloudcli:pending-steers';
function readPending(): PendingChatInput[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? localStorage.getItem(LEGACY_STORAGE_KEY) ?? '[]');
    if (!Array.isArray(saved)) return [];
    return saved.filter((item) => typeof item?.messageId === 'string' && typeof item?.sessionKey === 'string' && typeof item?.content === 'string')
      .map((item) => ({ ...item, delivery: item.delivery === 'send' || item.delivery === 'queue' ? item.delivery : 'steer', attachments: [],
        uploadedAttachments: Array.isArray(item.uploadedAttachments) ? item.uploadedAttachments : [],
        status: item.status === 'blocked' ? 'failed' : ['queued', 'failed', 'accepted'].includes(item.status) ? item.status : ['restoring', 'discarding'].includes(item.status) ? 'failed' : 'unknown' }));
  } catch { return []; }
}

/** Composer retains submitted text and uploaded descriptors across refresh while acceptance or delivery is unresolved. */
export function usePendingInputs() {
  // Unresolved submissions must outlive page reloads and session switches.
  const [pendingInputs, setPendingInputs] = useState<PendingChatInput[]>(readPending);
  // Realtime acknowledgements can arrive between renders, so updates use the
  // same synchronous snapshot that is persisted before notifying React.
  const pendingInputsRef = useRef(pendingInputs);
  const updatePendingInputs = useCallback((update: (current: PendingChatInput[]) => PendingChatInput[]) => {
    const next = update(pendingInputsRef.current);
    pendingInputsRef.current = next;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next.map(({ attachments: _attachments, ...item }) => item)));
      // Migrate legacy steers once; older clients must not interpret ordinary pending sends as steers.
      localStorage.removeItem(LEGACY_STORAGE_KEY);
    } catch { /* The live form retains browser files and text even if storage is full. */ }
    setPendingInputs(next);
  }, []);
  return { pendingInputs, pendingInputsRef, updatePendingInputs };
}
