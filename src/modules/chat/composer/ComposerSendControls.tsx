import type { ComponentProps, MouseEventHandler } from 'react';
import { CornerUpRight, Loader2, SendHorizonal, Square } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import ComposerSendMenu from '@/modules/chat/composer/ComposerSendMenu';
import { PromptInputSubmit } from '@/modules/chat/composer/PromptInput';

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
  const hasMenu = state === 'responding' || state === 'background';
  const stopsTurn = state === 'responding' && !hasInput;
  const variant = stopsTurn ? 'destructive' : 'default';
  const steers = state === 'responding' && canSteer;
  const label = stopsTurn ? t('input.stop') : steers ? t('sendMenu.steer.label') : t('input.send');
  const disabled = state === 'transcribing' || (stopsTurn ? !canAbortSession : state !== 'recording' && !hasInput);
  const onClick: MouseEventHandler<HTMLButtonElement> | undefined = state === 'responding'
    ? stopsTurn ? onAbortSession : onSubmit
    : state === 'recording'
      ? event => { event.preventDefault(); onStopRecording(); }
      : undefined;

  return (
    <div role="group" aria-label={t('input.send')} className={`inline-flex h-8 shrink-0 rounded-lg ${hasMenu ? 'shadow' : ''}`}>
      <PromptInputSubmit
        type={state === 'idle' || state === 'background' ? 'submit' : 'button'}
        variant={variant}
        className={`min-w-20 w-auto px-3 ${hasMenu ? 'rounded-r-none shadow-none' : ''}`}
        onClick={onClick}
        disabled={disabled}
        aria-label={label}
        title={label}
      >
        {state === 'transcribing' ? <Loader2 className="h-4 w-4 animate-spin" />
          : stopsTurn ? <Square className="h-3.5 w-3.5 fill-current" />
            : steers ? <CornerUpRight className="h-4 w-4" /> : <SendHorizonal className="h-4 w-4" />}
        <span>{label}</span>
      </PromptInputSubmit>
      {hasMenu && <ComposerSendMenu
        variant={variant}
        state={state === 'responding' ? 'responding' : 'background'}
        hasInput={hasInput}
        hasText={hasText}
        canAbortSession={canAbortSession}
        supportsSideQuestions={supportsSideQuestions}
        supportsSteering={supportsSteering}
        sendByCtrlEnter={sendByCtrlEnter}
        onSelect={onSelect}
      />}
    </div>
  );
}
