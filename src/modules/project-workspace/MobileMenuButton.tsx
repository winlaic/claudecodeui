import { Menu } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { useMobileMenuHandlers } from '@/modules/project-workspace/hooks/useMobileMenuHandlers';
import { LiquidGlassButton } from '@/shared/ui/LiquidGlass';

type MobileMenuButtonProps = {
  onMenuClick: () => void;
};

/** Rendered by WorkspaceHeader and WorkspaceStateView to open the sidebar drawer on mobile. */
export default function MobileMenuButton({ onMenuClick }: MobileMenuButtonProps) {
  const { t } = useTranslation();
  const { handleMobileMenuClick, handleMobileMenuTouchEnd } = useMobileMenuHandlers(onMenuClick);

  return (
    <LiquidGlassButton
      type="button"
      size="lg"
      icon={<Menu />}
      style={{ borderRadius: '50%' }}
      onClick={handleMobileMenuClick}
      onTouchEnd={handleMobileMenuTouchEnd}
      className="shrink-0"
      aria-label={t('misc.openMenu')}
    />
  );
}
