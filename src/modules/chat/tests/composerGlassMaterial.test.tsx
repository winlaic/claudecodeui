import { render } from '@testing-library/react';
import { expect, test, vi } from 'vitest';

import { ComposerGlassMaterial } from '@/modules/chat/composer/ComposerGlassMaterial';

test('composer material uses the Glisse surface', () => {
  vi.stubGlobal('ResizeObserver', class {
    observe() {}
    disconnect() {}
  });
  const view = render(<ComposerGlassMaterial />);
  expect(view.container.querySelector('[data-composer-glass]')?.className).toContain('lg-glass');
  vi.unstubAllGlobals();
});
