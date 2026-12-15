import LiquidGlass from 'liquid-glass-react';

type LiquidGlassAccentProps = {
  width: number;
  height: number;
  radius?: number;
};

/** Chat, project-workspace, sidebar and quick-settings controls use rdev as a decorative layer while their native buttons retain input and focus ownership. */
export function LiquidGlassAccent({ width, height, radius = 10 }: LiquidGlassAccentProps) {
  // rdev measures on mount/window resize. These fixed-size control accents do not depend on changing labels or panel content.
  return (
    <span data-liquid-accent aria-hidden="true" className="liquid-accent">
      <LiquidGlass
        mode="standard"
        displacementScale={24}
        blurAmount={0.025}
        saturation={135}
        aberrationIntensity={0.7}
        elasticity={0}
        cornerRadius={radius}
        padding="0"
        style={{ position: 'absolute', left: '50%', top: '50%', width, height }}
      >
        <span style={{ display: 'block', width, height }} />
      </LiquidGlass>
    </span>
  );
}
