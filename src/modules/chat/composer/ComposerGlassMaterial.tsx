import { LiquidGlass as Glass } from '@/shared/ui/LiquidGlass';
import { observeAnimationVisibility } from '@/shared/utils';

import '@/modules/chat/composer/composerGlassMaterial.css';

type ComposerGlassMaterialProps = {
  showRunLight?: boolean;
  activityKey?: string | null;
};

/** ChatComposer keeps its running light on the same Glisse surface as the editor. */
export function ComposerGlassMaterial({ showRunLight, activityKey }: ComposerGlassMaterialProps) {
  return (
    <Glass data-composer-glass aria-hidden="true" className="composer-glass-material">
      {showRunLight && (
        <span className="composer-run-light" ref={observeAnimationVisibility}>
          <span key={activityKey} />
        </span>
      )}
    </Glass>
  );
}
