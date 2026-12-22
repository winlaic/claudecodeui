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
  const glassTint = stopsTurn ? 'var(--composer-stop-glass-tint)' : 'var(--composer-send-glass-tint)';
  const onClick: MouseEventHandler<HTMLButtonElement> | undefined = state === 'responding'
    ? stopsTurn ? onAbortSession : onSubmit
    : state === 'recording'
      ? event => { event.preventDefault(); onStopRecording(); }
      : undefined;

  return (
    // Reserve the exact action-plus-menu footprint so the Glisse morph never moves neighbouring controls.
    <div role="group" aria-label={t('input.send')} data-has-menu={hasMenu} data-action={action}
      className="composer-send-controls relative inline-grid shrink-0 items-center">
      <span className="composer-send-size-reservation" aria-hidden="true">
        <CornerUpRight className="h-4 w-4" /><span>{t('sendMenu.steer.label')}</span>
      </span>
      <PromptInputSubmit
        type={state === 'idle' || state === 'background' ? 'submit' : 'button'}
        variant="glass"
        style={{
          color: disabled ? 'color-mix(in srgb, #fff 58%, var(--lg-muted))' : '#fff',
          '--lg-glass': disabled
            ? `color-mix(in srgb, ${glassTint} 36%, var(--lg-field-glass))`
            : `color-mix(in srgb, ${glassTint} 86%, transparent)`,
          ...(disabled ? { '--lg-glass-active': `color-mix(in srgb, ${glassTint} 36%, var(--lg-field-glass))` } : {}),
        } as CSSProperties}
        destructive={stopsTurn}
        className="composer-send-primary"
        onClick={onClick}
        disabled={disabled}
        aria-label={label}
        title={label}
      >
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
