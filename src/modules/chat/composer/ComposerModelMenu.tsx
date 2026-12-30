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
  onRefreshModels?: () => void | Promise<void>;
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
const APPROVAL_REVIEWERS = ['auto_review', 'user'] as const;

function optionLabel(label: string, description?: string, selected = false, pending = false, current = false) {
  return <span className="composer-controls-menu-option" title={description} data-selected={selected || undefined} data-pending={pending || undefined} data-current={current || undefined}>
    <span className="min-w-0 flex-1 truncate">{label}</span>
  </span>;
}

/** ChatComposer exposes model, reasoning, plan mode and permissions through Glisse's input menu. */
function ComposerModelMenu({
  effort, effortOptions, onSelectEffort, model, modelOptions, onSelectModel,
  modelsLoading, onRefreshModels, onManageModels, permissionMode = 'default', pendingPermissionMode, permissionModeError,
  availablePermissionModes = [], onSelectPermissionMode = () => {}, permissionControlsDisabled = false,
  nativeControls,
}: ComposerModelMenuProps) {
  const { t } = useTranslation('chat');
  // The model list is a separate Glisse Menu page, so it does not lengthen the mode and permission list.
  const [showModelSubmenu, setShowModelSubmenu] = useState(false);
  // Retain a failed explicit refresh notice until the next retry, while keeping the working catalog selectable.
  const [refreshError, setRefreshError] = useState(false);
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
    if (onRefreshModels || onManageModels) modelItems.push('separator');
    if (refreshError) modelItems.push({ label: <small role="alert" className="composer-menu-footnote">{t('composer.modelRefreshFailed')}</small>, disabled: true });
    if (onRefreshModels) modelItems.push({ label: t(modelsLoading ? 'composer.refreshingModels' : 'composer.refreshModels'), disabled: modelsLoading,
      onSelect: () => { setRefreshError(false); void Promise.resolve(onRefreshModels()).catch(() => setRefreshError(true)); } });
    if (onManageModels) modelItems.push({ label: t('providerSelection.manageModels'), icon: <Settings2 />,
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
      const hasPendingPermission = Boolean(pendingPermissionMode && pendingPermissionMode !== permissionMode);
      if (permissionModeError) items.push({ label: permissionModeError, disabled: true });
      items.push({ label: t('composer.permissionModeLabel', { defaultValue: 'Permission Mode' }), disabled: true });
      for (const mode of availablePermissionModes) {
        const modeLabel = t(`codex.modes.${mode}`, { defaultValue: mode });
        const pending = pendingPermissionMode !== permissionMode && mode === pendingPermissionMode;
        items.push({
          label: optionLabel(modeLabel, pending ? t('composer.permissionModePending') : t(`codex.descriptions.${mode}`, { defaultValue: '' }) || undefined,
            mode === permissionMode, pending, hasPendingPermission && mode === permissionMode),
          disabled: permissionControlsDisabled, onSelect: () => onSelectPermissionMode(mode),
        });
      }
      if (hasPendingPermission) items.push({ label: <small role="status" className="composer-menu-footnote">{t('composer.permissionModeNextTurn')}</small>, disabled: true });
    }
    if (nativeControls) {
      items.push('separator');
      items.push({ label: t('composer.approvalsReviewer'), disabled: true });
      const currentReviewer = nativeControls.activeApprovalsReviewer ?? nativeControls.settings.approvalsReviewer;
      const reviewer = currentReviewer === 'guardian_subagent' ? 'auto_review' : currentReviewer;
      const hasPendingReviewer = Boolean(nativeControls.activeApprovalsReviewer && nativeControls.settings.approvalsReviewer !== nativeControls.activeApprovalsReviewer);
      for (const choice of APPROVAL_REVIEWERS) {
        const pending = Boolean(nativeControls.activeApprovalsReviewer && nativeControls.settings.approvalsReviewer !== nativeControls.activeApprovalsReviewer
          && nativeControls.settings.approvalsReviewer === choice);
        items.push({ label: optionLabel(t(`composer.approvalReviewers.${choice}`), t(`composer.approvalReviewerDescriptions.${choice}`),
          reviewer === choice && (nativeControls.activeApprovalPolicy ?? nativeControls.settings.approvalPolicy) !== 'never', pending, hasPendingReviewer && reviewer === choice),
        disabled: nativeControls.settingsDisabled, onSelect: () => nativeControls.onSelectApprovalsReviewer(choice) });
      }
      if (hasPendingReviewer) items.push({ label: <small role="status" className="composer-menu-footnote">{t('composer.permissionModeNextTurn')}</small>, disabled: true });
      items.push('separator');
      const hasPendingPolicy = Boolean(nativeControls.activeApprovalPolicy && nativeControls.settings.approvalPolicy !== nativeControls.activeApprovalPolicy);
      items.push({ label: t('composer.approvalPolicy'), disabled: true });
      for (const policy of APPROVAL_POLICIES) {
        const pending = Boolean(nativeControls.activeApprovalPolicy && nativeControls.settings.approvalPolicy !== nativeControls.activeApprovalPolicy
          && nativeControls.settings.approvalPolicy === policy);
        items.push({ label: optionLabel(t(`composer.approvalPolicies.${policy}`), t(`composer.approvalPolicyDescriptions.${policy}`),
          (nativeControls.activeApprovalPolicy ?? nativeControls.settings.approvalPolicy) === policy, pending, hasPendingPolicy && nativeControls.activeApprovalPolicy === policy),
        disabled: nativeControls.settingsDisabled, onSelect: () => nativeControls.onSelectApprovalPolicy(policy) });
      }
      if (hasPendingPolicy) items.push({ label: <small role="status" className="composer-menu-footnote">{t('composer.permissionModeNextTurn')}</small>, disabled: true });
      items.push('separator', { label: t('composer.serviceTier'), disabled: true });
      const selectedModel = modelOptions.find((option) => option.value === model);
      const tiers = selectedModel?.serviceTiers ?? [];
      const defaultTier = tiers.find((tier) => tier.id === selectedModel?.defaultServiceTier);
      items.push({
        label: optionLabel(defaultTier ? t('composer.defaultServiceTier', { tier: defaultTier.name }) : t('composer.serviceTiers.default'),
          t('composer.serviceTierDescriptions.default'), nativeControls.settings.serviceTier === null),
        disabled: nativeControls.settingsDisabled, onSelect: () => nativeControls.onSelectServiceTier(null),
      });
      for (const tier of tiers) items.push({
        label: optionLabel(tier.id === 'priority' || tier.id === 'fast' ? t('composer.fastMode') : tier.name,
          tier.description, nativeControls.settings.serviceTier === tier.id),
        disabled: nativeControls.settingsDisabled, onSelect: () => nativeControls.onSelectServiceTier(tier.id),
      });
      // Preserve externally configured tiers without advertising unsupported choices for this model.
      if (nativeControls.settings.serviceTier && !tiers.some((tier) => tier.id === nativeControls.settings.serviceTier)) items.push({
        label: t('composer.currentServiceTier', { tier: nativeControls.settings.serviceTier }), disabled: true,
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
      onOpenChange={(open) => { if (!open && !reopenPage.current) setShowModelSubmenu(false); }}
      aria-label={menuLabel} icon={menuIcon} items={items} />
  </div>;
}

export default memo(ComposerModelMenu);
