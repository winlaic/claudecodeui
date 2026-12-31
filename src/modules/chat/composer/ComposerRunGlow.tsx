import { useTranslation } from 'react-i18next';

import { useUiPreferences } from '@/shared/context/UiPreferencesContext';
import { observeAnimationVisibility } from '@/shared/utils';
import '@/modules/chat/composer/composerRunGlow.css';

type ComposerRunGlowProps = {
  active: boolean;
};

/** ChatComposer uses this decorative running state without changing the input's shape, size or pointer ownership. */
export default function ComposerRunGlow({ active }: ComposerRunGlowProps) {
  const { t } = useTranslation('chat');
  const { composerRunGlow } = useUiPreferences();
  return <>
    <span className="composer-run-glow" ref={composerRunGlow && active ? observeAnimationVisibility : undefined}
      hidden={!composerRunGlow} data-active={active} aria-hidden="true">
      {composerRunGlow && <>
        <span className="composer-run-glow__far" />
        <span className="composer-run-glow__near" />
        <span className="composer-run-glow__edge" />
      </>}
    </span>
    <span role="status" className="sr-only">{active ? t('claudeStatus.actions.working', 'Working') : ''}</span>
  </>;
}
