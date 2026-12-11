import { useCallback, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import { ComposerErrorContext } from '@/modules/chat/context/ComposerErrorContext';
import { ComposerErrorNotice } from '@/modules/chat/composer/ComposerErrorNotice';
import type { ComposerErrorReporter, ComposerOperationError } from '@/shared/types';

/** ChatComposer hosts headless receipt observers and displays their failures in one native error notice. */
export function ComposerOperationErrors({ children, error, actionError, onDismissError, onDismissActionError }: {
  children?: ReactNode; error?: string; actionError?: ComposerOperationError; onDismissError?: () => void; onDismissActionError?: () => void;
}) {
  const { t } = useTranslation('chat');
  // Keep errors and their dismissal per source; completed operations remove themselves rather than becoming history cards.
  const [sources, setSources] = useState<Record<string, { issue: ComposerOperationError; dismissed: boolean }>>({});
  const report = useCallback<ComposerErrorReporter>((source, issue) => {
    setSources((previous) => {
      if (!issue) {
        if (!previous[source]) return previous;
        const next = { ...previous }; delete next[source]; return next;
      }
      if (previous[source]?.issue === issue) return previous;
      return { ...previous, [source]: { issue, dismissed: previous[source]?.issue.id === issue.id && previous[source].dismissed } };
    });
  }, []);
  const nativeError = useMemo<ComposerOperationError | null>(() => error ? { id: error, title: t('operationError.title'), message: error } : null, [error, t]);
  const distinct = new Map<string, ComposerOperationError>();
  for (const source of Object.values(sources)) if (!source.dismissed) {
    const existing = distinct.get(source.issue.message);
    // HTTP failures and their durable receipts can describe the same error; retain the receipt's recovery actions.
    if (!existing || (!existing.actions && source.issue.actions)) distinct.set(source.issue.message, source.issue);
  }
  for (const issue of [nativeError, actionError]) if (issue && !distinct.has(issue.message)) distinct.set(issue.message, issue);
  const visible = [...distinct.values()];
  const dismissible = visible.every((issue) => issue.dismissible !== false) && (!error || Boolean(onDismissError)) && (!actionError || Boolean(onDismissActionError));
  return <ComposerErrorContext.Provider value={report}>
    {children}
    {visible.length > 0 && <div className="chat-content-width mx-auto mb-2">
      <ComposerErrorNotice title={visible.length === 1 ? visible[0].title : t('operationError.title')}
        dismissLabel={t('operationError.dismiss')} onDismiss={dismissible ? () => { setSources((previous) => Object.fromEntries(
          Object.entries(previous).map(([source, record]) => [source, { ...record, dismissed: true }]),
        )); onDismissError?.(); onDismissActionError?.(); } : undefined}>
        {visible.map((issue) => <div key={issue.id} className="mt-1 space-y-1">
          {visible.length > 1 && <p className="font-medium">{issue.title}</p>}
          <p className="break-words">{issue.message}</p>
          {issue.actions && <div className="flex flex-wrap items-center gap-2 pt-1">{issue.actions}</div>}
        </div>)}
      </ComposerErrorNotice>
    </div>}
  </ComposerErrorContext.Provider>;
}
