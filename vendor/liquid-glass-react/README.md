# Pinned Liquid Glass renderer

Source: rdev/liquid-glass-react 1.1.1 (MIT), upstream snapshot ac48eab18d1f7f444ae30002d240cae29c863a21.

The application uses the upstream renderer, displacement maps and mouse physics. The optional `embedded` prop defaults to false and switches decorative blending layers to normal compositing. This prevents nested native controls from becoming isolated backdrop groups; the original standalone mode remains available. Native hosts retain all event and focus ownership.

The vendored entry is resolved by Vite, Vitest and TypeScript. The installed package is unchanged. When upgrading, reapply this small opt-in patch and run the rendered-background and mouse-interaction regressions.

`edgeColor` (comma-separated RGB channels, also accepting a CSS variable) and `edgeWidth` let native surfaces keep the upstream directional rim visible across themes and host clipping. Defaults remain upstream white and 1.5px. Only the chat composer opts into a 3px theme-aware rim; the original mouse gradients, displacement renderer and physics are unchanged. Include these two small prop extensions when updating the vendored entry.
