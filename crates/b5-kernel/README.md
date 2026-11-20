# Rust kernel migration

This crate implements command admission for the [migration plan](../../docs/rust-kernel-migration-plan.md). A hybrid server uses Rust for fresh, stale and duplicate command classification and TypeScript for rules, projections, persistence and the match state. The offline parity runner also compares Rust checkpoint handling against TypeScript.

The crate keeps a trusted schema-v1 checkpoint resident. It exposes privileged snapshot and decision-stamp operations for the harness. Admission returns an existing command receipt before checking the version, records the same stale-version rejection as TypeScript, or returns `needs-gameplay` for a fresh command. A fresh command leaves the checkpoint untouched until a gameplay executor exists. The offline runner accepts application-generated IDs made of ASCII letters, digits and hyphens, with at least one hyphen.

Checkpoint data the offline port does not own yet stays in an ordered JSON tree. The hybrid server passes only the receipt flag and two version numbers through Node-API. Rust-native rules, views and live state are future milestones. The parity executable exchanges privileged snapshots on stdin/stdout and is intended for local validation.

## Run the hybrid server locally

On Windows x64, open a Visual Studio x64 Developer PowerShell with the Windows SDK and Rust available. From the repository root:

```powershell
npm run build:kernel:rust
$env:B5_RUST_KERNEL_ADDON = (Resolve-Path 'crates/b5-kernel/target/release/b5_kernel.node').Path
npm run dev:server:rust
```

Run `npm run dev:client` in a second terminal and open the URL Vite prints. The hybrid server defaults to loopback on port 8787. Its startup log says `Rust command admission enabled.` Use separate `MATCH_DB_PATH`, `AUTH_DB_PATH` and `REPLAY_DB_PATH` values when running it alongside another server.

To run the existing server checks with Rust admission enabled, set the same addon environment variable and run:

```powershell
npx vitest run --config tools/kernel-parity/live-server.config.ts apps/server/src/tutorial.test.ts apps/server/src/finish-game.test.ts apps/server/src/gateway.test.ts apps/server/src/multiplayer-lobby.test.ts apps/server/src/game-recording.test.ts
```

## Run snapshot and admission parity offline

From the repository root, build and test with Cargo. On Windows, use an x64 Visual Studio developer shell with the Windows SDK.

```powershell
cargo test --locked --manifest-path crates/b5-kernel/Cargo.toml
cargo build --locked --release --manifest-path crates/b5-kernel/Cargo.toml
npx tsx tools/kernel-parity/admission.ts crates/b5-kernel/target/release/kernel-parity.exe
```

On Unix, omit the `.exe` suffix. Pass saved TypeScript checkpoints as additional arguments to compare them using the same runner. Use trusted private fixtures and keep production snapshots out of source control and logs. The default fixture is generated in the runner.
