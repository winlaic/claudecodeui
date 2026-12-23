import type { ComponentProps, CSSProperties, MouseEventHandler } from 'react';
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
  canAbortSession: boolean;
  supportsSideQuestions?: boolean;
  onSubmit: MouseEventHandler<HTMLButtonElement>;
  onAbortSession: () => void;
  onStopRecording: () => void;
  onSelect: ComponentProps<typeof ComposerSendMenu>['onSelect'];
};

/** ChatComposer keeps the circular primary action in the input and moves secondary delivery choices to its context menu. */
export default function ComposerSendControls({
  state, hasInput, hasText, canSteer, canAbortSession, supportsSideQuestions = false,
  onSubmit, onAbortSession, onStopRecording, onSelect,
}: Props) {
  const { t } = useTranslation('chat');
  const stopsTurn = state === 'responding' && !hasInput;
  const action = state === 'transcribing' ? 'transcribing' : stopsTurn ? 'stop' : state === 'responding' && canSteer ? 'steer' : 'send';
  const label = action === 'stop' ? t('input.stop') : action === 'steer' ? t('sendMenu.steer.label') : t('input.send');
  const disabled = state === 'transcribing' || (stopsTurn ? !canAbortSession : state !== 'recording' && !hasInput);
  const glassTint = stopsTurn ? 'var(--composer-stop-glass-tint)' : 'var(--composer-send-glass-tint)';
  const onClick: MouseEventHandler<HTMLButtonElement> | undefined = state === 'responding'
    ? stopsTurn ? onAbortSession : onSubmit
    : state === 'recording'
      ? event => { event.preventDefault(); onStopRecording(); }
      : undefined;
  const icons = [
    { name: 'send', Icon: SendHorizonal },
    { name: 'steer', Icon: CornerUpRight },
    { name: 'stop', Icon: Square },
    { name: 'transcribing', Icon: Loader2 },
  ];

  return <div role="group" aria-label={t('input.send')} data-action={action} className="composer-send-controls">
    <ComposerSendMenu isAvailable={(state === 'responding' || state === 'background') && hasInput}
      state={state === 'responding' ? 'responding' : 'background'} hasInput={hasInput} hasText={hasText}
      canAbortSession={canAbortSession} supportsSideQuestions={supportsSideQuestions} onSelect={onSelect}>
      <PromptInputSubmit type={state === 'idle' || state === 'background' ? 'submit' : 'button'}
        data-glass-halo="off"
        variant="glass" destructive={stopsTurn}
        style={{ color: '#fff', '--lg-glass': `color-mix(in srgb, ${glassTint} 86%, transparent)`,
          '--lg-glass-active': `color-mix(in srgb, ${glassTint} 92%, transparent)` } as CSSProperties}
        className="composer-send-primary" onClick={onClick} disabled={disabled} aria-label={label} title={label}>
        <span className="composer-send-icons" aria-hidden="true">
          {icons.map(({ name, Icon }) => <span key={name} data-action={name} data-active={action === name}>
            <Icon className={name === 'stop' ? 'h-3.5 w-3.5 fill-current'
              : name === 'transcribing' && action === name ? 'h-4 w-4 animate-spin' : 'h-4 w-4'} />
          </span>)}
        </span>
      </PromptInputSubmit>
    </ComposerSendMenu>
  </div>;
}
