# Pinned Liquid Glass renderer

Source: rdev/liquid-glass-react 1.1.1 (MIT), upstream snapshot ac48eab18d1f7f444ae30002d240cae29c863a21.

The application uses the upstream renderer, displacement maps and mouse physics. The optional `embedded` prop defaults to false and switches decorative blending layers to normal compositing. This prevents nested native controls from becoming isolated backdrop groups; the original standalone mode remains available. Native hosts retain all event and focus ownership.

The vendored entry is resolved by Vite, Vitest and TypeScript. The installed package is unchanged. When upgrading, reapply this small opt-in patch and run the rendered-background and mouse-interaction regressions.

`shadow` optionally reuses the native application’s elevation while leaving upstream defaults unchanged. Mouse tracking also resets its internal coordinates when the configured mouse container is left, so embedded optical motion returns to rest. These changes preserve the upstream displacement and directional scaling algorithms.
