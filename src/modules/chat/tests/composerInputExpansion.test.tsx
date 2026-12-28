import { act, cleanup, render } from '@testing-library/react';
import { useRef, useState } from 'react';
import { afterEach, expect, test, vi } from 'vitest';

import '@/modules/i18n';
import { ComposerInputEditor } from '@/modules/chat/composer/editor/ComposerInputEditor';

afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

test('an expanded single-line draft stays expanded at the exact collapsed-width boundary', () => {
  let notify!: ResizeObserverCallback;
  let textWidth = 244;
  let editorHeight = 56;
  vi.stubGlobal('ResizeObserver', class { constructor(callback: ResizeObserverCallback) { notify = callback; } observe() {} disconnect() {} });
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(function (this: HTMLElement) {
    return this.classList.contains('composer-input-layout') ? 400 : 0;
  });
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(function (this: HTMLElement) {
    return this.matches('[data-slot="composer-attachment-trigger"]') ? 40 : this.matches('.composer-input-trailing') ? 100 : 0;
  });
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    return new DOMRect(0, 0, this.matches('.cm-editor') ? 400 : 0, this.matches('.cm-editor') ? editorHeight : 0);
  });
  vi.spyOn(document, 'createRange').mockImplementation(() => ({ selectNodeContents() {}, getBoundingClientRect: () => new DOMRect(0, 0, textWidth, 18) } as unknown as Range));

  function Harness() {
    const [expanded, setExpanded] = useState(false);
    const elementRef = useRef<HTMLElement>(null);
    return <div className="composer-input-layout" style={{ padding: 0, columnGap: '8px' }} data-expanded={expanded}>
      <button data-slot="composer-attachment-trigger" />
      <div className="composer-input-body"><ComposerInputEditor value="W" scope="test" placeholder="Message" autoFocus={false}
        layoutExpanded={expanded} mentionPaths={[]} elementRef={elementRef} onChange={() => {}} onCursorChange={() => {}}
        onKeyDown={() => {}} onPaste={() => {}} onExpandedChange={setExpanded} /></div>
      <div className="composer-input-trailing" data-slot="composer-input-trailing" />
    </div>;
  }
  const view = render(<Harness />);
  expect(view.container.querySelector('.composer-input-layout')?.getAttribute('data-expanded')).toBe('true');
  editorHeight = 42;
  for (let index = 0; index < 8; index++) act(() => notify([], {} as ResizeObserver));
  expect(view.container.querySelector('.composer-input-layout')?.getAttribute('data-expanded')).toBe('true');
  textWidth = 210;
  act(() => notify([], {} as ResizeObserver));
  expect(view.container.querySelector('.composer-input-layout')?.getAttribute('data-expanded')).toBe('false');
});
