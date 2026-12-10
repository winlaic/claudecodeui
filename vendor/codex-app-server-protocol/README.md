# Codex app-server protocol

Generated with `codex-cli 0.172.0` using `codex app-server generate-ts --experimental`.
Upstream: https://github.com/openai/codex/tree/rust-v0.172.0 (Apache-2.0).

The generated `.ts` files are unmodified. Consume them with `import type` only.
The local CommonJS package boundary allows the generator's extensionless type
imports to resolve under the backend's NodeNext configuration. Application
behavior and application-facing contracts belong outside this directory.

Regenerate with `./scripts/generate-codex-protocol.ps1`. The script checks the
CLI version and isolates Codex Home and temporary output within this worktree.
