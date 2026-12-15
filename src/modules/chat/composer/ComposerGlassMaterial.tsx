import { useLayoutEffect, useState } from 'react';
import type { RefObject } from 'react';

import LiquidGlass from 'liquid-glass-react';
import '@/modules/chat/composer/composerGlassMaterial.css';

type ComposerGlassMaterialProps = { hostRef: RefObject<HTMLFormElement | null> };

/** ChatComposer's optical sibling can deform freely while the native form owns input, focus and layout. */
export function ComposerGlassMaterial({ hostRef }: ComposerGlassMaterialProps) {
  // Native form measurements keep the optical layer aligned without remounting the editor.
  const [size, setSize] = useState({ width: 0, height: 0, radius: 0 });

  useLayoutEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const measure = (entry?: ResizeObserverEntry) => {
      const box = entry?.borderBoxSize?.[0];
      const next = {
        width: box?.inlineSize ?? host.offsetWidth,
        height: box?.blockSize ?? host.offsetHeight,
        radius: Number.parseFloat(getComputedStyle(host).borderTopLeftRadius) || 0,
      };
      setSize(previous => (
        previous.width === next.width && previous.height === next.height && previous.radius === next.radius
          ? previous
          : next
      ));
    };
    measure();
    const observer = typeof ResizeObserver === 'undefined'
      ? null
      : new ResizeObserver(entries => measure(entries[0]));
    observer?.observe(host, { box: 'border-box' });
    return () => {
      observer?.disconnect();
    };
  }, [hostRef]);

  return (
    <span data-composer-glass aria-hidden="true" className="composer-glass-material">
      {size.width > 0 && size.height > 0 && (
        <LiquidGlass
          key={`${size.width}:${size.height}:${size.radius}`}
          embedded
          mode="standard"
          displacementScale={100}
          blurAmount={0.5}
          saturation={140}
          aberrationIntensity={2}
          elasticity={0.08}
          mouseContainer={hostRef}
          shadow="var(--glass-shadow)"
          cornerRadius={size.radius}
          padding="0"
          style={{ position: 'absolute', left: '50%', top: '50%', width: size.width, height: size.height }}
        >
          <span
            className="composer-glass-material__tint"
            style={{ display: 'block', width: size.width, height: size.height }}
          />
        </LiquidGlass>
      )}
    </span>
  );
}
