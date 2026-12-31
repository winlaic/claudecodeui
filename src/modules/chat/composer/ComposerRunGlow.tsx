import { useTranslation } from 'react-i18next';

import { observeAnimationVisibility } from '@/shared/utils';
import '@/modules/chat/composer/composerRunGlow.css';

type ComposerRunGlowProps = {
  active: boolean;
  enabled: boolean;
};

/** ChatComposer uses this decorative running state without changing the input's shape, size or pointer ownership. */
export default function ComposerRunGlow({ active, enabled }: ComposerRunGlowProps) {
  const { t } = useTranslation('chat');
  return <>
    <span className="composer-run-glow" ref={enabled && active ? observeAnimationVisibility : undefined}
      hidden={!enabled} data-active={active} aria-hidden="true">
      {enabled && <>
        <span className="composer-run-glow__far" />
        <span className="composer-run-glow__near" />
        <span className="composer-run-glow__edge" />
      </>}
    </span>
    <span role="status" className="sr-only">{active ? t('claudeStatus.actions.working', 'Working') : ''}</span>
  </>;
}
