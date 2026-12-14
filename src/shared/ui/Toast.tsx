import { createPortal } from 'react-dom';
import { AlertTriangle, Check, X } from 'lucide-react';

import type { ToastMessage } from '@/shared/types';
import { cn } from '@/shared/utils';

/** Sidebar and FileTree use the same viewport-level toast, including warning feedback for existing projects. */
export function Toast({ toast }: { toast: ToastMessage | null }) {
  if (!toast) return null;
  const Icon = toast.type === 'success' ? Check : toast.type === 'warning' ? AlertTriangle : X;
  return createPortal(
    <div role={toast.type === 'error' ? 'alert' : 'status'} className={cn(
      'fixed bottom-4 right-4 z-[9999] flex max-w-[calc(100vw-2rem)] items-center gap-2 rounded-lg px-4 py-2 shadow-lg animate-in slide-in-from-bottom-2 sm:max-w-lg',
      toast.type === 'success' ? 'bg-green-600 text-white' : toast.type === 'error' ? 'bg-red-600 text-white'
        : 'border border-amber-300/60 bg-amber-100 text-amber-950 dark:border-amber-700/60 dark:bg-amber-900 dark:text-amber-100',
    )}>
      <Icon className="h-4 w-4 shrink-0" />
      <span className="min-w-0 break-words text-sm">{toast.message}</span>
    </div>, document.body,
  );
}
