import type { ReactNode } from 'react';
import { useLayoutEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowDownToLine, MessageCircleQuestion, Square } from 'lucide-react';
import { ContextMenu } from 'glisse';
import type { MenuEntry } from 'glisse';
import { listenForOutsideMenuPress } from '@/shared/utils';

const isApplePlatform = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);
const SIDE_QUESTION_SHORTCUT = isApplePlatform ? '⌥↵' : 'Alt+↵';

export type ComposerSendMenuState = 'responding' | 'background';
export type ComposerSendMenuChoice = 'queue' | 'steer' | 'sideQuestion' | 'stop' | 'send';

type ComposerSendMenuProps = {
  /** The direct send/stop button remains the only visible trigger. */
  children?: ReactNode;
  isAvailable?: boolean;
  state: ComposerSendMenuState;
  hasInput: boolean;
  hasText?: boolean;
  canAbortSession?: boolean;
  supportsSideQuestions?: boolean;
  onSelect: (choice: ComposerSendMenuChoice) => void;
};

/** ChatComposer adds right-click and touch-hold delivery options to its one primary send button. */
export default function ComposerSendMenu({
  children, isAvailable = true, state, hasInput, hasText = hasInput, canAbortSession = true,
  supportsSideQuestions = false, onSelect,
}: ComposerSendMenuProps) {
  const { t } = useTranslation('chat');
  const label = t('sendMenu.trigger', { defaultValue: 'Send options' });
  useLayoutEffect(() => {
    const card = () => [...document.querySelectorAll<HTMLElement>('.lg-context-menu-card[data-phase="open"]')]
      .find(node => node.getAttribute('aria-label') === label);
    return listenForOutsideMenuPress(() => card() ? [card()!] : null,
      () => card()?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true })));
  }, [label]);
  const items: MenuEntry[] = [{
    label: <span>{t('sendMenu.queue.label', { defaultValue: 'Queue' })}</span>, icon: <ArrowDownToLine />,
    disabled: !hasInput, onSelect: () => onSelect('queue'),
  }];
  if (supportsSideQuestions) items.push({
    label: <span>{t('sendMenu.sideQuestion.label', { defaultValue: 'Side question' })}<kbd className="ml-2 text-[10px] text-muted-foreground">{SIDE_QUESTION_SHORTCUT}</kbd></span>,
    icon: <MessageCircleQuestion />, disabled: !hasText, onSelect: () => onSelect('sideQuestion'),
  });
  if (state === 'responding') items.push('separator', {
    label: t('sendMenu.stop.label', { defaultValue: 'Stop' }), icon: <Square />, destructive: true,
    disabled: !canAbortSession, onSelect: () => onSelect('stop'),
  });

  return <ContextMenu aria-label={label}
    disabled={!isAvailable} items={items} data-available={isAvailable ? 'true' : 'false'} className="composer-send-context">{children}</ContextMenu>;
}
