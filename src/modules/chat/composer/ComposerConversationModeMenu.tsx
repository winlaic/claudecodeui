import { memo } from 'react';
import { useTranslation } from 'react-i18next';
import { ClipboardList, MessageSquare } from 'lucide-react';

import { LiquidGlassMenu as Menu } from '@/shared/ui/LiquidGlass';
import type { NativeComposerControls, ProviderSessionSettings } from '@/shared/types';
import { ComposerPickerOption } from '@/modules/chat/composer/ComposerMenuPrimitives';

/** ChatComposer uses Glisse's menu for the native conversation mode. */
function ComposerConversationModeMenu({ mode, status, error, onSelectMode, disabled }: {
  mode: ProviderSessionSettings['mode'];
  status?: NativeComposerControls['settingsStatus'];
  error?: string;
  onSelectMode: (mode: NonNullable<ProviderSessionSettings['mode']>) => void;
  disabled: boolean;
}) {
  const { t } = useTranslation('chat');
  const Icon = mode === 'plan' ? ClipboardList : MessageSquare;
  const label = status === 'loading' ? t('composer.conversationModeLoading', { defaultValue: 'Loading mode…' })
    : status === 'error' ? t('composer.conversationModeReadFailed', { defaultValue: 'Could not load mode' })
    : mode ? t(`composer.conversationModes.${mode}`)
    : t('composer.conversationModeUnavailable', { defaultValue: 'Unknown' });
  const heading = t('composer.conversationMode');
  return <Menu className="composer-picker" align="start" inert={disabled || undefined} aria-disabled={disabled || undefined}
    aria-label={`${heading}: ${label}`} aria-busy={status === 'loading'} title={error ?? heading}
    icon={<><Icon /><span className="composer-picker-name">{label}</span></>}
    items={(['default', 'plan'] as const).map(value => ({
      label: <ComposerPickerOption label={t(`composer.conversationModes.${value}`)}
        description={t(`composer.conversationModeDescriptions.${value}`)} selected={mode === value} />,
      disabled, onSelect: () => onSelectMode(value),
    }))} />;
}

export default memo(ComposerConversationModeMenu);
