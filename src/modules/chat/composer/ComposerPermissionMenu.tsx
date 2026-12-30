import { memo } from 'react';
import { useTranslation } from 'react-i18next';
import {
  AlertTriangle,
  Bot,
  ClipboardList,
  Hand,
  ShieldQuestion,
  Smile,
  type LucideIcon,
} from 'lucide-react';

import { LiquidGlassMenu as Menu } from '@/shared/ui/LiquidGlass';
import type { PermissionMode } from '@/shared/types';
import { ComposerPickerOption } from '@/modules/chat/composer/ComposerMenuPrimitives';

type ModeAppearance = {
  icon: LucideIcon;
  /** English name, the fallback for the `codex.modes.<mode>` translation. */
  label: string;
  item: string;
};

/**
 * Presentation only. Which modes exist for a provider comes from the backend
 * capability matrix, so an unknown mode still renders through UNKNOWN_MODE.
 */
const MODE_APPEARANCE: Record<PermissionMode, ModeAppearance> = {
  default: {
    icon: Hand,
    label: 'Default Mode',
    item: 'text-foreground',
  },
  auto: {
    icon: Bot,
    label: 'Auto Mode',
    item: 'text-blue-700 dark:text-blue-300',
  },
  acceptEdits: {
    icon: Smile,
    label: 'Accept Edits',
    item: 'text-green-700 dark:text-green-300',
  },
  bypassPermissions: {
    icon: AlertTriangle,
    label: 'Bypass Permissions',
    item: 'text-orange-600 dark:text-orange-400',
  },
  plan: {
    icon: ClipboardList,
    label: 'Plan Mode',
    item: 'text-primary',
  },
};

const UNKNOWN_MODE: ModeAppearance = {
  icon: ShieldQuestion,
  label: '',
  item: 'text-foreground',
};

const getAppearance = (mode: PermissionMode | string): ModeAppearance =>
  MODE_APPEARANCE[mode as PermissionMode] ?? UNKNOWN_MODE;

type ComposerPermissionMenuProps = {
  permissionMode: PermissionMode;
  pendingPermissionMode?: PermissionMode;
  error?: string | null;
  /** Modes the active provider supports, in the order the backend reports them. */
  permissionModes: PermissionMode[];
  onSelectPermissionMode: (mode: PermissionMode) => void;
  providerLabel: string;
  disabled?: boolean;
};

/**
 * Rendered by chat's ChatComposer as the popover for choosing the permission
 * mode the active provider runs the next turn under.
 */
function ComposerPermissionMenu({
  permissionMode,
  pendingPermissionMode,
  error,
  permissionModes,
  onSelectPermissionMode,
  providerLabel,
  disabled = false,
}: ComposerPermissionMenuProps) {
  const { t } = useTranslation('chat');
  const modeLabel = (mode: PermissionMode) =>
    t(`codex.modes.${mode}`, { defaultValue: getAppearance(mode).label || mode });
  const activeModeLabel = modeLabel(permissionMode);
  if (permissionModes.length === 0) {
    return null;
  }

  const activeAppearance = getAppearance(permissionMode);
  const ActiveIcon = activeAppearance.icon;
  const heading = t('composer.permissionHeading', {
    provider: providerLabel,
    defaultValue: 'How should {{provider}} actions be approved?',
  });

  const hasPending = Boolean(pendingPermissionMode && pendingPermissionMode !== permissionMode);
  return <Menu className="composer-picker" align="start" inert={disabled || undefined}
    aria-disabled={disabled || undefined}
    aria-label={t('composer.permissionTriggerLabel', {
      mode: activeModeLabel, heading, defaultValue: '{{mode}}: {{heading}}',
    })} title={t('input.clickToChangeMode')}
    icon={<><ActiveIcon /><span data-slot="permission-mode-label" className="composer-picker-name composer-picker-name--permission">{activeModeLabel}</span></>}
    items={[
      ...(error ? [{ label: <span role="alert">{error}</span>, disabled: true }] : []),
      ...permissionModes.map(mode => {
        const ModeIcon = getAppearance(mode).icon;
        return {
          icon: <ModeIcon />,
          label: <ComposerPickerOption label={modeLabel(mode)} selected={mode === permissionMode}
            current={hasPending && mode === permissionMode}
            pending={hasPending && mode === pendingPermissionMode}
            description={hasPending && mode === pendingPermissionMode ? t('composer.permissionModePending')
              : t(`codex.descriptions.${mode}`, { defaultValue: '' }) || undefined} />,
          disabled, onSelect: () => onSelectPermissionMode(mode),
        };
      }),
      'separator',
      { label: t('composer.permissionCycleHint', { defaultValue: 'Press Tab in the message box to switch modes' }), disabled: true },
      ...(hasPending ? [{ label: <small role="status" className="composer-menu-footnote">{t('composer.permissionModeNextTurn')}</small>, disabled: true }] : []),
    ]} />;
}

/** Memoized: the composer re-renders on every keystroke. */
export default memo(ComposerPermissionMenu);
