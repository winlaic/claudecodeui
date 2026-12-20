# Pinned Liquid Glass renderer

Source: rdev/liquid-glass-react 1.1.1 (MIT), upstream snapshot ac48eab18d1f7f444ae30002d240cae29c863a21.

The application uses the upstream renderer, displacement maps and mouse physics. The optional `embedded` prop defaults to false and switches decorative blending layers to normal compositing. This prevents nested native controls from becoming isolated backdrop groups; the original standalone mode remains available. Native hosts retain all event and focus ownership.

The optional `glassSize` prop accepts the embedded host's measured width and height. It avoids the upstream 270×69 initial-size flash and renderer remounts while the composer animates its height. Omitting it preserves upstream window-resize measurement.

The vendored entry is resolved by Vite, Vitest and TypeScript. The installed package is unchanged. When upgrading, reapply these opt-in patches and run the composer optics and native-control regressions.
