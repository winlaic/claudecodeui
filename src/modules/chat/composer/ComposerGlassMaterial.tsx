import { LiquidGlass as Glass } from '@/shared/ui/LiquidGlass';
import { observeAnimationVisibility } from '@/shared/utils';

import '@/modules/chat/composer/composerGlassMaterial.css';

type ComposerGlassMaterialProps = {
  showRunLight?: boolean;
  activityKey?: string | null;
};

/** ChatComposer keeps its running light on the same Glisse surface as the editor. */
export function ComposerGlassMaterial({ showRunLight = false, activityKey }: ComposerGlassMaterialProps) {
  return (
    <Glass data-composer-glass aria-hidden="true" className="composer-glass-material">
      {/* Keep the rim mounted so it can fade out or reverse mid-transition. */}
      <span className="composer-run-light" data-active={showRunLight}
        ref={showRunLight ? observeAnimationVisibility : undefined}>
        {showRunLight && <span key={activityKey} />}
      </span>
    </Glass>
  );
}
