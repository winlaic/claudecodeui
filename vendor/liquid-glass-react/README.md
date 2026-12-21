# Pinned Liquid Glass renderer

Source: rdev/liquid-glass-react 1.1.1 (MIT), upstream snapshot ac48eab18d1f7f444ae30002d240cae29c863a21.

The application uses the upstream renderer, displacement maps and mouse physics. The optional `embedded` prop defaults to false and switches decorative blending layers to normal compositing. This prevents nested native controls from becoming isolated backdrop groups; the original standalone mode remains available. Native hosts retain all event and focus ownership.

The optional `glassSize` prop accepts the embedded host's measured width and height. It avoids the upstream 270×69 initial-size flash and renderer remounts while the composer animates its height. Omitting it preserves upstream window-resize measurement.

The opt-in `bevel` mode generates an aspect-correct rounded-rectangle normal map with an 18 CSS-pixel shoulder and a flat interior. Following the surface/normal approach described by [Kube](https://kube.io/blog/liquid-glass-css-svg), its finite slope `1.2 * smoothstep(1 - d / shoulder)` integrates into a smooth height profile above a 12px base. Single-entry Snell refraction (index 1.5) gives a roughly 5.24px maximum inward sample offset; the map encodes CSS-pixel displacement for SVG `displacementScale={24}`. This is a visual approximation, not full two-interface ray tracing. The composer uses symmetric RGB gains 0.98/1/1.02. The green channel blends only the final 2px of the inner join; the center composites the original backdrop unchanged. A second map uses the same normals for broad upper-left reflection, a narrow polished rim and opposing shade, leaving the flat window unlit. Both maps are capped at 1024 pixels on their longer side. `backdropBlur` optionally supplies an exact Gaussian radius in CSS pixels. Other modes retain upstream maps, compositing and blur defaults.

The vendored entry is resolved by Vite, Vitest and TypeScript. The installed package is unchanged. When upgrading, reapply these opt-in patches and run the composer optics and native-control regressions.

Decorative rim opacity and bevel reflection opacity inherit `--glass-rim-opacity` and `--glass-reflection-opacity`. Omitted values retain upstream light styling; the app's dark theme removes the white rim and reduces reflection without rebuilding displacement maps or dimming the backdrop.
