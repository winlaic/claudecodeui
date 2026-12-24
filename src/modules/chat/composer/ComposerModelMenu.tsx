import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronLeft, Settings2 } from 'lucide-react';
import type { MenuEntry } from 'glisse';

import { LiquidGlassMenu as Menu } from '@/shared/ui/LiquidGlass';
import type { NativeComposerControls, PermissionMode, ProviderModelOption } from '@/shared/types';
import { DEFAULT_EFFORT_VALUE } from '@/shared/constants';

type EffortOption = NonNullable<ProviderModelOption['effort']>['values'][number];

type ComposerModelMenuProps = {
  effort: string;
  effortOptions: EffortOption[];
  onSelectEffort: (effort: string) => void;
  model: string;
  modelOptions: ProviderModelOption[];
  onSelectModel: (model: string) => void;
  modelsLoading: boolean;
  onManageModels?: () => void;
  permissionMode?: PermissionMode;
  pendingPermissionMode?: PermissionMode;
  permissionModeError?: string | null;
  availablePermissionModes?: PermissionMode[];
  onSelectPermissionMode?: (mode: PermissionMode) => void;
  permissionControlsDisabled?: boolean;
  providerLabel?: string;
  nativeControls?: NativeComposerControls;
};

const NATIVE_MODES = ['default', 'plan'] as const;
const APPROVAL_POLICIES = ['on-request', 'untrusted', 'never'] as const;
const SERVICE_TIERS = [null, 'priority', 'flex'] as const;

function optionLabel(label: string, description?: string, selected = false, pending = false) {
  return <span className="composer-controls-menu-option" title={description} data-selected={selected || undefined} data-pending={pending || undefined}>
    <span className="min-w-0 flex-1 truncate">{label}</span>
  </span>;
}

/** ChatComposer exposes model, reasoning, plan mode and permissions through Glisse's input menu. */
function ComposerModelMenu({
  effort, effortOptions, onSelectEffort, model, modelOptions, onSelectModel,
  modelsLoading, onManageModels, permissionMode = 'default', pendingPermissionMode, permissionModeError,
  availablePermissionModes = [], onSelectPermissionMode = () => {}, permissionControlsDisabled = false,
  nativeControls,
}: ComposerModelMenuProps) {
  const { t } = useTranslation('chat');
  // The model list is a separate Glisse Menu page, so it does not lengthen the mode and permission list.
  const [showModelSubmenu, setShowModelSubmenu] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const reopenPage = useRef(false);
  const defaultEffortLabel = t('composer.effortDefault', { defaultValue: 'Default' });
  const effortValues = useMemo<EffortOption[]>(
    () => (effortOptions.length > 0 ? [{ value: DEFAULT_EFFORT_VALUE }, ...effortOptions] : []),
    [effortOptions],
  );
  const modelOption = modelOptions.find(option => option.value === model);
  const modelLabel = modelOption?.label || model || t('composer.model', { defaultValue: 'Model' });
  const effortLabel = effort === DEFAULT_EFFORT_VALUE ? defaultEffortLabel : effort;
  const hasModelPicker = modelOptions.length > 0 || modelsLoading || Boolean(onManageModels);
  const menuLabel = t(nativeControls ? 'composer.codexModelMenu' : 'composer.modelMenu', {
    defaultValue: 'Select model, mode and permissions',
  });

  useEffect(() => {
    if (!showModelSubmenu) return;
    const closeSubmenu = (event: Event) => {
      if (event.type === 'keydown' && (event as KeyboardEvent).key === 'Escape') setShowModelSubmenu(false);
      else if (event.type === 'pointerdown' && !root.current?.contains(event.target as Node)) setShowModelSubmenu(false);
    };
    document.addEventListener('keydown', closeSubmenu);
    document.addEventListener('pointerdown', closeSubmenu, true);
    return () => {
      document.removeEventListener('keydown', closeSubmenu);
      document.removeEventListener('pointerdown', closeSubmenu, true);
    };
  }, [showModelSubmenu]);
  useLayoutEffect(() => {
    if (!reopenPage.current) return;
    reopenPage.current = false;
    root.current?.querySelector<HTMLButtonElement>('.lg-menu > button')?.click();
  }, [showModelSubmenu]);

  const modelItems: MenuEntry[] = [{ label: optionLabel(t('composer.modelMenuBack', { defaultValue: 'Back to settings' })),
    icon: <ChevronLeft />, onSelect: () => { reopenPage.current = true; setShowModelSubmenu(false); } }];
  if (effortValues.length > 0) {
    modelItems.push('separator', { label: t('composer.reasoning', { defaultValue: 'Reasoning' }), disabled: true });
    for (const option of effortValues) modelItems.push({
      label: optionLabel(option.value === DEFAULT_EFFORT_VALUE ? defaultEffortLabel : option.value, option.description, option.value === effort),
      onSelect: () => { setShowModelSubmenu(false); onSelectEffort(option.value); },
    });
  }
  if (hasModelPicker) {
    modelItems.push('separator', { label: t('composer.model', { defaultValue: 'Model' }), disabled: true });
    if (modelsLoading && modelOptions.length === 0) modelItems.push({ label: t('composer.loadingModels', { defaultValue: 'Loading models…' }), disabled: true });
    for (const option of modelOptions) modelItems.push({
      label: optionLabel(option.label || option.value, undefined, option.value === model),
      onSelect: () => { setShowModelSubmenu(false); onSelectModel(option.value); },
    });
    if (onManageModels) modelItems.push('separator', { label: t('providerSelection.manageModels'), icon: <Settings2 />,
      onSelect: () => { setShowModelSubmenu(false); onManageModels(); } });
  }

  const items: MenuEntry[] = [];
  if (showModelSubmenu) items.push(...modelItems);
  else {
    if (hasModelPicker) items.push({ label: <span className="composer-controls-model-entry"><span>{t('composer.model', { defaultValue: 'Model' })}</span><span className="truncate">{modelLabel}</span></span>, icon: <Settings2 />,
      onSelect: () => { reopenPage.current = true; setShowModelSubmenu(true); } });
    if (nativeControls) {
      items.push('separator', { label: t('composer.conversationMode'), disabled: true });
      if (nativeControls.settingsStatus === 'error') items.push({
        label: nativeControls.settingsReadError || t('composer.conversationModeReadFailed', { defaultValue: 'Could not load mode' }), disabled: true,
      });
      for (const mode of NATIVE_MODES) items.push({
        label: optionLabel(t(`composer.conversationModes.${mode}`), t(`composer.conversationModeDescriptions.${mode}`), nativeControls.settings.mode === mode),
        disabled: nativeControls.settingsDisabled,
        onSelect: () => nativeControls.onSelectMode(mode),
      });
    }
    if (availablePermissionModes.length > 0) {
      if (items.length > 0) items.push('separator');
      if (pendingPermissionMode && pendingPermissionMode !== permissionMode) items.push({
        label: t('composer.permissionModeNextTurn'), disabled: true,
      });
      if (permissionModeError) items.push({ label: permissionModeError, disabled: true });
      items.push({ label: t('composer.permissionModeLabel', { defaultValue: 'Permission Mode' }), disabled: true });
      for (const mode of availablePermissionModes) {
        const modeLabel = t(`codex.modes.${mode}`, { defaultValue: mode });
        const pending = pendingPermissionMode !== permissionMode && mode === pendingPermissionMode;
        items.push({
          label: optionLabel(modeLabel, pending ? t('composer.permissionModePending') : t(`codex.descriptions.${mode}`, { defaultValue: '' }) || undefined,
            mode === permissionMode, pending),
          disabled: permissionControlsDisabled, onSelect: () => onSelectPermissionMode(mode),
        });
      }
    }
    if (nativeControls) {
      items.push('separator');
      if (nativeControls.activeApprovalPolicy && nativeControls.settings.approvalPolicy !== nativeControls.activeApprovalPolicy) {
        items.push({ label: t('composer.permissionModeNextTurn'), disabled: true });
      }
      items.push({ label: t('composer.approvalPolicy'), disabled: true });
      for (const policy of APPROVAL_POLICIES) {
        const pending = Boolean(nativeControls.activeApprovalPolicy && nativeControls.settings.approvalPolicy !== nativeControls.activeApprovalPolicy
          && nativeControls.settings.approvalPolicy === policy);
        items.push({ label: optionLabel(t(`composer.approvalPolicies.${policy}`), t(`composer.approvalPolicyDescriptions.${policy}`),
          (nativeControls.activeApprovalPolicy ?? nativeControls.settings.approvalPolicy) === policy, pending),
        disabled: nativeControls.settingsDisabled, onSelect: () => nativeControls.onSelectApprovalPolicy(policy) });
      }
      items.push('separator', { label: t('composer.serviceTier'), disabled: true });
      for (const tier of SERVICE_TIERS) items.push({
        label: optionLabel(t(`composer.serviceTiers.${tier ?? 'default'}`), t(`composer.serviceTierDescriptions.${tier ?? 'default'}`), nativeControls.settings.serviceTier === tier),
        disabled: nativeControls.settingsDisabled, onSelect: () => nativeControls.onSelectServiceTier(tier),
      });
    }
  }

  useLayoutEffect(() => {
    const menu = root.current;
    const layout = menu?.closest<HTMLElement>('.composer-input-layout');
    const trailing = menu?.parentElement;
    const attachment = layout?.querySelector<HTMLElement>('[data-slot="composer-attachment-trigger"]');
    if (!menu || !layout || !trailing || !attachment) return;
    const measure = () => {
      if (!layout.clientWidth) return;
      const style = getComputedStyle(layout);
      const trailingStyle = getComputedStyle(trailing);
      const controls = [...trailing.children] as HTMLElement[];
      const fixedWidth = controls.reduce((width, control) => width + (control === menu ? 0 : control.offsetWidth), 0);
      const room = layout.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)
        - attachment.offsetWidth - fixedWidth - parseFloat(style.columnGap) * 2
        - parseFloat(trailingStyle.columnGap) * (controls.length - 1);
      // Keep the hidden menu measurable so its disappearance cannot change the decision.
      const crowded = String(menu.offsetWidth >= room * 0.4);
      if (menu.dataset.crowded !== crowded) menu.dataset.crowded = crowded;
    };
    measure();
    const observer = new ResizeObserver(measure);
    for (const element of [layout, attachment, trailing, ...trailing.children]) observer.observe(element);
    return () => observer.disconnect();
  }, [modelLabel, effortLabel, items.length, showModelSubmenu]);

  if (items.length === 0) return null;
  const modelAndEffort = <span className="composer-controls-label">
    <span className="truncate">{modelLabel}</span>{effortValues.length > 0 && <span className="composer-controls-effort">{effortLabel}</span>}
  </span>;
  const menuIcon = showModelSubmenu
    ? <><ChevronLeft aria-hidden="true" /><span>{t('composer.model', { defaultValue: 'Model' })}</span></>
    : modelAndEffort;
  return <div ref={root} className="composer-controls-menu">
    <Menu key={showModelSubmenu ? 'model-submenu' : 'settings-menu'} className="composer-controls-menu-trigger" align="end"
      aria-label={menuLabel} icon={menuIcon} items={items} />
  </div>;
}

export default memo(ComposerModelMenu);
