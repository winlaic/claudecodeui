import { memo, useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { MenuEntry } from 'glisse';

import { ComposerEffortSlider } from '@/modules/chat/composer/ComposerEffortSlider';
import { LiquidGlassMenu as Menu } from '@/shared/ui/LiquidGlass';
import type { NativeComposerControls, PermissionMode, ProviderModelOption, ProviderSessionSettings } from '@/shared/types';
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

type MenuPage = 'main' | 'settings' | 'approval' | 'tier';
type ChoiceValue = string | null;

function selection(saved: ChoiceValue | undefined, running?: ChoiceValue) {
  const current = running === undefined ? saved : running;
  const changed = saved !== undefined && current !== saved;
  return { current, changed, saved };
}

function optionLabel(label: string, description?: string, state?: ReturnType<typeof selection>, value?: ChoiceValue) {
  const selected = state && state.current === value;
  return <span className="composer-controls-menu-option" title={description} data-selected={selected || undefined}
    data-current={(state?.changed && selected) || undefined} data-pending={(state?.changed && state.saved === value) || undefined}>
    <span className="min-w-0 flex-1 truncate">{label}</span>
  </span>;
}

function reviewer(value: ProviderSessionSettings['approvalsReviewer']) {
  return value === 'guardian_subagent' ? 'auto_review' : value;
}

function submenu(label: string, onSelect: () => void, summary?: string): MenuEntry {
  return { label: <span className="composer-controls-model-entry">
    <span>{label}</span>{summary && <small>{summary}</small>}<ChevronRight aria-hidden="true" />
  </span>, onSelect };
}

/** ChatComposer exposes model, reasoning, plan mode and permissions through Glisse's input menu. */
function ComposerModelMenu({
  effort, effortOptions, onSelectEffort, model, modelOptions, onSelectModel,
  modelsLoading, onRefreshModels, onManageModels, permissionMode = 'default', pendingPermissionMode, permissionModeError,
  availablePermissionModes = [], onSelectPermissionMode = () => {}, permissionControlsDisabled = false,
  nativeControls,
}: ComposerModelMenuProps) {
  const { t } = useTranslation('chat');
  // Only explicit navigation reopens Glisse. Null restores the first page after dismissal.
  const [page, navigate] = useState<MenuPage | null>(null);
  // Retain a failed explicit refresh notice until the next retry, while keeping the working catalog selectable.
  const [refreshError, setRefreshError] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!page) return;
    root.current?.querySelector<HTMLButtonElement>('.lg-menu > button')?.click();
  }, [page]);

  const saved = nativeControls?.settings;
  const running = nativeControls?.runningSettings;
  const modelState = selection(model, running?.model ?? undefined);
  const modelOption = modelOptions.find(option => option.value === model);
  const activeModel = modelOptions.find(option => option.value === modelState.current);
  const modelLabel = activeModel?.label || modelState.current || t('composer.model');
  const defaultEffort = effortOptions.find(item => item.value === modelOption?.effort?.default)?.value;
  const resolveEffort = (value: string | null, fallback?: string) =>
    !value || value === DEFAULT_EFFORT_VALUE ? fallback || DEFAULT_EFFORT_VALUE : value;
  const effortState = selection(resolveEffort(effort, defaultEffort),
    running?.effort === undefined ? undefined : resolveEffort(running.effort, activeModel?.effort?.default));
  const effortName = (value: string) => value === DEFAULT_EFFORT_VALUE ? t('composer.effortDefault')
    : t(`composer.efforts.${value}`, { defaultValue: value });
  const effortLabel = effortName(effortState.current ?? DEFAULT_EFFORT_VALUE);
  const mode = selection(saved?.mode, running?.mode);
  const permission = selection(pendingPermissionMode ?? permissionMode, permissionMode);
  const policy = selection(saved?.approvalPolicy, running?.approvalPolicy);
  const who = selection(reviewer(saved?.approvalsReviewer), reviewer(running?.approvalsReviewer));
  const tier = selection(saved?.serviceTier ?? null, running?.serviceTier);
  const tiers = modelOption?.serviceTiers ?? [];
  const tierName = (id: string | null) => {
    if (id === 'priority' || id === 'fast') return t('composer.fastMode');
    if (id) return tiers.find(item => item.id === id)?.name ?? id;
    const defaultTier = tiers.find(item => item.id === modelOption?.defaultServiceTier);
    return defaultTier ? t('composer.defaultServiceTier', { tier: defaultTier.name }) : t('composer.serviceTiers.default');
  };
  const approvalSummary = [
    saved?.approvalPolicy && t(`composer.approvalPolicies.${saved.approvalPolicy}`),
    who.saved && t(`composer.approvalReviewers.${who.saved}`),
  ].filter(Boolean).join(' · ') || t('composer.settingsUnknown');
  const hasSettings = Boolean(onRefreshModels || onManageModels || nativeControls);
  const menuLabel = t(nativeControls ? 'composer.codexModelMenu' : 'composer.modelMenu');
  const items: MenuEntry[] = [];
  const section = (label?: string) => {
    if (items.length) items.push('separator');
    if (label) items.push({ label: <small className="composer-menu-heading">{label}</small>, disabled: true });
  };
  const notice = (...changes: (string | false)[]) => {
    const labels = changes.filter(Boolean);
    if (labels.length) items.push({
      label: <small role="status" className="composer-menu-footnote">{t('composer.settingsNextTurn', {
        settings: labels.join(t('composer.settingsSeparator')),
      })}</small>, disabled: true,
    });
  };
  const approval = () => {
    if (nativeControls) {
      section(t('composer.approvalPolicy'));
      for (const value of APPROVAL_POLICIES) items.push({
        label: optionLabel(t(`composer.approvalPolicies.${value}`), t(`composer.approvalPolicyDescriptions.${value}`), policy, value),
        disabled: nativeControls.settingsDisabled, onSelect: () => nativeControls.onSelectApprovalPolicy(value),
      });
      notice(policy.changed && t('composer.approvalPolicy'));
      section(t('composer.approvalsReviewer'));
      for (const value of APPROVAL_REVIEWERS) items.push({
        label: optionLabel(t(`composer.approvalReviewers.${value}`), t(`composer.approvalReviewerDescriptions.${value}`), who, value),
        disabled: nativeControls.settingsDisabled, onSelect: () => nativeControls.onSelectApprovalsReviewer(value),
      });
      notice(who.changed && t('composer.reviewer'));
    }
    if (availablePermissionModes.length) {
      section(t('composer.permissionModeLabel'));
      if (permissionModeError) items.push({ label: permissionModeError, disabled: true });
      for (const value of availablePermissionModes) items.push({
        label: optionLabel(t(`codex.modes.${value}`, { defaultValue: value }), t(`codex.descriptions.${value}`, { defaultValue: '' }), permission, value),
        disabled: permissionControlsDisabled || nativeControls?.settingsDisabled, onSelect: () => onSelectPermissionMode(value),
      });
      notice(permission.changed && t('composer.permissionModeLabel'));
    }
  };

  if (page && page !== 'main') items.push({
    label: t('composer.modelMenuBack'), icon: <ChevronLeft />, onSelect: () => navigate('main'),
  });
  if (page === 'settings') {
    if (nativeControls) {
      section(t('composer.conversationMode'));
      if (nativeControls.settingsStatus === 'error') items.push({
        label: nativeControls.settingsReadError || t('composer.conversationModeReadFailed'), disabled: true,
      });
      for (const value of NATIVE_MODES) items.push({
        label: optionLabel(t(`composer.conversationModes.${value}`), t(`composer.conversationModeDescriptions.${value}`), mode, value),
        disabled: nativeControls.settingsDisabled, onSelect: () => nativeControls.onSelectMode(value),
      });
      notice(mode.changed && t('composer.conversationMode'));
    }
    if (onRefreshModels || onManageModels) section();
    if (refreshError) items.push({ label: <small role="alert" className="composer-menu-footnote">{t('composer.modelRefreshFailed')}</small>, disabled: true });
    if (onRefreshModels) items.push({
      label: t(modelsLoading ? 'composer.refreshingModels' : 'composer.refreshModels'), disabled: modelsLoading,
      onSelect: () => { setRefreshError(false); void Promise.resolve(onRefreshModels()).catch(() => setRefreshError(true)); },
    });
    if (onManageModels) items.push({ label: t('providerSelection.manageModels'), onSelect: onManageModels });
  } else if (page === 'approval') {
    approval();
  } else if (page === 'tier' && nativeControls) {
    section(t('composer.serviceTier'));
    items.push({
      label: optionLabel(tierName(null), t('composer.serviceTierDescriptions.default'), tier, null),
      disabled: nativeControls.settingsDisabled, onSelect: () => nativeControls.onSelectServiceTier(null),
    });
    for (const item of tiers) items.push({
      label: optionLabel(tierName(item.id), item.description, tier, item.id),
      disabled: nativeControls.settingsDisabled, onSelect: () => nativeControls.onSelectServiceTier(item.id),
    });
    // Keep previous or externally configured choices visible without offering them for the new model.
    for (const id of new Set([tier.current, tier.saved])) {
      if (id && !tiers.some(item => item.id === id)) items.push({
        label: optionLabel(t('composer.currentServiceTier', { tier: tierName(id) }), undefined, tier, id), disabled: true,
      });
    }
    notice(tier.changed && t('composer.serviceTier'));
  } else {
    if (modelOptions.length || modelsLoading || hasSettings) {
      section(t('composer.model'));
      if (modelsLoading && !modelOptions.length) items.push({ label: t('composer.loadingModels'), disabled: true });
      for (const option of modelOptions) items.push({
        label: optionLabel(option.label || option.value, option.description, modelState, option.value),
        onSelect: () => onSelectModel(option.value),
      });
      for (const id of new Set([modelState.current, modelState.saved])) {
        if (id && !modelOptions.some(item => item.value === id)) items.push({ label: optionLabel(id, undefined, modelState, id), disabled: true });
      }
      if (hasSettings) items.push(submenu(t('composer.modelSettings'), () => navigate('settings')));
      notice(modelState.changed && t('composer.model'), mode.changed && t('composer.conversationMode'));
    }
    if (effortOptions.length) {
      section();
      const values: EffortOption[] = defaultEffort ? effortOptions : [{ value: DEFAULT_EFFORT_VALUE }, ...effortOptions];
      items.push({ disabled: true, label: <ComposerEffortSlider
        key={model}
        levels={values.map(item => ({ ...item, label: effortName(item.value) }))}
        current={effortState.current ?? DEFAULT_EFFORT_VALUE} currentLabel={effortLabel}
        saved={effortState.saved ?? DEFAULT_EFFORT_VALUE} defaultLevel={defaultEffort} onSelect={onSelectEffort} /> });
      notice(effortState.changed && t('composer.reasoning'));
    } else if (effortState.changed) {
      section(t('composer.reasoning'));
      items.push({ disabled: true, label: optionLabel(effortLabel, undefined, effortState, effortState.current) });
      notice(t('composer.reasoning'));
    }
    if (nativeControls) {
      section();
      items.push(submenu(t('composer.approval'), () => navigate('approval'), approvalSummary));
      items.push(submenu(t('composer.serviceTier'), () => navigate('tier'), tierName(saved?.serviceTier ?? null)));
      notice((policy.changed || who.changed || permission.changed) && t('composer.approval'), tier.changed && t('composer.serviceTier'));
    } else if (availablePermissionModes.length) {
      approval();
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
  }, [modelLabel, effortLabel, items.length, page]);

  if (items.length === 0) return null;
  const modelAndEffort = <span className="composer-controls-label">
    <span className="truncate">{modelLabel}</span>{(effortOptions.length > 0 || effortState.changed) && <span className="composer-controls-effort">{effortLabel}</span>}
  </span>;
  return <div ref={root} className="composer-controls-menu">
    <Menu key={page ?? 'main'} className="composer-controls-menu-trigger" align="end"
      onOpenChange={(open) => { if (!open) navigate(null); }}
      aria-label={menuLabel} icon={modelAndEffort} items={items} />
  </div>;
}

export default memo(ComposerModelMenu);
