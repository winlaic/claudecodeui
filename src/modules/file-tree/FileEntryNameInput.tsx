import { forwardRef, useLayoutEffect, useRef } from 'react';

import { Input } from '@/shared/ui';

type FileEntryNameInputProps = {
  value: string;
  disabled?: boolean;
  onChange: (value: string) => void;
  onConfirm: () => Promise<boolean>;
  onCancel: () => void;
};

/** Used within the file-tree module by FileTree and FileTreeNode to commit each inline name edit once. */
export const FileEntryNameInput = forwardRef<HTMLInputElement, FileEntryNameInputProps>(
  ({ value, disabled, onChange, onConfirm, onCancel }, ref) => {
    // Enter can disable and blur the input before React commits loading state.
    // Keep the edit lifecycle synchronous, including after a successful request.
    const phase = useRef<'editing' | 'submitting' | 'finished'>('editing');

    useLayoutEffect(() => {
      phase.current = 'editing';
      return () => { phase.current = 'finished'; };
    }, []);

    const finishConfirmation = (succeeded: boolean) => {
      // Cleanup or cancellation may have finished this edit while the request was pending.
      if (phase.current !== 'finished') phase.current = succeeded ? 'finished' : 'editing';
    };

    const confirm = async () => {
      if (disabled || phase.current !== 'editing') return;
      phase.current = 'submitting';
      let succeeded = false;
      try {
        succeeded = await onConfirm();
      } finally {
        // Failed validation or requests keep the draft available for another edit.
        finishConfirmation(succeeded);
      }
    };

    return (
      <Input
        ref={ref}
        type="text"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          event.stopPropagation();
          if (event.nativeEvent.isComposing) return;
          if (event.key === 'Enter') {
            event.preventDefault();
            void confirm();
          } else if (event.key === 'Escape') {
            event.preventDefault();
            phase.current = 'finished';
            onCancel();
          }
        }}
        onBlur={() => { void confirm(); }}
        className="h-6 flex-1 text-sm"
        disabled={disabled}
      />
    );
  },
);

FileEntryNameInput.displayName = 'FileEntryNameInput';
