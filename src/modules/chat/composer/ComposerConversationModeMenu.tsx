import { memo, useCallback, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { ClipboardList, MessageSquare } from 'lucide-react';

import { Button } from '@/shared/ui';
import type { NativeComposerControls, ProviderSessionSettings } from '@/shared/types';
import { useComposerMenuAnchor } from '@/modules/chat/hooks/useComposerMenuAnchor';
import { ComposerMenuHeading, ComposerMenuItem, ComposerMenuSurface } from '@/modules/chat/composer/ComposerMenuPrimitives';

/** ChatComposer places the native conversation mode between its model and permission menus. */
function ComposerConversationModeMenu({ mode, status, error, onSelectMode, disabled }: {
  mode: ProviderSessionSettings['mode'];
  status?: NativeComposerControls['settingsStatus'];
  error?: string;
  onSelectMode: (mode: NonNullable<ProviderSessionSettings['mode']>) => void;
  disabled: boolean;
}) {
  const { t } = useTranslation('chat');
  // The popover opens independently of model selection and never changes the input draft.
  const [isOpen, setIsOpen] = useState(false);
  const close = useCallback(() => setIsOpen(false), []);
  const { triggerRef, menuRef, anchor, updateAnchor } = useComposerMenuAnchor(isOpen, close);
  const Icon = mode === 'plan' ? ClipboardList : MessageSquare;
  const label = status === 'loading' ? t('composer.conversationModeLoading', { defaultValue: 'Loading mode…' })
    : status === 'error' ? t('composer.conversationModeReadFailed', { defaultValue: 'Could not load mode' })
    : mode ? t(`composer.conversationModes.${mode}`)
    : t('composer.conversationModeUnavailable', { defaultValue: 'Mode unavailable' });
  const heading = t('composer.conversationMode');

  return <>
    <Button glass variant="ghost" size={null} ref={triggerRef} type="button" disabled={disabled}
      onClick={() => { updateAnchor(); setIsOpen((current) => !current); }}
      className="flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-border/60 bg-muted/40 px-2 text-xs font-medium text-foreground transition-colors hover:bg-muted disabled:opacity-50"
      aria-haspopup="menu" aria-expanded={isOpen} aria-label={`${heading}: ${label}`} aria-busy={status === 'loading'} title={error ?? heading}>
      <Icon className="h-4 w-4 shrink-0" />
      <span className="hidden sm:inline">{label}</span>
    </Button>
    {isOpen && anchor && createPortal(
      <ComposerMenuSurface anchor={anchor} menuRef={menuRef} ariaLabel={heading}>
        <ComposerMenuHeading>{heading}</ComposerMenuHeading>
        {(['default', 'plan'] as const).map((value) => <ComposerMenuItem key={value}
          label={t(`composer.conversationModes.${value}`)} description={t(`composer.conversationModeDescriptions.${value}`)}
          isSelected={mode === value} disabled={disabled}
          onSelect={() => { onSelectMode(value); setIsOpen(false); }} />)}
      </ComposerMenuSurface>, document.body,
    )}
  </>;
}

export default memo(ComposerConversationModeMenu);
