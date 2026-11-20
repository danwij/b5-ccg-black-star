# Shared card rules format

[`src/card-rules.v1.json`](src/card-rules.v1.json) is the source of truth for card behavior definitions. The TypeScript registry loads it directly, and the Rust kernel crate reads the same file. Edit definitions in the pack and keep existing behavior IDs stable for saved games and replays.

Version 1 contains an ordered `behaviors` array, a map of legacy `aliases` to canonical IDs, and reviewed card search and printing lists. Definitions use the `Behavior` and `EffectOp` fields declared in `src/index.ts`. Optional fields can be omitted. Array order, explicit nulls, and false and zero values can affect execution. An alias points to one canonical definition and cannot point to another alias.

TypeScript checks the version and registry on load. The pack test compiles the JSON as a typed literal so it also checks nested operation tags, parameters, and required fields. Rust validates the version and registry and preserves the operation payloads for its interpreters.

The engines define when and how an operation runs. TypeScript still supplies the existing effect handlers and resolves parameterized references such as printed-cost overrides and copied text. Rust can load and index the shared definitions today. Its execution of card operations is a separate migration milestone.

Run the focused format checks from the repository root:

```powershell
npx vitest run packages/card-behaviors/src/rule-pack.test.ts
cargo test --locked --manifest-path crates/b5-kernel/Cargo.toml
```
