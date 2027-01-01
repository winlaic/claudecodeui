import type { ReactNode } from 'react';

import { FailureNotice } from '@/shared/ui/FailureNotice';

/** Chat's existing attachment notice and operation failures share the native input-area error styling. */
export function ComposerErrorNotice({ title, children, onDismiss, dismissLabel }: {
  title: string; children?: ReactNode; onDismiss?: () => void; dismissLabel?: string;
}) {
  return <FailureNotice compact title={title} onDismiss={onDismiss} dismissLabel={dismissLabel}
    actions={<div className="w-full min-w-0 text-xs">{children}</div>} />;
}
