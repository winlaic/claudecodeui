import type { ComponentProps, MouseEventHandler } from 'react';
import { CornerUpRight, Loader2, SendHorizonal, Square } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import ComposerSendMenu from '@/modules/chat/composer/ComposerSendMenu';
import { PromptInputSubmit } from '@/modules/chat/composer/PromptInput';
import '@/modules/chat/composer/composerSendControls.css';

type Props = {
  state: 'idle' | 'responding' | 'background' | 'recording' | 'transcribing';
  hasInput: boolean;
  hasText: boolean;
  canSteer: boolean;
  supportsSteering: boolean;
  supportsSideQuestions?: boolean;
  canAbortSession: boolean;
  sendByCtrlEnter?: boolean;
  onSubmit: MouseEventHandler<HTMLButtonElement>;
  onAbortSession: () => void;
  onStopRecording: () => void;
  onSelect: ComponentProps<typeof ComposerSendMenu>['onSelect'];
};

/** ChatComposer uses this group for direct submission and a separate running-session options trigger. */
export default function ComposerSendControls({
  state, hasInput, hasText, canSteer, supportsSteering, supportsSideQuestions = false,
  canAbortSession, sendByCtrlEnter = false, onSubmit, onAbortSession, onStopRecording, onSelect,
}: Props) {
  const { t } = useTranslation('chat');
  const hasMenu = (state === 'responding' || state === 'background') && hasInput;
  const stopsTurn = state === 'responding' && !hasInput;
  const variant = stopsTurn ? 'destructive' : 'default';
  const steers = state === 'responding' && canSteer;
  const label = stopsTurn ? t('input.stop') : steers ? t('sendMenu.steer.label') : t('input.send');
  const action = state === 'transcribing' ? 'transcribing' : stopsTurn ? 'stop' : steers ? 'steer' : 'send';
  const actions = [
    { name: 'send', label: t('input.send'), Icon: SendHorizonal },
    { name: 'steer', label: t('sendMenu.steer.label'), Icon: CornerUpRight },
    { name: 'stop', label: t('input.stop'), Icon: Square },
    { name: 'transcribing', label: t('input.send'), Icon: Loader2 },
  ];
  const disabled = state === 'transcribing' || (stopsTurn ? !canAbortSession : state !== 'recording' && !hasInput);
  const onClick: MouseEventHandler<HTMLButtonElement> | undefined = state === 'responding'
    ? stopsTurn ? onAbortSession : onSubmit
    : state === 'recording'
      ? event => { event.preventDefault(); onStopRecording(); }
      : undefined;

  return (
    // Only the primary half changes width; the group's reserved space never moves the toolbar.
    <div role="group" aria-label={t('input.send')} data-has-menu={hasMenu} data-action={action}
      className="composer-send-controls relative inline-flex h-8 w-[7.5rem] shrink-0 rounded-lg shadow">
      <PromptInputSubmit
        type={state === 'idle' || state === 'background' ? 'submit' : 'button'}
        variant={variant}
        className="composer-send-primary min-w-0 w-full px-3 shadow-none"
        onClick={onClick}
        disabled={disabled}
        aria-label={label}
        title={label}
      >
        {/* Keep outgoing and incoming content mounted for a crossfade. The button's label remains authoritative. */}
        <span className="composer-send-content" aria-hidden="true">
          {actions.map(({ name, label: actionLabel, Icon }) => <span key={name}
            className="composer-send-action" data-action={name} data-active={action === name}>
            <Icon className={name === 'stop' ? 'h-3.5 w-3.5 fill-current'
              : name === 'transcribing' && action === name ? 'h-4 w-4 animate-spin' : 'h-4 w-4'} />
            <span className="truncate">{actionLabel}</span>
          </span>)}
        </span>
      </PromptInputSubmit>
      <ComposerSendMenu
        isAvailable={hasMenu}
        variant={variant}
        state={state === 'responding' ? 'responding' : 'background'}
        hasInput={hasInput}
        hasText={hasText}
        canAbortSession={canAbortSession}
        supportsSideQuestions={supportsSideQuestions}
        supportsSteering={supportsSteering}
        sendByCtrlEnter={sendByCtrlEnter}
        onSelect={onSelect}
      />
    </div>
  );
}
