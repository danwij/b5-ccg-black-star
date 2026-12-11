# Rust kernel migration

This crate is the Rust rules engine. The server runs it as a child process, `engine-service` (`src/bin/engine-service.rs`): matches stay resident there, and the Node server exchanges size-prefixed JSON with it (`apps/server/src/rust-process-authority.ts`). `match_host.rs` holds the open matches and the registered catalogs.

The crate forbids unsafe Rust.
Run `npm run lint:kernel:rust` to check the kernel, its binaries and Rust tests; it fails on any warning (`-D warnings`). `npm run build:kernel:rust` runs this check before building `engine-service`. The lint policy is in `Cargo.toml`:
- **Forbidden:** `unsafe` and `.unwrap()`, everywhere, tests included.
- **Denied:**
  - panicking paths: `expect`, `panic!`, `todo!`, `unimplemented!`, `unreachable!`, indexing and slicing, and string slicing;
  - `_` arms in a `match` over an enum;
  - integer division;
  - casts that can truncate, wrap or lose a sign;
  - `#[allow]`;
  - `dbg!` and printing.

  Translate an index as `get(..)` and propagate a missing value. Use `engine::helpers::at`/`at_mut` (`EngineError::Invariant`) for an index the code took from the same list. Use `helpers::length_i64` for a length stored as `i64`, and `if let` or `matches!` when one variant of a large enum matters.
- **Exceptions:** an unavoidable exception is a local `#[expect(lint, reason = "...")]`.
- **Tests:** `clippy.toml` lets tests use `expect`, indexing and panics.
- **Not denied:** `float_cmp`, because the port keeps JavaScript's exact `f64` equality, and `cast_precision_loss`, because `i64` to `f64` mirrors JavaScript numbers.

## Typed match state

`src/model` holds the typed match state for the structural port (phase 1 step 3 of [`RUST_PORT_COMPLETION_PLAN.md`](../../RUST_PORT_COMPLETION_PLAN.md)). `model/generated.rs` is generated from the TypeScript `MatchState` type; do not edit it:

```sh
node tools/kernel-parity/rust-model.mjs           # regenerate
node tools/kernel-parity/rust-model.mjs --check   # fail if stale (also run by tools/kernel-parity/shadow.test.ts)
```

- Records (`Record<…>`, index signatures) are `JsRecord<V>`: insertion-ordered, and refusing array-index keys on load and on insert, because JavaScript would enumerate those first. Struct-like objects are structs with `deny_unknown_fields`: a field the types do not declare fails to load instead of disappearing.
- Optional fields keep missing and `null` apart; the table in `model/mod.rs` gives the mapping.
- `number` is `i64` where the number census of a full shadow run (`tools/kernel-parity/generated/number-kinds.json`) saw only safe integers at every position the field occupies, and `JsNumber` otherwise. `JsNumber` is an `f64` that writes integral values exactly as `JSON.stringify` does.
- String literal unions are enums. Object unions with a literal-valued property (for example `kind`) are internally tagged enums; other unions are untagged.
- `unknown` positions, including the `resume` payloads, stay `serde_json::Value` until their flows are typed.
- Where the engine stores more than a type declares, `tools/kernel-parity/ts-types.mjs` substitutes a wider type (the engine's `ChoiceOption` is read as the rules-api `ChoiceOption`) and `rust-model.mjs` lists undeclared fields with the reason for each. `FRAME_SPREADS` there covers the continuations built as `{...root}` from the command frame being replayed (discard, guarded-discard and continuity-rule-choice continuations), which carry the replayed frame's fields. Both generators fail when an entry goes stale.

`model/js.rs` (public as `b5_kernel::model::js`) holds the JavaScript semantics the port must reproduce, one definition each: `Number.prototype.toString` (shortest digits, closest to the exact value, ties to even), `JSON.stringify`, `canonicalString` and the FNV-1a `contentHash` of `@b5/rules-api`, `Math.floor`/`ceil`/`trunc`/`round`/`sign`, `Math.max`/`min` with NaN and signed zero (unlike `f64::max`), `%`, `ToInt32`/`ToUint32`/`Math.imul`, UTF-16 string order and the array-index key test. `model/js-vectors.json` holds golden vectors computed by Node; regenerate with `npx tsx tools/kernel-parity/js-vectors.mjs` (its `--check` runs in `shadow.test.ts`). `serde_json` is built with `float_roundtrip`, because its default float parser can read a JavaScript-written number one unit in the last place off.

`model-round-trip <file>...` loads checkpoints, or the states in shadow-harness case files, into the model and checks that they export unchanged (ignoring key order):

```sh
cargo run --release --bin model-round-trip -- .b5-experiments/<run>/cases/*.json
```

## Method packets

Translators work from method packets rather than `engine.ts`, whose lines pack many statements (phase 1 step 5 of the plan). Generate them into the ignored `tools/kernel-parity/out/method-packets/`:

```sh
node tools/kernel-parity/method-packets.mjs [--out <directory>] [--only <method>,<method>]
```

- `methods/<name>.ts`: the method formatted one statement per line by the TypeScript printer, with a header giving its source lines and size, the Rust name and `// ts:` locator, its coverage (commands, flows, pilot membership and translation rank from `docs/generated/rust-port-coverage.json`), the signatures of the engine methods it calls, its callers, and the engine fields, `this.state` fields (marking writes), `engine.ts` helpers and imports it uses.
- `methods/<name>/<flow>.ts`: for flow dispatchers (methods with at least 10 top-level `if (….flow === "…")` branches; today only `resolveOptionNative`, 271 branches), one packet per branch with its callees and the number of shadowed commands that answered that flow. Branches run in source order and the statements between them still apply, so the method packet stays the reference.
- `index.md`: every method with size, coverage, rank and call counts. `pilot.md`: the pilot's methods with callees before callers, methods that call each other grouped.

The reference source is read, never changed. Packets name the `engine.ts` SHA-256 they were generated from.

## Structural engine conventions

`src/engine/` is the structural port of the TypeScript `Engine` (phase 1 step 6 of the plan), translated method by method from the method packets. These conventions hold for every translated method. `Engine::apply` (`engine/command.rs`) runs a whole command: today every command that starts in setup, including the opening selection that starts the match, matches TypeScript unless it reaches a rare guarded card. In gameplay, the pass answer to the Action Round prompt is translated, with the next seat's options (including participation offers for initiated conflicts, `engine/participation.rs` and `engine/strength.rs`) and the round end up to the first discard prompt when no conflict is in play. A pass that starts conflict resolution stops at the first untranslated step, at the latest `scoreConflict`. Card and war conflict declarations, their target answers and the reveal are translated (`engine/declare_card.rs`, `declare_admission.rs`, `conflict_initiation.rs`). Other answers and flows return `Unsupported`. The end of the Draw round runs the victory check (`engine/victory.rs`), the end-of-turn expiries (`engine/turn_end.rs`) and the Ready Round (`engine/ready.rs`) to the next declaration, with sustain choices, flagship transfers, Ready healing and card duties guarded.

- **Naming.** A method keeps its TypeScript name in snake_case and has a `// ts: Engine.<name>` line directly above it. Module-level TypeScript helpers go in `engine/helpers.rs` with `// ts: <name> (<file>)`.
- **State references.** Read-only methods borrow (`&CardInstance`, `&FactionState`) from the state. Methods that change state take typed IDs and look the object up when they need it, because a borrowed card and a mutable state cannot coexist; where TypeScript deliberately keeps a detached copy, Rust clones it.
- **Numbers.** Model fields are `i64` where the census saw only safe integers and `JsNumber` (an `f64`) otherwise. Arithmetic follows JavaScript through `model::js` (`max`/`min` with NaN, `round`, `%`, `to_int32`); an `i64` compared with a `JsNumber` converts to `f64`, which is exact below 2^53.
- **JavaScript truthiness** is spelled out: `js::truthy_str` for optional strings (an empty string is falsy), `js::truthy_number`, and `!x.flag.unwrap_or(false)` for optional booleans. `(list ?? [])` is `.iter().flatten()` over the `Option<Vec<_>>`.
- **Order.** Records are `JsRecord`s in insertion order: assigning an existing key keeps its position, and `delete` is `shift_remove`, which keeps the order of the rest as JavaScript does. Filters and maps keep order; sorts use stable `sort_by` with the TypeScript comparator, and default string sorts use `js::compare_utf16`. `localeCompare` is `js::locale_compare`, the ICU root collation for printable ASCII (checked against 601 Node pairs in `js-vectors.json`); it answers `None` outside printable ASCII, and the caller returns `Unsupported`.
- **Object literals and integer writes.** A TypeScript object literal assigned into the state is built with `json!` and converted by `helpers::literal`, so field names and optional fields follow the model's serde rules; a value it cannot represent is `EngineError::Unrepresentable`. A computed number written into an `i64` field goes through `helpers::safe_integer`, which refuses fractions, NaN and unsafe magnitudes the same way.
- **Randomness.** `engine/random.rs` reproduces `randomFloat` and `randomShuffle`: the legacy LCG `(imul(1664525, s) + 1013904223) >>> 0`, or the HMAC-SHA256 counter stream (domain `b5/game-random/v1\0`), each draw appended to `randomLog` as `label:word`; shuffles are Fisher–Yates from the end with `j = floor(float * (i + 1))`.
- **Rejection.** A TypeScript `throw new Error(message)` is `EngineError::Rejected(message)` (`engine/error.rs`), propagated with `?`. A path the port has not translated yet returns `EngineError::Unsupported("<name>")` rather than guessing; the harness counts it apart from divergences, and commands that reach it are left to TypeScript. `apply` turns a `Rejected` into a failure receipt with code `illegal` and restores the checkpoint, as TypeScript's `catch` does; methods that return `{code, message} | null` return `EngineResult<Option<CommandError>>`. `apply`'s four control-flow exceptions (`RuleCommandPaused`, `RuleCommandSettled`, `MonitoredCommandWarning`, `PaymentApplicationRefused`) arise only in gameplay flows and become variants of the same error type when the gameplay spine reaches them. `Unsupported` propagates out of `apply` unchanged: the command has no structural answer.
- **Exact no-op guards.** A callee on the command path that is not translated yet (most of `pump`'s prompts and the reconciles around `dispatch`) is translated as a guard: the conditions under which TypeScript provably does nothing, checked on the typed state, and `Unsupported` otherwise. A guard may be stricter than TypeScript, which costs coverage, never correctness; it may never be looser. The setup effect probe (`.b5-experiments/step6-effect-probe`) recorded which callees change a setup state, and none of the guarded ones do.
- **Command context.** The engine's instance fields beyond `state` (the 68 scoped fields such as `effectApplication`) live in `Engine::context`, a `CommandContext` (`engine/mod.rs`) whose fields keep their TypeScript names in snake case and are added with the first method that reads them. They are empty between commands, so a probe on a snapshot sees what TypeScript sees there; `apply` clears the command-scoped ones on every exit path, as TypeScript's `finally` does. A field set for the duration of a call (such as `discardBatch`) has a closure helper (`with_discard_batch`) that clears it again whatever the closure returns.
- **Unions.** Untagged unions of objects that share a required literal property get a generated accessor for it (`EffectOp::op()`), so TypeScript's `op.op === "…"` compares the accessor and never names a numbered variant.
- **What-if engines** are clones of `Engine`; the typed content (`engine/content.rs`: the catalog and the rule-pack registry) is shared behind an `Arc`.
- **Module context.** TypeScript helpers that read context kept per state in module-level maps (the effect recipient of `withEffectRecipient`, the recursion guards `resolvingCopies` and `virtualHostReads`) are methods of `engine::blanking::Reader`, which carries that context explicitly: the recipient by value, the guards shared by every reader of one query. Object identity (`effectRecipient(state) !== card`) is pointer equality on references into the state. Strict `null`/`undefined` distinctions are spelled out (for example `HostKey` for `attachedTo === hostId`).
- **Read-scope caches.** `withProjectionStatCache`, `scopedCardBehavior` and the other TypeScript read-scope caches only memoize within one read, so translations compute directly; caching returns only if measurement asks for it.
- **Planning deadlines.** `checkPlanningDeadline()` bounds agent planning time in TypeScript sandboxes and is not part of authoritative rules, so translations omit it.
- **Seat projection and computer seats.** `Engine::project(seat)` (`engine/projection.rs`, helpers in `engine/proj_*.rs`) is TypeScript's `project`: the seat observation as JSON, with untranslated option previews guarded. `src/agent.rs` holds the controllers that read only that observation (`LegalPassAgent`, `LegalRandomAgent`, `ScriptedController`, the monitored-deal replies) and `run_seat_agents`, the trusted scheduler. Both are probed (`project`, `projectEvents`) and run by the case harness (`view.<seat>`, the `agent` op). Shadow-run them with `--config tools/cases/vitest.config.ts` so the TypeScript reference is this checkout's own sources, not the main checkout behind `node_modules`.
- **Verification.** Commands, seat views and computer-seat agents are verified by the engine case harness (`tests/cases.rs`, the case files in `packages/rules-fixtures/cases`) and, end to end, by `apps/server/src/rust-process-parity.test.ts` against the TypeScript engine. The command-by-command shadow harness ran through the Node add-on, which was removed with it; `engine/probe.rs` and `tools/kernel-parity/shadow-probes.ts` remain for the case harness and `shadow.test.ts`. Release builds are the reference for timing.

## Choose the server backend

Select the backend at server startup with `B5_KERNEL_BACKEND`. Both use the existing snapshot format.

- `rust-process` is the default. Matches run in the `engine-service` child process; set `B5_RUST_ENGINE_SERVICE` to its absolute path. Match setup, guided tutorials, the mechanic lab, visual placement and planning-state capture stay in TypeScript, and a command the server applies synchronously runs in TypeScript (see the `shortcut:` comment in `rust-process-authority.ts`).
- `typescript` executes all rules in TypeScript.

From the repository root:

```powershell
npm run build:kernel:rust
$env:B5_RUST_ENGINE_SERVICE = (Resolve-Path 'crates/b5-kernel/target/release/engine-service.exe').Path
npm run dev:server
```

The Docker image builds the binary and sets `B5_RUST_ENGINE_SERVICE`. `docker build --target engine-parity --progress=plain .` plays three games through `rust-process` and TypeScript on the Linux build and fails on any difference.
