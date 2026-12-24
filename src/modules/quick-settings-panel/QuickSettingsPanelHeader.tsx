import { Pin, PinOff } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { LiquidGlassButton } from '@/shared/ui/LiquidGlass';

type QuickSettingsPanelHeaderProps = {
  isPinned: boolean;
  // False on mobile, where the panel is always an overlay and the pin is hidden.
  canPin: boolean;
  onTogglePin: () => void;
};

/** QuickSettingsPanelView keeps a desktop pin beside its picker; overlays dismiss outside. */
export default function QuickSettingsPanelHeader({
  isPinned,
  canPin,
  onTogglePin,
}: QuickSettingsPanelHeaderProps) {
  const { t } = useTranslation('settings');
  const pinLabel = isPinned ? t('quickSettings.unpin') : t('quickSettings.pin');

  return canPin ? (
    <LiquidGlassButton
      size="md"
      className="shrink-0"
      style={{ borderRadius: '50%' }}
      icon={isPinned ? <PinOff /> : <Pin />}
      onClick={onTogglePin}
      aria-pressed={isPinned}
      aria-label={pinLabel}
      title={pinLabel}
    />
  ) : null;
}
