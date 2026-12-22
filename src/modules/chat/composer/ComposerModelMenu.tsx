import { memo, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import type { MenuEntry } from 'glisse';
import { BrainCircuit, Settings2 } from 'lucide-react';

import { LiquidGlassMenu as Menu } from '@/shared/ui/LiquidGlass';
import type { NativeComposerControls, ProviderModelOption } from '@/shared/types';
import { DEFAULT_EFFORT_VALUE } from '@/shared/constants';
import { ComposerPickerOption } from '@/modules/chat/composer/ComposerMenuPrimitives';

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
  nativeControls?: NativeComposerControls;
};

/** ChatComposer exposes model, effort and native session settings through one Glisse menu. */
function ComposerModelMenu({
  effort, effortOptions, onSelectEffort, model, modelOptions, onSelectModel,
  modelsLoading, onManageModels, nativeControls,
}: ComposerModelMenuProps) {
  const { t } = useTranslation('chat');
  const defaultEffortLabel = t('composer.effortDefault', { defaultValue: 'Default' });
  const resolvedEffortOptions = useMemo<EffortOption[]>(
    () => (effortOptions.length > 0 ? [{ value: DEFAULT_EFFORT_VALUE }, ...effortOptions] : []),
    [effortOptions],
  );
  const selectedModelOption = modelOptions.find(option => option.value === model);
  const modelLabel = selectedModelOption?.label || model;
  const effortLabel = effort === DEFAULT_EFFORT_VALUE ? defaultEffortLabel : effort;
  const hasEffortSection = resolvedEffortOptions.length > 0;
  const hasModelSection = modelOptions.length > 0 || modelsLoading;
  const triggerLabel = hasModelSection ? modelLabel : hasEffortSection ? effortLabel : t('composer.model');
  const ariaLabel = t(nativeControls ? 'composer.codexModelMenu' : 'composer.modelMenu', {
    defaultValue: 'Select model and reasoning effort',
  });

  if (!hasEffortSection && !hasModelSection && !nativeControls && !onManageModels) return null;

  const items: MenuEntry[] = [];
  if (nativeControls) {
    if (nativeControls.activeApprovalPolicy && nativeControls.settings.approvalPolicy !== nativeControls.activeApprovalPolicy) {
      items.push({ label: t('composer.permissionModeNextTurn'), disabled: true });
    }
    items.push({ label: t('composer.approvalPolicy'), disabled: true });
    for (const policy of ['on-request', 'untrusted', 'never'] as const) {
      const pending = Boolean(nativeControls.activeApprovalPolicy && nativeControls.settings.approvalPolicy !== nativeControls.activeApprovalPolicy
        && nativeControls.settings.approvalPolicy === policy);
      items.push({ label: <ComposerPickerOption label={t(`composer.approvalPolicies.${policy}`)}
        description={t(`composer.approvalPolicyDescriptions.${policy}`)}
        selected={(nativeControls.activeApprovalPolicy ?? nativeControls.settings.approvalPolicy) === policy}
        pending={pending} />,
      disabled: nativeControls.settingsDisabled,
      onSelect: () => nativeControls.onSelectApprovalPolicy(policy) });
    }
    items.push('separator', { label: t('composer.serviceTier'), disabled: true });
    for (const tier of [null, 'priority', 'flex'] as const) {
      items.push({ label: <ComposerPickerOption label={t(`composer.serviceTiers.${tier ?? 'default'}`)}
        description={t(`composer.serviceTierDescriptions.${tier ?? 'default'}`)} selected={nativeControls.settings.serviceTier === tier} />,
      disabled: nativeControls.settingsDisabled, onSelect: () => nativeControls.onSelectServiceTier(tier) });
    }
  }
  if (hasEffortSection) {
    if (items.length) items.push('separator');
    items.push({ label: t('composer.reasoning', { defaultValue: 'Reasoning' }), disabled: true });
    for (const option of resolvedEffortOptions) items.push({
      label: <ComposerPickerOption label={option.value === DEFAULT_EFFORT_VALUE ? defaultEffortLabel : option.value}
        description={option.description} selected={option.value === effort} />,
      onSelect: () => onSelectEffort(option.value),
    });
  }
  if (hasModelSection) {
    if (items.length) items.push('separator');
    if (modelsLoading && modelOptions.length === 0) items.push({ label: t('composer.loadingModels', { defaultValue: 'Loading models…' }), disabled: true });
    for (const option of modelOptions) items.push({
      label: <ComposerPickerOption label={option.label || option.value} selected={option.value === model} />,
      onSelect: () => onSelectModel(option.value),
    });
  }
  if (onManageModels) {
    if (items.length) items.push('separator');
    items.push({ label: t('providerSelection.manageModels'), icon: <Settings2 />, onSelect: onManageModels });
  }

  const menuKey = [model, effort, nativeControls?.activeApprovalPolicy, nativeControls?.settings.approvalPolicy,
    nativeControls?.settings.serviceTier].join('|');
  return <Menu key={menuKey} className="composer-picker" align="start" aria-label={ariaLabel}
    icon={<><BrainCircuit /><span className="composer-picker-name">{triggerLabel}</span></>}
    items={items} />;
}

export default memo(ComposerModelMenu);
