import { LiquidGlass as Glass } from '@/shared/ui/LiquidGlass';

import '@/modules/chat/composer/composerGlassMaterial.css';

/** ChatComposer puts one Glisse surface behind its input and attached controls. */
export function ComposerGlassMaterial() {
  return <Glass data-composer-glass aria-hidden="true" className="composer-glass-material" />;
}
