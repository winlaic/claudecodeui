import { useTranslation } from 'react-i18next';

import { useLiquidGlassPreferences } from '@/shared/hooks/useLiquidGlassPreferences';

import '@/modules/chat/composer/composerRunGlow.css';

type ComposerRunGlowProps = {
  active: boolean;
};

/** ChatComposer uses this decorative running state without changing the input's shape, size or pointer ownership. */
export default function ComposerRunGlow({ active }: ComposerRunGlowProps) {
  const { t } = useTranslation('chat');
  const { preferences } = useLiquidGlassPreferences();
  return <>
    {preferences.glow !== 0 && <span className="composer-run-glow" data-active={active} aria-hidden="true" style={{ opacity: active ? preferences.glow ?? 1 : 0 }}>
      <span className="composer-run-glow__far" />
      <span className="composer-run-glow__near" />
      <span className="composer-run-glow__edge" />
    </span>}
    <span role="status" className="sr-only">{active ? t('claudeStatus.actions.working', 'Working') : ''}</span>
  </>;
}
