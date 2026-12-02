# Rust kernel migration

This crate implements command admission, influence payment planning, and part of the authoritative rules kernel described in the [migration plan](../../docs/rust-kernel-migration-plan.md). The parity runner compares the resident Rust engine against TypeScript.

The crate opens trusted schema-v1 checkpoints. It exposes privileged snapshot and decision-stamp operations. Admission returns an existing command receipt before checking the version and records the same stale-version rejection as TypeScript. A command outside the resident engine's coverage returns `needs-gameplay` and leaves the checkpoint untouched. The runner accepts application-generated IDs made of ASCII letters, digits and hyphens, with at least one hyphen.

Checkpoint data the offline port does not own yet stays in an ordered JSON tree. The hybrid server passes only the scalars needed for the current operation through Node-API. The parity executable exchanges privileged snapshots on stdin/stdout and is intended for local validation.

The library and parity executable forbid unsafe Rust. The optional addon uses Neon's safe Node-API interface for argument handling and registration.
Run `npm run lint:kernel:rust` to check the kernel, CLI, addon, and Rust tests; it fails on any warning (`-D warnings`). The npm addon build runs this check before compiling. The lint policy is in `Cargo.toml`:
- **Forbidden:** `unsafe` and `.unwrap()`, everywhere, tests included.
- **Denied:**
  - panicking paths: `expect`, `panic!`, `todo!`, `unimplemented!`, `unreachable!`, indexing and slicing, and string slicing;
  - `_` arms in a `match` over an enum;
  - integer division;
  - casts that can truncate, wrap or lose a sign;
  - `#[allow]`;
  - `dbg!` and printing.

  Translate an index as `get(..)` and propagate a missing value. Use `engine::helpers::at`/`at_mut` (`EngineError::Invariant`) for an index the code took from the same list. Use `helpers::length_i64` for a length stored as `i64`, and `if let` or `matches!` when one variant of a large enum matters.
- **Exceptions:** an unavoidable exception is a local `#[expect(lint, reason = "...")]`. The board-gated `resident_*` modules carry generated expectations in `lib.rs`, since they are retired in phase 2. Regenerate them with `node tools/kernel-parity/resident-expect.mjs` after a lint change.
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
- **Verification.** Every translated read-only method or module helper gets a dispatch arm in `engine/probe.rs` (and an entry in `METHODS`) and a spec in `tools/kernel-parity/shadow-probes.ts`. The shadow harness then runs it on the TypeScript after-state of sampled commands in both engines (`B5_KERNEL_SHADOW_PROBE_EVERY`, default every 10th per test file) and fails on any difference; the summary's non-trivial count shows whether the probes saw interesting answers at all. A state-changing method is a mutator probe (`mutates: true` in the spec, `mutate` in `probe.rs`): each language runs it on a copy of its engine, and the harness compares the results under the probe rule and the states left behind under the command state rule (record order included); it is non-trivial when the state changed. A Rust `Rejected` with TypeScript's thrown message counts as a match. Untranslated paths inside a mutator return `Unsupported`, as elsewhere. Rare branches need `B5_KERNEL_SHADOW_PROBE_EVERY=1` on the test files that reach them. Whole commands are verified by the structural mode of the harness (`B5_KERNEL_SHADOW_STRUCTURAL`, see `docs/kernel-shadow-harness.md`), which runs every command that starts in setup through `Engine::apply` and compares result, state and seat projections. For quicker iteration, `npm run build:kernel:rust:probe` builds the addon with the `probe` profile (`opt-level = 1`, incremental) into `target/probe/b5_kernel.node`; pass that path as `B5_KERNEL_SHADOW`. Release builds remain the reference for timing.

## Choose the server backend

Select the backend at server startup. All modes use the existing snapshot format.

- `typescript` is the default and executes all rules in TypeScript.
- `rust` is the hybrid mode. Rust classifies commands and plans influence payments. TypeScript executes the rules.
- `rust-resident` is experimental. Rust executes commands for supported normal matches. TypeScript handles sessions, projection, snapshots, and replay recording. A command outside Rust's current coverage returns an error without changing the match. Guided tutorials, practice created through the deck picker, and the mechanic lab require TypeScript. Players can acknowledge, submit a deck, and open independently. Before the match starts, players can replace an ordinary opened deck or one that mounted a Crusade pile. They can reopen with a fresh pile or choose an ordinary opening. Ordinary reopening preserves the retired pile references in saved checkpoints, matching TypeScript. Replacement also preserves the Gambler's starting influence and draw counters, Clark's starting unrest, and Sheridan's Sinclair ban after the original ambassador leaves.

On Windows x64, open a Visual Studio x64 Developer PowerShell with the Windows SDK and Rust available. From the repository root:

```powershell
npm run build:kernel:rust
$env:B5_RUST_KERNEL_ADDON = (Resolve-Path 'crates/b5-kernel/target/release/b5_kernel.node').Path
$env:B5_KERNEL_BACKEND = 'rust'
npm run dev:server
```

Set `B5_KERNEL_BACKEND=rust-resident` and run `npm run dev:server` to try the resident engine. The `npm run dev:server:rust` shortcut selects hybrid mode and defaults to loopback on port 8787. Rebuild the addon after changing Rust code or the ABI. Run `npm run dev:client` in a second terminal and open the URL Vite prints. Use separate `MATCH_DB_PATH`, `AUTH_DB_PATH` and `REPLAY_DB_PATH` values when running alongside another server.

To run the existing server checks with Rust admission enabled, set the same addon environment variable and run:

```powershell
npx vitest run --config tools/kernel-parity/live-server.config.ts apps/server/src/tutorial.test.ts apps/server/src/finish-game.test.ts apps/server/src/gateway.test.ts apps/server/src/multiplayer-lobby.test.ts apps/server/src/game-recording.test.ts
```

With the addon path set, the following command compares the TypeScript planner to native Rust and replays the same guided match through both startup configurations:

```powershell
$env:B5_KERNEL_BACKEND = 'typescript'
npx vitest run apps/server/src/kernel-backend.test.ts packages/engine-kernel/src/influence-payment.test.ts
```

## Run resident match parity offline

### Replay a TypeScript fixture

Existing TypeScript fixtures can call `captureFixture` after setup and pass its
`apply` callback to their command helper. Capture compares command receipts,
snapshots, seat visibility and projected events. Call `checkpoint()` after an
explicit reload or further fixture setup. Between checkpoints, the CLI and addon
keep the same native match open. Keep full-match scenarios for reaching those
positions through ordinary gameplay.

Set the trace path for one Vitest case and replay it with either native interface.
Trace files contain privileged snapshots, so keep them in an ignored local
validation directory.

```powershell
$env:B5_KERNEL_FIXTURE_TRACE = ".b5-experiments/eco02.fixture.json"
npx vitest run packages/rules-fixtures/src/core.test.ts -t ECO02
Remove-Item Env:B5_KERNEL_FIXTURE_TRACE
$env:B5_KERNEL_PARITY_DIAGNOSTICS = "1"
npx tsx tools/kernel-parity/resident-finish.ts crates/b5-kernel/target/release/kernel-parity.exe --fixture .b5-experiments/eco02.fixture.json
npx tsx tools/kernel-parity/resident-finish.ts --addon crates/b5-kernel/target/release/b5_kernel.node --fixture .b5-experiments/eco02.fixture.json
Remove-Item Env:B5_KERNEL_PARITY_DIAGNOSTICS
```

### Resident gameplay coverage

On a supported ordinary ambassador board, character attacks in Diplomacy or Intrigue conflicts exchange damage simultaneously. A later attack uses existing wounds to calculate both outgoing and return damage. Rust replays attacks, healing, and one direct-damage event in order across turns. It preserves each conflict's score and keeps the current turn's damage taken separate from wounds carried forward. The legacy event record omits the target, so mixed replays require the retained damage and combat records to identify that target uniquely. Special combat abilities and damage events targeting already neutralized characters remain outside this slice.

The migration harness can keep a match checkpoint resident in Rust. It can execute `acknowledge` before decks are submitted, `submitDeck` on a turn-zero board with only submitted cards, supported `selectOpening` selections before the final seat, and `finishGame` for supported saves. It covers command retries, checkpoint reload, and a public terminal summary.

Named commands such as `pass`, `build`, `declineConflict`, `sponsor`, `playEvent`, and `attack` resolve through the same resident choice handlers on supported boards. Successful commands keep their original arguments in the checkpoint.

Rust records `setPreference` during supported deck setup, declaration, action, sponsorship response, and Draw prompts. A preference change can automatically resolve the current optional prompt for the chooser. Rust rejects the command during a suspended damage or discard decision. Automated and manual seats can share the same round and resume from a save.

Plain zero-cost influence-gain events use the shared card rule amount. Rust records the source and operation ID, keeps the gain through Ready, and checks the saved operation against its event record when resuming.

Plain zero-cost actor power bonuses also use their shared card rule amount. Rust records the permanent power separately from influence, validates it when resuming, and keeps it through Ready. On the supported ambassador-only board, the victory check uses full power, gives standard and major-margin wins precedence over Babylon 5 wins, and leaves initiative based on influence rating.

On a supported peaceful table, Rust interprets the shared zero-cost Found ISA and Join ISA operations. Joining before the Alliance exists returns the TypeScript rejection. Rust reconstructs the founder and membership from the saved event plays and preserves them through Ready. Voting, expulsion, war between members, and the admission offer from a converted Event remain outside this slice.

The CLI and Node addon expose `reconstruction-visibility` for quiet checkpoints loaded into a resident match. It returns a seat's authorized card references and zone counts. It rejects active decisions and unknown recipients.

Their `seat-visibility` operation also accepts spectators and checkpoints with an active decision. It reports card references in checkpoint order, counts, and whether the recipient can see the pending decision. Hand, deck, and contingency inspection expose only current-page cards with matching private references and generations to the chooser.

The resident match offers `project-events` and `export-replay` for ordered event history. A seat's live history includes its own chooser-only events. Public and seat replay exports contain public events, while an audit export includes the full history. These resident operations are for trusted callers.

At open time the harness supplies the reference catalog and definition ID sort order needed for deck submission. Rust uses the shared behavior pack for Crusade validation. Physical instances follow submitted input order. The normalized deck list follows the reference runtime's order. Concession can finalize pending event records from their saved context and the catalog on the same handle.

Opening validation checks card ownership, selection count, primary types, and secondary ambassador species. While another seat is still choosing, Rust places the supported ambassador and the selected cards, shuffles that seat's remaining deck, and records the shuffle and new deck keys. Supported special openings include the zero-card Gambler with starting influence, the four-card G'Kar, and Home Faction selection for Lord Refa, Neroon, and William Morgan Clark, including Clark's starting unrest. Their setup parameters come from the shared rule pack. The four-card G'Kar and Minbari Home Faction Neroon can also continue into supported Diplomacy conflicts. Their printed abilities drive the contribution and initiative. Rust handles the rotation, settlement, ordinary Draw and Ready, and a second-turn influence build. A G'Kar trace also receives direct damage after joining the conflict and settles with his reduced ability. Lord Refa and William Morgan Clark can play the same basic rounds with their printed Marks intact. Conflict settlement retains each participant's Doom and Destiny totals. Clark's one-character Inner Circle excludes Presidential Coup from his legal sponsorship options, using the minimum in the shared rule pack. Personality replacements and advanced card interactions with their printed traits still need a port.

Both Captain Sheridan printings can open when the trusted harness supplies the full TypeScript catalog in insertion order and marks the load request with `completeCatalog: true`. The resident engine then records Sinclair's replacement and the catalog's Sinclair identity bans, or rejects Sheridan if Sinclair has already opened. Later openings honor the saved restriction. Partial catalog requests can continue to exercise the other supported slices. The live server supplies the complete catalog for a Sheridan opening and for matches with a saved Sinclair ban. Once a replacement deck opens, Rust retains the ban and validates it against that catalog.

The resident harness supports explicit and guided Crusade setup. Without `pileIds`, `selectOpening` records a chooser-only decision. A matching `submitChoice` from that seat can resume it after checkpoint reload, including revalidation of the saved options against the submitted deck. Rust checks the theme-specific keyword and both size limits, puts the enhancement in support, and shuffles the pile before the main deck. Later supported openings can resume from a checkpoint containing a mounted pile. On supported Action Round boards, a ready Crusade enhancement offers its native draw action. Rust rotates the host, rekeys the top pile card into its owner's hand, and records the source and private draw without changing the main deck. Ordinary Draw and Ready can follow, and the host can draw again in the next Action Round. Crusade-specific effects on other cards still need a port.

The final opening can start turn one when the engine can offer a basic conflict declaration or build a supported first Action Round prompt. Rust ranks initiative, performs forced declines, accepts declines and basic non-Military card declarations, and can resume the round from a checkpoint. For a supported basic board, Rust reveals all declared cards together, applies their ordinary initiation bookkeeping in declaration order, and offers the first Action Round options. This includes empty declaration rounds and starting boards whose first actions use ordinary sponsorship, build influence, the basic gain-influence event, or ambassador participation.

On supported conflict-free turn-one boards, the resident engine can pass, build influence with the sole ambassador, or use that ambassador to sponsor a plain fleet of the faction's race at its positive printed cost. Ordinary Multiple and Limited fleets enter support ready. The same entry path also handles plain same-race Multiple and Limited characters, including printed zero cost. A free sponsorship still rotates the ambassador and opens the response window, while the saved history tracks the entry without a payment receipt. The resident engine preserves payment, rotation, entry and sponsorship records and honors the Limited identity when quoting later actions. After sponsorship, each seat can continue through the empty contingency window, including after checkpoint reload. The round then resumes if the next seat has an actionable prompt.

When every seat passes on one of these boards, the resident engine advances through empty resolution into Draw. It handles voluntary private discards, the ordinary free draw, and purchases at three influence. Draws preserve deck order, rotate private references, and record payments and draws for restart. On supported boards, Rust restores readiness and applied influence, recalculates initiative, and keeps the original action and draw histories. Plain characters sponsored on turn one remain in support through Ready with their entry generation, sponsorship history, and beginning-of-turn Psi recorded. An ordinary promotion costs the printed amount plus one influence per existing Inner Circle character and rotates the chosen sponsor. When several sponsors are eligible, Rust opens a picker that can resume from a checkpoint. The promoted card keeps its entry generation. When two saved promotion events use the same printed name, Rust checks the sponsorship order, paid amount, and first recorded Inner Circle action to validate the history without changing the save format. The promotion survives retries, reload, Draw and the following Ready. A promoted character can build influence through its direct choice or the generic builder picker. The picker can resume from a checkpoint. Two eligible Inner Circle characters can each build in the same round when the seat can afford both payments. Rust links each rotation to the builder and its entry generation. The next Ready clears both rotations. On later conflict-free turns, ordinary same-race characters and fleets can enter support under an ambassador or a promoted character. Rust resumes the sponsor picker and empty response window from saved checkpoints, retains private hand references across the entry, and carries the new card through the following Ready. On supported conflict-free boards, a ready character with positive Leadership can lead an unled fleet of its faction. The action records the pairing and rotates the leader, and the legal options include a preview of the Military gain of the fleet. Rust can resume this pairing through Draw and the next Ready. Rust sponsors and attaches Agamemnon automatically with one eligible fleet. With several eligible fleets, the owner chooses the host before the sponsorship response window opens. Both the host choice and the response window resume from saved checkpoints. The shared enhancement rule supplies the fleet capacity. During conflict-free rounds, a second character can lead the fleet, and Ready can sustain either leader, both, or neither. On supported boards, Agamemnon can transfer at the start of Ready, before leadership sustain, and at the end of Ready. The owner can move it again or finish each window. Transfer choices resume from saved checkpoints, including between fleets with the same printed name. Existing leaders can sustain on the fleet Agamemnon leaves. In a supported two-seat printed Military conflict, a led fleet can support or oppose with one or two leaders. The fleet's Military includes each leader's Leadership. Each leader participates without contributing separately or rotating again. During supported Military conflicts, a ready character can lead a fleet before or after it commits. The preview shows the effect on available participation and current margins. On supported boards with simultaneous Diplomacy and Military conflicts, it also shows the character's lost Diplomacy capacity and attack opportunities. Sponsored characters can join the ordinary conflict, and Rust adds contributions from multiple characters in the same faction. Rust records ordinary reciprocal attack damage and can reload the discard of a neutralized supporting character. A leader who joins a committed fleet enters the same conflict without adding a second fleet commitment, and Rust preserves the order across reload and settlement. Rust preserves their commitments across reload and applies the conflict's printed reward margin. Ordinary led fleets can also exchange simultaneous damage in these conflicts while their factions are at peace. Damage changes the score before the printed margin is checked. A defeated fleet can neutralize each of its leaders, including an ambassador or a character in support or the Inner Circle. The fleet enters the discard pile, and a neutralized Inner Circle leader keeps its rotation and begins the following turn with zero Psi. If a fleet and its supporting-row leader enter the same discard pile during cleanup, the owner chooses their top-to-bottom order. Rust can resume that decision from the original command checkpoint, keeps both command receipts, and restores the retired lead when validating the saved combat history. The chooser can keep the pairing and leave the leader rotated, or release the fleet and ready the leader. Rust preserves the stopped action in saved history, supports automatic decline, and can carry the pairing through another turn.

Rust interprets a targetless, zero-cost shared rule that sets Babylon 5 influence to 20. At the end of Draw it awards Babylon 5 victory to an eligible sole power leader on a supported ambassador-only table. A tie advances to another turn. The parity suite starts with fresh decks and plays three turns to this victory using Fixture Babylon Rising, a synthetic card, with no concession or state edits. Another trace reaches turn four with tied power and no winner.

On a basic board with targetless Diplomacy or Intrigue conflicts and no eligible aftermaths, Rust settles the conflicts in printed priority order, runs automatic aftermath passes, and discards their source cards. Ordinary ambassadors can support or oppose using their printed ability when the next seat has an actionable prompt. Rust records the rotation, commitment, and ensuing legal options. At resolution it totals commitments and records who won, whether the reward threshold was met, and who contested the conflict. A supported board can reload, advance through Draw and Ready, and take part in a later conflict. Ready clears the per-turn participation history and readies the ambassadors. Resolved scores and recorded victories carry forward.

A third-turn replay builds influence after participating in an earlier conflict, reloads after the older native action records expire, and continues to Babylon 5 victory. On a supported conflict-free board, Rust interprets the shared Fixture Unbuild rule. It rejects the event when the player has no build to examine. With a recorded build, it leaves the build intact and records the event play, public outcome, and discard.

During simultaneous ordinary Diplomacy and Military conflicts, Rust can sponsor an ordinary fleet or promote a ready supporting character. Sponsorship retains the attached flagship and opens the ordinary response window. The newly sponsored fleet and promoted character can participate in eligible conflicts later in the round. Both actions preserve payments and receipts across reload and retry. A fleet sponsored while Agamemnon is already in play can become its host at the next Ready.

During these simultaneous conflicts, Fixture Windfall grants influence and Fixture Unbuild checks for an earlier build without reversing it. Event records retain both conflict IDs through settlement and Ready. The next Action Round prompt uses the resulting influence values in its previews. Founding or joining the ISA after a printed Military declaration preserves the declaration's original political context.

Rust interprets Fixture War Declaration on a supported peaceful table of three or more ordinary ambassadors from the same race at starting unrest. It offers the other factions in initiative order and revalidates the choice after reload. A valid declaration raises each faction's unrest once, creates war between every pair, and discards the event at zero influence cost. The event can also resolve during an active ordinary Diplomacy conflict, preserving its participation options and recording the conflict ID in the event history. A verified civil war can continue through Action, ordinary Draw choices, and Ready. The following Conflict Round allows declining or declaring a zero-cost Military war conflict against an eligible faction. The target prompt can reload, and selecting a target records the declaration. Rust can settle multiple faction-targeting wars in the same queue, including alongside ordinary Diplomacy and priority Intrigue conflicts. Each war uses the influence ratings and directed tension left by earlier conflicts. The resulting rewards, loss records, and tension changes resume through Draw, Ready, and the next declaration. Multiple ordinary fleets under the same controller can support or oppose it. Rust combines their contributions by seat and counts any leaders who joined them. When a resolved conflict has several fleets on the same side, Rust reconstructs retained leadership against the saved side totals and supporter count. The Action Round lists legal targets for ordinary fleet attacks. An uncontested win transfers one influence when the defender is above the floor, while a contested win records the victory and keeps both ratings. Both wins and defeats raise the defender's directed tension toward the initiator. Saved war history preserves those outcomes through Draw and Ready. An ordinary fleet can attack an enemy fleet already committed to that war. Both damage packets use pre-hit Military. Either or both fleets can be neutralized. A fleet neutralized in combat neutralizes its ordinary leader and is discarded in Draw. Damage to a surviving fleet changes the war score and persists across reload. Ready warns when ending an ordinary lead would neutralize its fleet. Sustaining keeps the fleet in play. Releasing the lead can neutralize the fleet without counting as a new hit, and Draw discards that fleet in the next Draw Round. Fixture Reunification can end a supported civil war in the Action Round. Previously declared wars still settle, using race-level tension after peace. The next Conflict Round stops offering new war declarations. A war between factions of different races retains each faction’s unrest. In a two-seat match, the event and the generated war declaration select the sole opponent automatically. The relation survives Ready and the subsequent war records race-level tension and influence rewards. A plain same-race location can be sponsored into the supporting row. A war can target it and capture it on victory, preserving its owner while transferring control and suppressing its text under a different race. A later Conflict Round offers the location under its new controller. Location attacks and opposition, surrender, and conflicts with playable aftermaths still need a port.

On a supported board, Rust can resolve one zero-cost character damage event against an ordinary ambassador, including after joining a Diplomacy or Intrigue conflict. It revalidates the source and targets after reload, applies the printed damage, and converts excess over the neutralization threshold to severe damage. A neutralized opponent still contests the conflict with zero strength. Reload preserves the conflict's neutralization records and damage-adjusted score. When an uncontested war settles on that board, the damage and revised ratings carry through Draw and Ready. Ready clears the turn's neutralization history. A still-neutralized ambassador contributes zero initiative abilities, and normal damage reduces the corresponding abilities and beginning-turn Psi. Rust can settle a single uncontested generated war per turn across successive turns. It revalidates the accumulated rewards, losses, and directed tension changes on reload. Natural Heal removes ordinary normal damage and can recover a neutralized ambassador after the turn of neutralization. The action rotates the ambassador and records recovery, while the saved beginning-turn Psi stays fixed for the current turn. A still-neutralized ambassador remains rotated through the next Ready. Broader recovery, repeated direct damage events, and reactions remain outside this slice.

For supported boards, Rust resolves Action Round prompts whose only option is Pass. This includes entry from Ready or the final conflict declaration, and prompts after participation, attacks, targeted damage, civil-war declarations, or the end of a sponsorship response window. Each pass consumes a decision ID and records the same public events and chance history as TypeScript. The original command can be retried after reload without repeating the passes.

Special fleet combat, modified character participation and specialized leadership effects, playable aftermaths, other victory routes, card-driven Draw and Ready effects, special sponsorship conditions, advanced declarations and reveals, and monitored settlement remain outside this slice.

Rust reads both the legacy seeded RNG and the private HMAC counter stream from the checkpoint. Earlier supported openings can be reloaded and continued with the same stream. The private RNG state stays in trusted snapshots. The experimental live bridge sends a checkpoint and its card definitions to the addon for each command and closes the native handle before publishing or saving the result.

From the repository root, build and test with Cargo. On Windows, use an x64 Visual Studio developer shell with the Windows SDK.

```powershell
npm run lint:kernel:rust
cargo test --locked --manifest-path crates/b5-kernel/Cargo.toml
cargo build --locked --release --manifest-path crates/b5-kernel/Cargo.toml
npx tsx tools/kernel-parity/admission.ts crates/b5-kernel/target/release/kernel-parity.exe
npx tsx tools/kernel-parity/resident-finish.ts crates/b5-kernel/target/release/kernel-parity.exe
```

On Unix, omit the `.exe` suffix. Pass saved TypeScript checkpoints as additional arguments to compare them using the same runner. Use trusted private fixtures and keep production snapshots out of source control and logs. The default fixture is generated in the runner.

To exercise the same resident command through the Node-API addon, build it with `npm run build:kernel:rust` and run:

```powershell
npx tsx tools/kernel-parity/resident-finish.ts --addon crates/b5-kernel/target/release/b5_kernel.node
```

The offline native API keeps separate matches under explicit handles until they are closed. It crosses the language boundary with full state only when opening or exporting a checkpoint. Commands use the handle and a small request. Only trusted tooling should load the addon API that can read full snapshots and receipts.
