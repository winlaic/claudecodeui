import { Folder } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import MobileMenuButton from '@/modules/project-workspace/MobileMenuButton';
import { useLiquidGlassDeviceGroup } from '@/shared/hooks/useLiquidGlassDeviceGroup';
import { FailureNotice } from '@/shared/ui/FailureNotice';

type WorkspaceStateViewProps = {
  isMobile: boolean;
  onMenuClick: () => void;
} & ({ mode: 'loading' | 'empty' } | { mode: 'failure'; error: Error; onRetry: () => void });

/** Rendered by WorkspaceMain instead of the workspace while projects load or when none is selected. */
export default function WorkspaceStateView(props: WorkspaceStateViewProps) {
  const { mode, isMobile, onMenuClick } = props;
  const { t } = useTranslation();

  const isLoading = mode === 'loading';
  const compactDevice = useLiquidGlassDeviceGroup() === 'mobile';

  return (
    <div className="flex h-full flex-col">
      <div className={compactDevice ? 'workspace-header workspace-header-mobile' : 'workspace-header pwa-header-safe flex h-14 shrink-0 items-center border-b border-border/50 px-3'}>
        {compactDevice && <div data-workspace-top-controls><MobileMenuButton onMenuClick={onMenuClick} /></div>}
        {!compactDevice && isMobile && <MobileMenuButton onMenuClick={onMenuClick} />}
      </div>

      {props.mode === 'failure' ? (
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-4">
          <div className="my-auto">
            <FailureNotice title={t('sidebar:projects.loadFailed')} details={props.error} onRetry={props.onRetry} />
          </div>
        </div>
      ) : isLoading ? (
        <div className="flex flex-1 items-center justify-center">
          <div className="text-center text-muted-foreground">
            <div className="mx-auto mb-4 h-10 w-10">
              <div
                className="h-full w-full rounded-full border-[3px] border-muted border-t-primary"
                style={{
                  animation: 'spin 1s linear infinite',
                  WebkitAnimation: 'spin 1s linear infinite',
                  MozAnimation: 'spin 1s linear infinite',
                }}
              />
            </div>
            <h2 className="mb-1 text-lg font-semibold text-foreground">{t('mainContent.loading')}</h2>
            <p className="text-sm">{t('mainContent.settingUpWorkspace')}</p>
          </div>
        </div>
      ) : (
        <div className="flex flex-1 items-center justify-center">
          <div className="mx-auto max-w-md px-6 text-center">
            <div className="mx-auto mb-5 flex h-14 w-14 items-center justify-center rounded-2xl bg-muted/50">
              <Folder className="h-7 w-7 text-muted-foreground" />
            </div>
            <h2 className="mb-2 text-xl font-semibold text-foreground">{t('mainContent.chooseProject')}</h2>
            <p className="mb-5 text-sm leading-relaxed text-muted-foreground">{t('mainContent.selectProjectDescription')}</p>
            <div className="rounded-xl border border-primary/10 bg-primary/5 p-3.5">
              <p className="text-sm text-primary">
                <strong>{t('mainContent.tip')}:</strong> {isMobile ? t('mainContent.createProjectMobile') : t('mainContent.createProjectDesktop')}
              </p>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
