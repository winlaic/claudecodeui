import { useCallback, useState } from 'react';
import { FolderPlus, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import ErrorBanner from '@/modules/project-creation-wizard/ErrorBanner';
import ProjectConfiguration from '@/modules/project-creation-wizard/ProjectConfiguration';
import ProjectCreationActions from '@/modules/project-creation-wizard/ProjectCreationActions';
import { useGithubTokens } from '@/modules/project-creation-wizard/hooks/useGithubTokens';
import { cloneWorkspaceWithProgress, registerWorkspaceProject } from '@/modules/project-creation-wizard/utils/workspaceApi';
import { isCloneWorkflow, shouldShowGithubAuthentication } from '@/modules/project-creation-wizard/utils/pathUtils';
import type { Project, ProjectRegistrationOutcome, TokenMode } from '@/shared/types';
import '@/modules/project-creation-wizard/projectCreation.css';

type ProjectCreationWizardProps = {
  onClose: () => void;
  onProjectCreated?: (project: Project, outcome: ProjectRegistrationOutcome) => void;
};

type ProjectCreationForm = {
  workspacePath: string;
  githubUrl: string;
  tokenMode: TokenMode;
  selectedGithubToken: string;
  newGithubToken: string;
};

const initialFormState: ProjectCreationForm = {
  workspacePath: '', githubUrl: '', tokenMode: 'stored', selectedGithubToken: '', newGithubToken: '',
};

/** Sidebar's modal layer renders this single configuration form to create or clone a workspace. */
export default function ProjectCreationWizard({ onClose, onProjectCreated }: ProjectCreationWizardProps) {
  const { t } = useTranslation();
  // Keep all creation choices together so both empty and cloned workspaces use the same submit path.
  const [formState, setFormState] = useState<ProjectCreationForm>(initialFormState);
  // A pending request disables the form and cancellation until its result is known.
  const [isCreating, setIsCreating] = useState(false);
  // Creation errors stay next to the configuration so the user can correct and retry it.
  const [error, setError] = useState<string | null>(null);
  // Clone output is displayed inline rather than moving the form to a confirmation stage.
  const [cloneProgress, setCloneProgress] = useState('');
  const autoSelectToken = useCallback((tokenId: string) => {
    setFormState(previous => ({ ...previous, selectedGithubToken: tokenId }));
  }, []);
  const { tokens: availableTokens, loading: loadingTokens, loadError: tokenLoadError } = useGithubTokens({
    shouldLoad: shouldShowGithubAuthentication(formState.githubUrl),
    selectedTokenId: formState.selectedGithubToken,
    onAutoSelectToken: autoSelectToken,
  });
  const updateField = useCallback(<K extends keyof ProjectCreationForm>(key: K, value: ProjectCreationForm[K]) => {
    setFormState(previous => ({ ...previous, [key]: value }));
  }, []);
  const shouldCloneRepository = isCloneWorkflow(formState.githubUrl);
  const handleCreate = useCallback(async () => {
    if (isCreating) return;
    if (!formState.workspacePath.trim()) {
      setError(t('projectWizard.errors.providePath'));
      return;
    }
    setIsCreating(true);
    setError(null);
    setCloneProgress('');
    try {
      const result = isCloneWorkflow(formState.githubUrl)
        ? { project: await cloneWorkspaceWithProgress(formState, { onProgress: setCloneProgress }), outcome: 'created' as const }
        : await registerWorkspaceProject({ path: formState.workspacePath.trim() });
      if (!result.project) throw new Error(t('projectWizard.errors.failedToCreate'));
      onProjectCreated?.(result.project, result.outcome);
      onClose();
    } catch (createError) {
      setError(createError instanceof Error ? createError.message : t('projectWizard.errors.failedToCreate'));
    } finally {
      setIsCreating(false);
    }
  }, [formState, isCreating, onClose, onProjectCreated, t]);

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/30 p-3 backdrop-blur-sm sm:p-5">
      <form
        role="dialog"
        aria-modal="true"
        aria-labelledby="project-creation-title"
        aria-busy={isCreating}
        className="project-creation-dialog liquid-dialog flex max-h-[calc(100dvh-1.5rem)] w-full max-w-2xl flex-col overflow-hidden rounded-3xl border text-foreground"
        onSubmit={event => { event.preventDefault(); void handleCreate(); }}
      >
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-border/40 px-5 py-4 sm:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-primary/10 text-primary">
              <FolderPlus className="h-5 w-5" />
            </div>
            <h3 id="project-creation-title" className="text-lg font-semibold">{t('projectWizard.title')}</h3>
          </div>
          <button type="button" onClick={onClose} disabled={isCreating} aria-label={t('common:misc.close')}
            className="rounded-xl p-2 text-muted-foreground transition-colors hover:bg-muted/40 hover:text-foreground disabled:opacity-50">
            <X className="h-5 w-5" />
          </button>
        </div>
        <div className="min-h-0 space-y-5 overflow-y-auto px-5 py-5 sm:px-6">
          {error && <ErrorBanner message={error} />}
          <ProjectConfiguration
            {...formState}
            availableTokens={availableTokens} loadingTokens={loadingTokens} tokenLoadError={tokenLoadError} isCreating={isCreating}
            onWorkspacePathChange={value => updateField('workspacePath', value)}
            onGithubUrlChange={value => updateField('githubUrl', value)}
            onTokenModeChange={value => updateField('tokenMode', value)}
            onSelectedGithubTokenChange={value => updateField('selectedGithubToken', value)}
            onNewGithubTokenChange={value => updateField('newGithubToken', value)}
          />
          {isCreating && cloneProgress && <div role="status" className="rounded-2xl border border-primary/20 bg-primary/5 p-4">
            <p className="mb-2 text-sm font-medium text-primary">{t('projectWizard.buttons.cloning')}</p>
            <pre className="max-h-32 overflow-auto whitespace-pre-wrap break-all text-xs text-muted-foreground">{cloneProgress}</pre>
          </div>}
        </div>
        <ProjectCreationActions isCreating={isCreating} isCloneWorkflow={shouldCloneRepository} onClose={onClose} />
      </form>
    </div>
  );
}
