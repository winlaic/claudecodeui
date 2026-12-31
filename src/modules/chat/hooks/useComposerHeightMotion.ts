import { useLayoutEffect, useRef } from 'react';

/** PromptInput measures its unconstrained content and animates only the shell, so transcript overlays see the actual height on every frame. */
export function useComposerHeightMotion() {
  const formRef = useRef<HTMLFormElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const form = formRef.current;
    const content = contentRef.current;
    const shell = form?.closest<HTMLElement>('.chat-composer-shell');
    const workspace = form?.closest<HTMLElement>('.liquid-main');
    if (!form || !content || !shell || !workspace || typeof ResizeObserver === 'undefined') return;
    const phone = window.matchMedia('(max-width: 767px)');
    const header = workspace.querySelector('.workspace-header');
    const viewport = window.visualViewport;
    const measure = () => {
      if (!phone.matches) { form.style.removeProperty('--composer-editor-max-height'); return; }
      const editor = content.querySelector<HTMLElement>('.composer-editor .cm-scroller');
      if (!editor) return;
      const bounds = workspace.getBoundingClientRect();
      const controls = workspace.querySelector('[data-workspace-top-controls]') ?? header;
      const top = Math.max(bounds.top, controls?.getBoundingClientRect().bottom ?? bounds.top, viewport?.offsetTop ?? 0) + 16;
      const bottom = Math.min(bounds.bottom, (viewport?.offsetTop ?? 0) + (viewport?.height ?? window.innerHeight));
      // Cancel the animated form height; only natural non-editor content consumes the available space.
      const chrome = shell.offsetHeight - form.offsetHeight + content.offsetHeight - editor.offsetHeight;
      const height = `${Math.max(42, Math.floor(bottom - top - chrome))}px`;
      if (form.style.getPropertyValue('--composer-editor-max-height') !== height) form.style.setProperty('--composer-editor-max-height', height);
    };
    const observer = new ResizeObserver(measure);
    for (const element of [content, shell, workspace, header]) if (element) observer.observe(element);
    window.addEventListener('resize', measure);
    viewport?.addEventListener('resize', measure);
    viewport?.addEventListener('scroll', measure);
    phone.addEventListener('change', measure);
    measure();
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', measure);
      viewport?.removeEventListener('resize', measure);
      viewport?.removeEventListener('scroll', measure);
      phone.removeEventListener('change', measure);
      form.style.removeProperty('--composer-editor-max-height');
    };
  }, []);

  useLayoutEffect(() => {
    const form = formRef.current;
    const content = contentRef.current;
    if (!form || !content || typeof ResizeObserver === 'undefined') return;
    let previousHeight: number | undefined;
    let animation: Animation | undefined;
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    const observer = new ResizeObserver(() => {
      const style = getComputedStyle(form);
      const height = content.getBoundingClientRect().height + Number.parseFloat(style.borderTopWidth) + Number.parseFloat(style.borderBottomWidth)
        + Number.parseFloat(style.paddingTop) + Number.parseFloat(style.paddingBottom);
      // The first observer delivery belongs to initial layout, which should appear immediately.
      if (previousHeight === undefined) { previousHeight = height; return; }
      if (Math.abs(height - previousHeight) < 0.5) return;
      // Retarget a running animation from its visible height, rather than restarting from its old destination.
      const from = animation?.playState === 'running' ? form.getBoundingClientRect().height : previousHeight;
      previousHeight = height;
      animation?.cancel();
      if (reduced?.matches || typeof form.animate !== 'function') return;
      // The inner layout has already resized. Offset its bottom edge on the same
      // timeline so the send button stays in place even when motion reverses.
      animation = form.animate([
        { height: `${from}px`, '--composer-resize-offset': `${height - from}px` },
        { height: `${height}px`, '--composer-resize-offset': '0px' },
      ], {
        duration: 180, easing: 'cubic-bezier(.2,.8,.2,1)',
      });
    });
    observer.observe(content);
    return () => { observer.disconnect(); animation?.cancel(); };
  }, []);
  return { formRef, contentRef };
}
