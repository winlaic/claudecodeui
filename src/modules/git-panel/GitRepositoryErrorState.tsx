import { Button } from 'glisse';
import { GitBranch } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { FailureNotice } from '@/shared/ui/FailureNotice';

type GitRepositoryErrorStateProps = {
  error: string;
  onRetry?: () => void;
  details?: string;
  /** When true, the project directory has no repository and `git init` can fix it. */
  canInitRepository?: boolean;
  isInitializingRepository?: boolean;
  /** Failure from the last `git init` attempt, shown below the action. */
  initError?: string | null;
  onInitRepository?: () => void;
};

/** Rendered by GitPanel when the git status request fails, including the missing-repository case that offers `git init`. */
export default function GitRepositoryErrorState({
  error,
  onRetry,
  details,
  canInitRepository = false,
  isInitializingRepository = false,
  initError,
  onInitRepository,
}: GitRepositoryErrorStateProps) {
  const { t } = useTranslation();
  if (!canInitRepository || !onInitRepository) {
    return (
      <div className="flex min-h-0 flex-1 flex-col overflow-auto">
        <div className="my-auto">
          <FailureNotice title={t('git:errorState.statusFailed')} details={[error, details].filter(Boolean).join('\n')}
            onRetry={onRetry} retryLabel={t('git:errorState.retry')} />
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-auto px-6 py-8">
      <div className="my-auto flex flex-col items-center gap-3 text-center text-muted-foreground">
        <GitBranch aria-hidden className="h-8 w-8" strokeWidth={1.5} />
        <h3 className="text-base font-semibold text-foreground">{t('git:errorState.noRepoTitle')}</h3>
        <p className="max-w-md text-sm leading-relaxed">{t('git:errorState.noRepoDescription')}</p>
        <Button variant="filled" icon={<GitBranch />} onClick={onInitRepository} loading={isInitializingRepository}>
          {t(isInitializingRepository ? 'git:errorState.initializing' : 'git:errorState.runGitInit')}
        </Button>
        {initError && <FailureNotice compact title={t('git:errorState.initFailed')} details={initError} />}
      </div>
    </div>
  );
}
