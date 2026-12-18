import { useCallback, useEffect, useState } from 'react';

import type { ToastMessage } from '@/shared/types';

/** FileTree, Sidebar and session-notifications share the existing three-second transient-feedback lifecycle. */
export function useToast() {
  // The latest status stays visible independently of the modal or operation that produced it.
  const [toast, setToast] = useState<ToastMessage | null>(null);
  const showToast = useCallback((message: string, type: ToastMessage['type']) => { setToast({ message, type }); }, []);
  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 3000);
    return () => window.clearTimeout(timer);
  }, [toast]);
  return { toast, showToast };
}
