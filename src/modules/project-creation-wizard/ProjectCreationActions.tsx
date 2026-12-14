import { Check, Loader2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { Button } from '@/shared/ui';

type ProjectCreationActionsProps = {
  isCreating: boolean;
  isCloneWorkflow: boolean;
  onClose: () => void;
};

/** ProjectCreationWizard uses this footer to cancel or submit its single configuration form. */
export default function ProjectCreationActions({ isCreating, isCloneWorkflow, onClose }: ProjectCreationActionsProps) {
  const { t } = useTranslation();
  return (
    <div className="flex shrink-0 items-center justify-between gap-3 border-t border-border/40 px-5 py-4 sm:px-6">
      <Button type="button" variant="outline" onClick={onClose} disabled={isCreating}>
        {t('projectWizard.buttons.cancel')}
      </Button>
      <Button type="submit" disabled={isCreating}>
        {isCreating ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Check className="mr-2 h-4 w-4" />}
        {isCreating
          ? t(isCloneWorkflow ? 'projectWizard.buttons.cloning' : 'projectWizard.buttons.creating')
          : t('projectWizard.buttons.createProject')}
      </Button>
    </div>
  );
}
