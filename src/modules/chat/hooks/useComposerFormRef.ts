import { useImperativeHandle, useRef } from 'react';
import type { Ref } from 'react';

/** ChatComposer shares its native form with dropzone and the independent optical surface. */
export function useComposerFormRef(dropzoneRef: Ref<HTMLFormElement> | undefined) {
  const formRef = useRef<HTMLFormElement>(null);
  // Rebind after every commit because a permission panel can replace or restore the form.
  useImperativeHandle<HTMLFormElement | null, HTMLFormElement | null>(dropzoneRef, () => formRef.current);
  return formRef;
}
