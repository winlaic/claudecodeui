import { createRef, useLayoutEffect } from 'react';
import type { Ref, RefObject } from 'react';
import { render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

import { useComposerFormRef } from '@/modules/chat/hooks/useComposerFormRef';

function FormProbe({ dropzoneRef, onReady }: {
  dropzoneRef: Ref<HTMLFormElement>;
  onReady: (nativeRef: RefObject<HTMLFormElement | null>) => void;
}) {
  const formRef = useComposerFormRef(dropzoneRef);
  useLayoutEffect(() => onReady(formRef), [formRef, onReady]);
  return <form ref={formRef} aria-label="Native composer"><input aria-label="Prompt" /></form>;
}

it('dropzone and optical consumers receive the same native form and both release it on unmount', () => {
  const dropzoneRef = createRef<HTMLFormElement>();
  const ready = vi.fn();
  const { unmount } = render(<FormProbe dropzoneRef={dropzoneRef} onReady={ready} />);
  const nativeRef = ready.mock.calls[0][0] as RefObject<HTMLFormElement | null>;
  expect(dropzoneRef.current).toBe(screen.getByRole('form'));
  expect(nativeRef.current).toBe(dropzoneRef.current);
  unmount();
  expect(dropzoneRef.current).toBeNull();
  expect(nativeRef.current).toBeNull();
});

it('preserves React 19 callback-ref cleanup without retaining a detached optical host', () => {
  const cleanup = vi.fn();
  const dropzoneRef = vi.fn((node: HTMLFormElement | null) => node ? cleanup : undefined);
  const ready = vi.fn();
  const { unmount } = render(<FormProbe dropzoneRef={dropzoneRef} onReady={ready} />);
  const nativeRef = ready.mock.calls[0][0] as RefObject<HTMLFormElement | null>;
  expect(dropzoneRef).toHaveBeenCalledWith(screen.getByRole('form'));
  expect(nativeRef.current).toBe(screen.getByRole('form'));
  unmount();
  expect(cleanup).toHaveBeenCalledOnce();
  expect(nativeRef.current).toBeNull();
});
