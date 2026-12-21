import { Suspense } from 'react';
import type { ReactNode } from 'react';
import { ErrorBoundary } from 'react-error-boundary';
import { useTranslation } from 'react-i18next';

import '@/shared/ui/moduleLoading.css';

/** Code Editor, PRD Editor and Shell display progress while their optional code downloads. */
export function ModuleLoadingBoundary({ children }: { children: ReactNode }) {
  const { t } = useTranslation('common');
  return <ErrorBoundary fallbackRender={() => <div role="alert" className="flex h-full min-h-32 flex-col items-center justify-center gap-3 p-6 text-sm text-muted-foreground">
    <span>{t('status.failed')}</span>
    <button type="button" className="rounded-lg bg-muted px-3 py-1.5 text-foreground hover:bg-accent" onClick={() => window.location.reload()}>{t('buttons.refresh')}</button>
  </div>}>
    <Suspense fallback={<div role="status" className="flex h-full min-h-32 flex-col items-center justify-center gap-3 p-6 text-xs text-muted-foreground">
      <span>{t('status.loading')}</span>
      <div role="progressbar" aria-label={t('status.loading')} className="module-loading-track h-0.5 w-32 overflow-hidden rounded-full bg-primary/10"><span className="block h-full w-1/3 rounded-full bg-primary/65" /></div>
    </div>}>{children}</Suspense>
  </ErrorBoundary>;
}
