import { useCallback, useEffect, useRef, useState } from 'react';

import type { ToastMessage } from '@/shared/types';

/** FileTree, Sidebar and session-notifications retain each transient notice for three seconds. */
export function useToast() {
  // Independent notices coexist; repeated feedback extends its own lifetime without duplicating it.
  const [toast, setToast] = useState<ToastMessage[]>([]);
  const timers = useRef(new Map<string, number>());
  const showToast = useCallback((message: string, type: ToastMessage['type']) => {
    const key = `${type}:${message}`;
    window.clearTimeout(timers.current.get(key));
    setToast(current => current.some(item => item.message === message && item.type === type) ? current : [...current, { message, type }]);
    timers.current.set(key, window.setTimeout(() => {
      timers.current.delete(key);
      setToast(current => current.filter(item => item.message !== message || item.type !== type));
    }, 3000));
  }, []);
  useEffect(() => {
    const pending = timers.current;
    return () => { pending.forEach(timer => window.clearTimeout(timer)); pending.clear(); };
  }, []);
  return { toast, showToast };
}
