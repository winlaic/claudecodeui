import { useContext, useEffect, useRef } from 'react';
import { Archive, Check, Download, Edit2, GitBranch, Trash2, X } from 'lucide-react';
import type { TFunction } from 'i18next';
import { Spinner } from 'glisse';
import type { MenuEntry } from 'glisse';

import { LiquidGlassMenu } from '@/shared/ui/LiquidGlass';
import { cn } from '@/shared/utils';
import type { LLMProvider } from '@/shared/types';
import { useSessionForkingProviders } from '@/shared/hooks/useProviderCapabilities';
import { useProviderSessionIdCopy } from '@/modules/sidebar/hooks/useProviderSessionIdCopy';
import { PROVIDER_LABELS } from '@/modules/sidebar/utils/sidebarProjectFormatting';
import { SessionExportContext } from '@/modules/sidebar/context/SessionExportContext';
import SessionPinButton from '@/modules/sidebar/SessionPinButton';

type SessionOptionsProps = {
  sessionId: string;
  sessionName: string;
  provider: LLMProvider;
  /**
   * The project that owns the session. Null where the row does not know it, in
   * which case rename is withheld rather than guessed — it is keyed by project.
   */
  projectId: string | null;
  /** A running session cannot be archived, deleted or forked, matching the Projects row. */
  isProcessing: boolean;
  isEditing: boolean;
  renameDraft: string;
  onRenameDraftChange: (draft: string) => void;
  onStartEditingSession: (projectId: string, sessionId: string, initialName: string) => void;
  onCancelEditingSession: () => void;
  onSaveEditingSession: (projectId: string, sessionId: string, summary: string, provider: LLMProvider) => void;
  onArchiveSession: (sessionId: string) => void;
  onDeleteSession: (sessionId: string, sessionTitle: string) => void;
  /** Bound by the caller, which owns the session object the fork needs. */
  onFork?: () => void;
  /** Withheld where the row has nowhere to send an archive or delete. */
  canDelete?: boolean;
  className?: string;
  t: TFunction;
};

/**
 * A session row's controls: the options menu, and the inline rename that
 * replaces it while a rename is open.
 *
 * Shared by the Projects list and the Conversations list so the two rows cannot
 * drift — the first cut of the Conversations row copied this markup, which is
 * how two rows end up diverging one fix at a time. Callers keep only what is
 * genuinely theirs: where the controls sit, and whether archiving and deleting
 * are offered.
 */
export default function SessionOptions({
  sessionId,
  sessionName,
  provider,
  projectId,
  isProcessing,
  isEditing,
  renameDraft,
  onRenameDraftChange,
  onStartEditingSession,
  onCancelEditingSession,
  onSaveEditingSession,
  onArchiveSession,
  onDeleteSession,
  onFork,
  canDelete = true,
  className,
  t,
}: SessionOptionsProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const openExport = useContext(SessionExportContext);
  const showRename = isEditing;
  const providerLabel = PROVIDER_LABELS[provider];
  const { copyState, copyLabel, setOptionsOpen, handleCopyAction, isCopyPending, CopyStateIcon } =
    useProviderSessionIdCopy(sessionId, providerLabel, t);

  // Read from the backend capability matrix rather than branching on the
  // provider id here; the request is cached module-side, so every row shares one.
  const forkableProviders = useSessionForkingProviders();
  const canFork = Boolean(onFork) && forkableProviders.has(provider) && !isProcessing;

  // While editing, dismiss only when the click lands outside the rename panel,
  // matching Escape and the cancel button.
  useEffect(() => {
    if (!showRename) {
      return;
    }

    const handlePointerDown = (event: MouseEvent) => {
      // Reading or dismissing the failure details must not discard a rename.
      if (event.target instanceof Element && event.target.closest('[data-sidebar-operation]')) return;
      const container = containerRef.current;
      if (container && !container.contains(event.target as Node)) {
        onCancelEditingSession();
      }
    };

    document.addEventListener('mousedown', handlePointerDown);
    return () => document.removeEventListener('mousedown', handlePointerDown);
  }, [showRename, onCancelEditingSession]);

  const saveRename = () => {
    if (projectId === null) {
      onCancelEditingSession();
      return;
    }
    onSaveEditingSession(projectId, sessionId, renameDraft, provider);
  };
  const items: MenuEntry[] = [];
  if (projectId !== null) items.push({ label: t('sessions.renameSession'), icon: <Edit2 />,
    onSelect: () => onStartEditingSession(projectId, sessionId, sessionName) });
  items.push({ label: <span title={copyState === 'error' ? t('sessions.retryCopy') : undefined}>{copyLabel}</span>,
    icon: isCopyPending ? <Spinner size="sm" /> : <CopyStateIcon />, disabled: isCopyPending, onSelect: handleCopyAction });
  if (canFork && onFork) items.push({ label: <span title={t('sessions.forkHint')}>{t('sessions.forkSession')}</span>,
    icon: <GitBranch />, onSelect: onFork });
  if (openExport) items.push({ label: t('chat:export.trigger'), icon: <Download />,
    onSelect: () => openExport({ sessionId, sessionName, provider, projectId }) });
  if (canDelete && !isProcessing) items.push('separator',
    { label: t('sessions.archiveSession'), icon: <Archive />, onSelect: () => onArchiveSession(sessionId) },
    { label: t('sessions.deleteSession'), icon: <Trash2 />, destructive: true, onSelect: () => onDeleteSession(sessionId, sessionName) });

  return (
    <div ref={containerRef} className={cn('flex items-center gap-1', className)}>
      {showRename ? (
        <>
          <input
            type="text"
            value={renameDraft}
            onChange={(event) => onRenameDraftChange(event.target.value)}
            onKeyDown={(event) => {
              event.stopPropagation();
              if (event.key === 'Enter') {
                saveRename();
              } else if (event.key === 'Escape') {
                onCancelEditingSession();
              }
            }}
            onClick={(event) => event.stopPropagation()}
            className="w-32 rounded border border-border bg-background px-2 py-1 text-xs focus:outline-none focus:ring-1 focus:ring-primary"
            autoFocus
          />
          <button
            className="flex h-6 w-6 items-center justify-center rounded bg-green-50 hover:bg-green-100 dark:bg-green-900/20 dark:hover:bg-green-900/40"
            onClick={(event) => {
              event.stopPropagation();
              saveRename();
            }}
            title={t('tooltips.save')}
          >
            <Check className="h-3 w-3 text-green-600 dark:text-green-400" />
          </button>
          <button
            className="flex h-6 w-6 items-center justify-center rounded bg-gray-50 hover:bg-gray-100 dark:bg-gray-900/20 dark:hover:bg-gray-900/40"
            onClick={(event) => {
              event.stopPropagation();
              onCancelEditingSession();
            }}
            title={t('tooltips.cancel')}
          >
            <X className="h-3 w-3 text-gray-600 dark:text-gray-400" />
          </button>
        </>
      ) : (
        <>
        <SessionPinButton sessionId={sessionId} sessionName={sessionName} t={t} />
        <LiquidGlassMenu
          aria-label={t('sessions.options', { session: sessionName })}
          className="sidebar-action-menu"
          onOpenChange={setOptionsOpen}
          items={items}
        />
        {canDelete && !isProcessing && (
          <button type="button" className="sidebar-swipe-delete"
            aria-label={`${t('sessions.deleteSession', 'Delete session')}: ${sessionName}`}
            onClick={event => {
              event.stopPropagation();
              onDeleteSession(sessionId, sessionName);
            }}>
            <Trash2 size={18} aria-hidden />
          </button>
        )}
        </>
      )}
    </div>
  );
}
