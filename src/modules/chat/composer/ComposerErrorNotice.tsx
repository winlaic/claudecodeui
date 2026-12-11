import { AlertCircle, XIcon } from 'lucide-react';
import type { ReactNode } from 'react';

/** Chat's existing attachment notice and operation failures share the native input-area error styling. */
export function ComposerErrorNotice({ title, children, onDismiss, dismissLabel }: {
  title: string; children?: ReactNode; onDismiss?: () => void; dismissLabel?: string;
}) {
  return <div role="alert" className="flex items-start gap-2 rounded-xl border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
    <div className="min-w-0 flex-1"><p className="font-medium">{title}</p>{children}</div>
    {onDismiss && <button type="button" onClick={onDismiss} aria-label={dismissLabel}
      className="shrink-0 rounded-md p-0.5 hover:bg-destructive/15 focus:outline-none focus:ring-2 focus:ring-destructive/40">
      <XIcon className="h-3.5 w-3.5" aria-hidden />
    </button>}
  </div>;
}
