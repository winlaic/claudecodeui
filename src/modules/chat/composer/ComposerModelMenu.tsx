import { memo, useCallback, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { BrainCircuit, ChevronDown, ChevronRight, Settings2 } from 'lucide-react';

import { Button } from '@/shared/ui';
import type { NativeComposerControls, ProviderModelOption } from '@/shared/types';
import { DEFAULT_EFFORT_VALUE } from '@/shared/constants';
import { useComposerMenuAnchor } from '@/modules/chat/hooks/useComposerMenuAnchor';
import {
  ComposerMenuHeading,
  ComposerMenuItem,
  ComposerMenuSeparator,
  ComposerMenuSurface,
} from '@/modules/chat/composer/ComposerMenuPrimitives';

type EffortOption = NonNullable<ProviderModelOption['effort']>['values'][number];

type ComposerModelMenuProps = {
  effort: string;
  /** Effort values the active provider/model actually accepts; empty hides the section. */
  effortOptions: EffortOption[];
  onSelectEffort: (effort: string) => void;
  model: string;
  /** Model catalog for the active provider; empty hides the section. */
  modelOptions: ProviderModelOption[];
  onSelectModel: (model: string) => void;
  modelsLoading: boolean;
  onManageModels?: () => void;
  nativeControls?: NativeComposerControls;
};

/**
 * Rendered by chat's ChatComposer as the popover for choosing the active
 * provider's model and reasoning effort for the next turn.
 */
function ComposerModelMenu({
  effort,
  effortOptions,
  onSelectEffort,
  model,
  modelOptions,
  onSelectModel,
  modelsLoading,
  onManageModels,
  nativeControls,
}: ComposerModelMenuProps) {
  const { t } = useTranslation('chat');
  const [isOpen, setIsOpen] = useState(false);
  const [isModelSectionOpen, setIsModelSectionOpen] = useState(false);
  const close = useCallback(() => setIsOpen(false), []);
  const { triggerRef, menuRef, anchor, updateAnchor } = useComposerMenuAnchor(isOpen, close);

  // The model list starts collapsed every time the menu opens, the way Codex
  // shows reasoning first and keeps the longer model list one click away.
  useEffect(() => {
    if (!isOpen) {
      setIsModelSectionOpen(false);
    }
  }, [isOpen]);

  const defaultEffortLabel = t('composer.effortDefault', { defaultValue: 'Default' });
  const resolvedEffortOptions = useMemo<EffortOption[]>(
    () => (effortOptions.length > 0 ? [{ value: DEFAULT_EFFORT_VALUE }, ...effortOptions] : []),
    [effortOptions],
  );
  const effortLabel = effort === DEFAULT_EFFORT_VALUE ? defaultEffortLabel : effort;

  const selectedModelOption = useMemo(
    () => modelOptions.find((option) => option.value === model) ?? null,
    [model, modelOptions],
  );
  const modelLabel = selectedModelOption?.label || model;

  const hasEffortSection = resolvedEffortOptions.length > 0;
  const hasModelSection = modelOptions.length > 0 || modelsLoading;
  if (!hasEffortSection && !hasModelSection && !nativeControls && !onManageModels) {
    return null;
  }

  const triggerLabel = hasModelSection ? modelLabel : hasEffortSection ? effortLabel : t('composer.model');
  const ariaLabel = t(nativeControls ? 'composer.codexModelMenu' : 'composer.modelMenu', {
    defaultValue: 'Select model and reasoning effort',
  });

  return (
    <>
      <Button variant="ghost" size={null}
        ref={triggerRef}
        type="button"
        onClick={() => {
          updateAnchor();
          setIsOpen((current) => !current);
        }}
        className="composer-toolbar-button flex w-8 items-center justify-center gap-1 p-0 sm:w-auto sm:max-w-56 sm:justify-start sm:px-2.5"
        aria-haspopup="menu"
        aria-expanded={isOpen}
        aria-label={ariaLabel}
        title={`${ariaLabel}: ${triggerLabel}`}
      >
        <BrainCircuit className="h-4 w-4 shrink-0 sm:hidden" aria-hidden />
        <span className="hidden truncate sm:inline">{triggerLabel}</span>
        {hasModelSection && hasEffortSection && effort !== DEFAULT_EFFORT_VALUE && (
          <span className="hidden shrink-0 capitalize text-muted-foreground sm:inline">· {effortLabel}</span>
        )}
      </Button>

      {isOpen && anchor && createPortal(
        <ComposerMenuSurface anchor={anchor} menuRef={menuRef} ariaLabel={ariaLabel}>
          {nativeControls && <>
            {nativeControls.activeApprovalPolicy && nativeControls.settings.approvalPolicy !== nativeControls.activeApprovalPolicy && <p role="status" className="px-2.5 py-2 text-xs leading-5 text-muted-foreground">{t('composer.permissionModeNextTurn')}</p>}
            <ComposerMenuHeading>{t('composer.approvalPolicy')}</ComposerMenuHeading>
            {!nativeControls.settings.approvalPolicy && <p className="px-2.5 py-1 text-xs text-muted-foreground">{t('composer.settingsUnknown', { defaultValue: 'Unknown' })}</p>}
            {(['on-request', 'untrusted', 'never'] as const).map((policy) => <ComposerMenuItem key={policy}
              label={t(`composer.approvalPolicies.${policy}`)}
              description={t(`composer.approvalPolicyDescriptions.${policy}`)}
              isSelected={(nativeControls.activeApprovalPolicy ?? nativeControls.settings.approvalPolicy) === policy} disabled={nativeControls.settingsDisabled}
              className={nativeControls.activeApprovalPolicy && nativeControls.activeApprovalPolicy !== policy && nativeControls.settings.approvalPolicy === policy ? 'ring-1 ring-inset ring-primary/50' : undefined}
              onSelect={() => { nativeControls.onSelectApprovalPolicy(policy); setIsOpen(false); }} />)}
            {(hasEffortSection || hasModelSection) && <ComposerMenuSeparator />}
          </>}
          {nativeControls && <>
            <ComposerMenuHeading>{t('composer.serviceTier')}</ComposerMenuHeading>
            {([null, 'priority', 'flex'] as const).map((tier) => <ComposerMenuItem key={tier ?? 'default'}
              label={t(`composer.serviceTiers.${tier ?? 'default'}`)} description={t(`composer.serviceTierDescriptions.${tier ?? 'default'}`)}
              isSelected={nativeControls.settings.serviceTier === tier} disabled={nativeControls.settingsDisabled}
              onSelect={() => { nativeControls.onSelectServiceTier(tier); setIsOpen(false); }} />)}
            {nativeControls.settings.serviceTier && !['priority', 'flex'].includes(nativeControls.settings.serviceTier) &&
              <p className="px-2.5 py-1 text-xs text-muted-foreground">{t('composer.currentServiceTier', { tier: nativeControls.settings.serviceTier })}</p>}
            {(hasEffortSection || hasModelSection) && <ComposerMenuSeparator />}
          </>}
          {hasEffortSection && (
            <>
              <ComposerMenuHeading>
                {t('composer.reasoning', { defaultValue: 'Reasoning' })}
              </ComposerMenuHeading>
              {resolvedEffortOptions.map((option) => (
                <ComposerMenuItem
                  key={option.value}
                  label={option.value === DEFAULT_EFFORT_VALUE ? defaultEffortLabel : option.value}
                  description={option.description}
                  isSelected={option.value === effort}
                  onSelect={() => {
                    onSelectEffort(option.value);
                    setIsOpen(false);
                  }}
                  className="capitalize"
                />
              ))}
            </>
          )}

          {hasModelSection && (
            <>
              {hasEffortSection && <ComposerMenuSeparator />}
              <ComposerMenuItem
                role="menuitem"
                label={modelLabel}
                isSelected={false}
                onSelect={() => setIsModelSectionOpen((current) => !current)}
                trailing={
                  isModelSectionOpen
                    ? <ChevronDown className="h-3.5 w-3.5 text-muted-foreground" />
                    : <ChevronRight className="h-3.5 w-3.5 text-muted-foreground" />
                }
                className="text-muted-foreground"
              />

              {isModelSectionOpen && (
                <>
                  <ComposerMenuHeading>
                    {t('composer.model', { defaultValue: 'Model' })}
                  </ComposerMenuHeading>
                  {modelOptions.length === 0 && modelsLoading && (
                    <p className="px-2.5 py-1.5 text-sm text-muted-foreground">
                      {t('composer.loadingModels', { defaultValue: 'Loading models…' })}
                    </p>
                  )}
                  {modelOptions.map((option) => (
                    <ComposerMenuItem
                      key={option.value}
                      label={option.label || option.value}
                      isSelected={option.value === model}
                      onSelect={() => {
                        onSelectModel(option.value);
                        setIsOpen(false);
                      }}
                    />
                  ))}
                </>
              )}
            </>
          )}
          {onManageModels && <>
            <ComposerMenuSeparator />
            <ComposerMenuItem role="menuitem" label={t('providerSelection.manageModels')}
              icon={<Settings2 className="h-4 w-4" />} isSelected={false}
              onSelect={() => { setIsOpen(false); onManageModels(); }} />
          </>}
        </ComposerMenuSurface>,
        document.body,
      )}
    </>
  );
}

/** Memoized: the composer re-renders on every keystroke and none of this menu's props change while typing. */
export default memo(ComposerModelMenu);
