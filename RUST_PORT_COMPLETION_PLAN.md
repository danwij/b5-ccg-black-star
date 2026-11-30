# Rust port completion plan

Written 2026-11-23 and amended the same day after a review. This plan covers the remaining work on the Rust kernel port. It keeps the goals, ownership split, and rollout gates from [`docs/rust-kernel-migration-plan.md`](docs/rust-kernel-migration-plan.md) (Milestones A–G). It replaces that document's section 7 workflow, "Workflow for the remaining Rust port", which ports one supported board at a time.

## What the review changed (2026-11-23)

The strategy stands: translate the TypeScript interpreter structurally over typed state, and measure progress by differential comparison against the fixture suite. The review instrumented a 1-in-12 sample of the fixture files (see the appendix) and changed how the port is verified and ordered.

| Earlier plan | Amended plan | Why |
| --- | --- | --- |
| Capture a hash-only trace corpus to disk, then replay it offline. After the first non-match, the rest of a trace is unverified. | Compare in-process while the fixture suite runs. After a non-match, reload Rust from the TypeScript state, so every command is verified on its own. | 29% of sampled commands need a full checkpoint of about 72 KB, which is about 3 GB uncompressed for the top-level fixtures alone. A hash-only report cannot show the differing field. |
| Hash key-sorted snapshots. | Compare struct fields in any order, but record entries and arrays in order. | The insertion order of records is behavior: `Object.values(this.state.instances)` is iterated 687 times in `engine.ts`. Sorting keys hides a wrong order. |
| Typed structs must reproduce every checkpoint byte for byte. | Typed structs must reproduce every checkpoint under the comparison above. | Objects of one type serialize their keys in conflicting orders (175 key pairs on card instances, 382 on conflicts), so no fixed field order can be byte-identical. |
| Partition by a static call graph and translate bottom-up. | Order the work by the methods each command was measured to execute. | A typical gameplay command executes about 470 engine methods. Leaf units have no command-level signal, so they need their own check. |
| Parallel streams start as soon as the typed state exists. | One stream first translates the match setup as a pilot and fixes the translation conventions. | The TypeScript relies on shared mutable references, thrown rejections and scoped fields throughout. Streams that choose different Rust equivalents cause rework. |
| Seat projections, legal menus and cost quotes wait for phase 4. | Compare the full `project()` output for every seat from the start. | The migration plan says not to postpone projections needed to validate a slice, and they exercise the derived-stat code on every state. |
| The headline metric is fixture commands matched out of the total. | The headline metric counts gameplay commands. Setup commands are reported separately. | 76% of sampled commands are the repeated match setup (acknowledge, submit deck, select opening). |

The overall time estimate in section 5 is unchanged. Phase 1 grows from 3–4 days to 5–7 because the pilot moves into it from phase 2. The amendments bring the first usable signal earlier and remove the trace-corpus tooling; they do not shorten the translation itself.

## Resume point (updated 2026-11-25, phase 1 complete)

**Where we are:** phases 0 and 1 are complete. Step 6, the pilot, passed its exit gate on 2026-11-25: every setup command that stays in setup matches on the structural engine, projections included (results under "Step 6 status" below). Before it, the shadow harness runs the full fixture suite against the Rust addon; the baseline coverage report and method map are published in [`docs/generated/rust-port-coverage.md`](docs/generated/rust-port-coverage.md); the typed Rust state model is generated from the TypeScript types (`crates/b5-kernel/src/model`); the round-trip gate passes for every engine-produced state the suite loads; method packets can be generated for every engine method; and the structural engine (`crates/b5-kernel/src/engine`) has its first translated methods, checked by query probes. Harness usage and design are in [`docs/kernel-shadow-harness.md`](docs/kernel-shadow-harness.md); the model and the JavaScript helpers are described in the crate README.

**Step 1 (committed as `b1a34183`):** the harness (`tools/kernel-parity/shadow.setup.ts`, `shadow-compare.ts`, `shadow-case.ts`, `shadow-summary.mjs`, `shadow.test.ts`), the record-path generator (`record-paths.mjs`, 314 record positions and 37 recursive aliases from the TypeScript types), and the `register-catalog` / `find-catalog` addon operations. Verified on Windows with clippy, `cargo test --features node` (135 tests), the addon build and the harness tests. The first full run (`.b5-experiments/shadow-20261124/full`) detected every one of 2,169,935 injected mismatches. It found:

- 126 divergences, all from tests that replace engine methods. Such commands are now classified `ts-stubbed` and left out of the headline.
- Restrictions in the existing Rust admission code that TypeScript does not have. `unsupported command ID` (3,587 commands): `lib.rs` `admit` accepts only IDs made of ASCII letters, digits and `-`, while fixtures use forms such as `participation-fixed-leadership:leadership`. `command names a different match` (348): `resident_finish.rs` checks `matchId`, which the TypeScript engine does not. `expectedVersion: -1` (2): Rust parses the version as `u64`, while TypeScript replays the receipt or answers `stale-version`. **The translated `apply` wrapper in the pilot must follow TypeScript on all three.**
- Tests with wall-clock budgets (planner deadlines, own timeouts) can fail under the harness and pass without it: 17 in that run, 1 in the next. All pass unshadowed.

**Step 2 (committed as `596bae78`):**

- The harness records each shadowed command's method footprint (every `Engine.prototype` method it entered) and effect ops, plus methods fixtures call outside `apply`, with SHA-256 provenance of the addon and `engine.ts`. `tools/kernel-parity/coverage-report.mjs` turns a run into the report; `shadow.test.ts` (9 tests) covers it on synthetic data.
- **Baseline run** (`.b5-experiments/shadow-20261124/full-footprints`, commit `b1a34183` plus the uncommitted step 2 harness, 977 files, 491,319 shadowed commands, 36 minutes): setup 231,804 / 232,018 match, start 44,544 / 44,937, **gameplay 92,572 / 211,823 (43.7%)**, with 2,541 `ts-stubbed` gameplay commands excluded. Non-matching gameplay commands are 115,315 `needs-gameplay` and 3,936 `rust-error` (the admission gaps above); 0 `diverged`, 0 panics. 5,590 of 42,597 tests match on every command. All 2,168,447 injection trials were detected. One test (`tune-computer-weights`) hit its own 60-second timeout under the harness.
- **Method map:** 2,507 engine methods, 3,683k characters. 2,414 run inside commands; 74 only outside `apply` (projections and queries tests call directly); 19 (11k characters) never run. 18,892 distinct gameplay footprints.
- **Pilot scope differs from the estimate in size, not count.** Setup commands before the match starts execute 142 methods (estimate: about 130), but 345k characters, 9.4% of method source. `resolveOptionNative` alone is 180k characters, about 5% of the engine, and 44,878 setup commands enter it. The pilot should translate only the branches setup reaches and leave the rest as an explicit `needs-gameplay` fallback, rather than port the whole method. Footprints count a method as soon as it is entered, so they overstate the logic needed; branch-level coverage of `resolveOptionNative` would size this properly.
- **Translation order:** with the pilot translated, 37.4% of gameplay and match-start commands are unlocked. The greedy order then reaches 65% at 30% of method source, 77% at 50% and 89% at 80%; engine.ts source order stays near 37% until 80%. The full order is in the JSON.

**Step 3 (committed as `ac6172c9`):**

- `tools/kernel-parity/rust-model.mjs` generates `crates/b5-kernel/src/model/generated.rs` (803 types: 659 structs, 130 string-literal enums, 12 internally tagged and 2 untagged unions; about 15k lines) from `MatchState`. It shares the TypeScript program, the record rule and the type substitutions with `record-paths.mjs` through `tools/kernel-parity/ts-types.mjs`. `--check` runs in `shadow.test.ts` (10 tests).
- Hand-written support in `model/mod.rs` and `model/js.rs`: the missing/`null` field helpers and `JsNumber`, which writes integral values like `JSON.stringify`. Records are `IndexMap` (new direct dependency `indexmap` 2.14.2, already locked through `serde_json`). Structs use `deny_unknown_fields`, so an undeclared field fails to load rather than vanishing. `resume` payloads and other `unknown` positions stay `Value`.
- **The TypeScript types are narrower than the stored state in three places**, found by loading real states:
  - Pending choices hold the rules-api `ChoiceOption` with its preview fields, but the engine's `ChoiceOption` type declares five fields. Both generators now read the engine type as the rules-api one (a substitution table in `ts-types.mjs`). This added 228 record positions inside options to `record-paths.json` (314 → 542), so earlier harness runs compared those records as structs, ignoring their order.
  - `contextualControl` previews carry `grantId` (spread from the engine's internal `Plan`), and the `conscript-entry` prompt's options carry `generation`. Neither is declared; `rust-model.mjs` lists them with reasons in `UNDECLARED_FIELDS`.
  - The reference sources are unchanged. Each table fails generation when its entry goes stale.
- **Verified:** clippy and rustfmt report nothing in the new code; `cargo test --features node` passes 140 tests (5 new). `model-round-trip` (new binary) loaded all 1,792 states in the shadow runs' case files (load and expected states) into the model, and every one exported equal to the original, ignoring key order. Case files hold one command per failure group, so this is a sample, not every state the suite loads.

**Step 4 (committed as `b2d65229`):**

- **JavaScript semantics in Rust** (`b5_kernel::model::js`), one definition each, checked against golden vectors that Node computes (`tools/kernel-parity/js-vectors.mjs` writes `model/js-vectors.json`: 552 unary and 376 binary number cases, string escaping, default sort order, array-index keys, and 15 `canonicalString`/`contentHash` values). The helpers cover `Number.prototype.toString`, `JSON.stringify`, `canonicalString`, the FNV-1a `contentHash`, `Math.floor`/`ceil`/`trunc`/`round`/`sign`/`max`/`min`, `%`, `ToInt32`/`ToUint32`/`imul`, UTF-16 string comparison and the array-index key test. The vectors caught three real differences, all fixed:
  - serde_json's default float parser reads some JavaScript-written numbers one unit in the last place off. The crate now builds serde_json with `float_roundtrip` (no new crate).
  - Rust's shortest float digits break ties upward; ECMAScript takes the candidate closest to the exact value, ties to even (`-1897895182482898.2`, not `.3`). `number_to_string` now applies the ECMAScript rule with an exact comparison.
  - Integral numbers above 2^53 print in JavaScript as shortest digits padded with zeros (`123456789012345680000`), not the exact binary value; `JsNumber` now writes them that way.
- **Records** are `JsRecord<V>`, which refuses array-index keys on load and on insert, because JavaScript enumerates those first whatever the insertion order.
- **The gate:** the addon has a `model-round-trip` operation, and the harness sends every state it loads into Rust through it, comparing the export under the full rule including record order. A loaded state is in `test-edited` lineage once its test has changed the engine's state outside `apply` or used a replaced engine method; failures there are reported but only `engine`-lineage failures fail the gate. The summary also fails on array-index object keys outside an allowlist.
- **What the first gate run found** (`.b5-experiments/shadow-20261124/gate-census`, 164,666 loaded states, 69 failures):
  - Engine-produced: continuations built as `{...root}` from the replayed command frame carry that frame's fields (a guarded-discard continuation built while replaying a discard continuation holds `batch`, `batchKey`, …). `rust-model.mjs` now has a `FRAME_SPREADS` rule: the discard, guarded-discard and continuity-rule-choice continuations take the fields of all four replayable frames (adding damage) as optional fields.
  - Test-built: fixtures push attack records with `attackerId` (`as any`), and partial instances, conflicts, policies and event plays. These are `test-edited` lineage.
  - Array-index keys: the `policy-action` resume keys `selections` by `String(index)` (up to 61 keys). JavaScript enumerates them numerically, which here equals insertion order. It is allowlisted with that reason; **when the flow is typed, the port must build it as an index-ordered map.**
- **Per-field number types:** the harness records a census of every number in every loaded and produced state by position. `tools/kernel-parity/number-kinds.mjs` merges a full run into `generated/number-kinds.json` (4,317 positions: 4,314 only safe integers, 3 sometimes fractional, each rarely: `pending.options[].participationStrength` once in 8,653, and two action-preview opposition capacities). `rust-model.mjs` makes a number field `i64` only where every position it occupies held safe integers: 470 fields are `i64`; `JsNumber` stays for the 3 fractional positions, 492 fields seen at only some of their positions, and 234 never seen.
- **Baseline run** (`.b5-experiments/shadow-20261124/gate-baseline`, 977 files, 491,322 shadowed commands, 39 minutes, with the `i64` model and the 542-entry record list): gameplay parity unchanged at 92,572 / 211,823 (43.7%), 0 divergences, 0 panics; all 2,168,447 injection trials detected. **Gate: all 53,884 engine-lineage loaded states round-trip; 110,771 of 110,782 test-edited ones do**, and the 11 that fail are the test-built objects above. Only the allowlisted array-index keys occur. One test (`tune-computer-weights`) hit its own timeout under the harness.
- **Verified:** clippy and rustfmt report nothing in the new code; `cargo test --features node` passes 144 tests; `shadow.test.ts` passes 13 (including the `--check` of the record paths, the Rust model and the golden vectors).
- **Not covered:** `String.prototype.localeCompare` (ICU collation) has no Rust equivalent yet; the deck catalog order still comes from TypeScript. The PRNG vectors of Milestone B belong with the random translation. Two thirds of loaded states are in test-edited lineage, so the strict gate covers 53,884 states; their own test-built fields are the only failures. `JsNumber` writes non-integral values in Rust's exponent spelling through serde (same value); `js::stringify` gives the exact JavaScript text where it matters.

**Step 5 (committed as `ce47160f`):**

- `tools/kernel-parity/method-packets.mjs` writes packets for all 2,511 engine methods into the ignored `tools/kernel-parity/out/method-packets/` in about 3 seconds. Each holds the method formatted one statement per line by the TypeScript printer (no new dependency), its source lines and size, the Rust name and `// ts:` locator, its coverage from the step 2 report, the signatures of the engine methods it calls, its callers, and the engine fields, `this.state` fields (writes marked), helpers and imports it uses. `index.md` lists every method; `pilot.md` orders the pilot's 142 methods with callees before callers. Usage is in the crate README; `shadow.test.ts` covers it (14 tests).
- **Flow dispatchers get branch packets.** `resolveOptionNative` is a dispatcher of 271 top-level `if (pending.resume.flow === "…")` branches, which hold 148,409 of its 180,188 characters; the rest is a shared preamble and checks between branches. Each branch has its own packet with its callees and how many shadowed commands answered that flow. This gives step 6 a way to translate only the branches setup reaches.
- **The pilot cannot be translated strictly bottom-up.** `pilot.md` has 130 groups. Two small groups call each other (`behavior`, `calculateCardBehavior`, `chrysalisWaiver`; and `discardService`, `makeInstance`, `moveZone`, `reconcileOngoingPromotions`, `settleDiscardBatch`). The last group is the command spine (`dispatch`, `executeCommandBody`, `pump`, `resolveOption`, `resolveOptionNative`, `submitChoice`, `finishCorporationRefusal`, 201,239 characters), so the pilot has to cut into that cycle.
- **Open for step 6:** footprints say that setup commands enter `resolveOptionNative` (44,878 of them), not which branches they take. Before translating, add a probe that records the flow of each `resolveOptionNative` call during setup commands, so the pilot translates exactly those branches and leaves the rest as an explicit `needs-gameplay` fallback.

**Step 6 status (2026-11-24; part 1 committed as `3bd51dce`, part 2 as `5bc5b172`, part 3 as `7f4b97bd`, then `2c6c1457`, `a3b432d0`, `f6ebcacb` and `71eabeb9`; the bookkeeping, Shadow War and command-path work that completes it is not committed yet):**

- **Branch probe** (`.b5-experiments/step6-branch-probe`, full suite): setup commands never enter `resolveOptionNative`. All 92,323 acknowledge, 92,316 deck-submission, 47,274 non-final opening-selection and 100 preference commands skip it; only 4 `crusade-pile` choices in 2 files enter it. The 44,878 entries step 2 counted were the match-starting commands (step 2's per-method counts include start in setup), which enter through the `declare` flow (91,961 calls) and `response` (22). So the pilot needs none of `resolveOptionNative`. Its core is the command path (`apply`, `executeCommandBody`, `dispatch`, `pump`) and the reconcile chain every command runs, about 165k characters of TypeScript in `pilot.md` order, plus non-Engine helpers (`commandAdmission`, `cloneCommandCheckpoint`, `receiptEvents`, `reconcileRestrictedInfluence`, `effectiveCatalogDefinition` and the copied-definition rules, `scopedCardBehavior`, `getBehavior` including its synthesized `copied-text:` IDs).
- **Typed content.** The model generator now also has `CardDefinition` and `Behavior` as roots (1,879 types). Every rule-pack behavior (1,894) and generated catalog definition (1,729) round-trips in unit tests, and `model-round-trip` reads harness catalogs: all 1,080,130 definitions in the baseline run's 587 catalogs round-trip.
- **Number rule relaxed.** A number field is now `i64` when the census saw it and saw only safe integers; positions it never saw are the same TypeScript field and take that kind. 962 fields are `i64` (was 470; `CardInstance` went from 45 `JsNumber` fields to 12). An unseen position holds no value in any loaded state, so the suite's gate result stands; every stored case state and run catalog still round-trips, and the next full run confirms it.
- **Engine skeleton and query probes.** `crates/b5-kernel/src/engine` holds `Engine` (the typed state), `queries.rs` with the first seven translated leaves (`name`, `inPlay`, `bluffRevealBanned`, `politicalRace`, `activeIsaMembers`, `entryPolicies`, `permanentElder`), `helpers.rs` (`activeFactions`), and `probe.rs`. The addon's `probe-methods` and `probe` operations run them on a session's state; `tools/kernel-parity/shadow-probes.ts` generates arguments; the harness probes every 10th matched command per test file and the summary fails on any difference. A four-file run made 12,972 probe calls, all equal, and detected every injected probe mismatch. Conventions are in the crate README ("Structural engine conventions"); rejection and the command context are fixed by the plan and take shape with the first method that needs them.
- **Part 2: content and `def`.** `engine/content.rs` types the match catalog (`Content`, built once per registered catalog and cached by the addon) and the rule-pack registry with its aliases, and translates `getBehavior` with its `copied-text:` and `@cost=` forms (the `genericEventBehavior` pattern is spelled out without a regex crate). `engine/error.rs` adds `EngineError`: `Rejected` for a TypeScript `throw`, `Unsupported` for a path not translated yet, which the harness counts apart from divergences. `Engine.def` is translated with `effectiveInstanceDefinition`; the one path that needs card-text blanking (a text copy whose granting attachment is live) returns `Unsupported("cardTextBlanked")`. `actionActive` is a translated helper. A five-file shadow run (`.b5-experiments/shadow-20261124/probe-def`, including the large `card-matrix-06`) made 223,350 `def` probe calls, all equal to TypeScript with none reaching the unsupported path; all other probes matched too.
- **The pilot is about twice the size the footprints suggested.** The footprints count only `Engine` methods. A static closure over the checker-resolved call graph (`.b5-experiments/step6-branch-probe/pilot-closure.mjs`), following helper calls across packages and method calls only within the pilot, adds 141 module-level helpers of 182,209 characters to the 141 pilot methods' 164,356: 92 helpers (146,423 characters) are in `stats.ts`, and `uncachedPreDamageAbility` alone is 58,603. This is an upper bound, since setup takes few branches. Nearly every pilot method reads `behavior()` or `hostTextBlanked()`, so card-text blanking (`cardTextBlanked`, `uncachedCardTextBlanked` and its about 15 helpers) is the next gateway.
- **Part 3: card-text blanking.** `engine/blanking.rs` translates `cardTextBlanked` and its closure (36 functions, about 27k characters of TypeScript across `stats.ts`, `copied-definition.ts`, `card-effect-applicability.ts`, `faction-enhancement-targets.ts` and `action-lifetime.ts`), and `Engine.hostTextBlanked`; `def` is now complete, with no unsupported path. These helpers read module-level context keyed by the state (the effect recipient of `withEffectRecipient`, the recursion guards `resolvingCopies` and `virtualHostReads`), so they are methods of a `Reader` that carries that context explicitly. Translating them exposed exact-semantics points now written into the README conventions: strict `null` against `undefined` (`attachedTo === hostId`, where a seat without an ambassador matches every unattached card), object identity (pointer equality), `/count/i` (`js::contains_word_ignore_ascii_case`), and comparisons between `i64` and `JsNumber` fields.
- **Probes check gameplay states now.** They used to run only after commands Rust matched, which are mostly setup states, so the blanking probes only ever answered `false`. The addon's `probe` now also takes a snapshot and a catalog, and the harness probes the TypeScript after-state of every 10th command of a test file whatever Rust makes of the command. Module helpers are probed too (`stats.cardTextBlanked`, `stats.declarationBlanks`, `stats.effectiveLoyalties`, `stats.hostEffectSources`), and the summary counts non-trivial answers per method.
- **Full run with probes** (`.b5-experiments/shadow-20261124/full-probes`, 51 minutes): all 977 test files pass under the harness; parity unchanged (43.7%); the gate holds with the relaxed `i64` rule (all 53,884 engine-lineage states round-trip; the 11 test-edited failures are the known test-built objects); every injected mismatch detected, including 49,216 probe injections. Each card probe ran 3,683,735 times; `cardTextBlanked` answered `true` 368 times and `hostEffectSources` was non-empty 2,369 times, all equal. 111 `def` and 35 `effectiveLoyalties` divergences all came from tests replacing catalog definitions with `catalog.set` after building the engine, which kept the catalog's size, so the harness kept the stale registration. The harness now compares catalog entries by identity before every command; rechecking the 19 affected files gives no divergences.
- **Part 4: behavior and the first agenda reads.** `engine/behavior.rs` translates `behavior` and `calculateCardBehavior` with the methods in their cycle (`chrysalisWaiver`, `hasActivePreeminence`, `leadersWorldTheoAllowed`) and `printedAftermathBehavior`. The converted and blanked behaviors are built from the TypeScript object literals through serde; the Leaders' World hive's host abilities follow the `ABILITIES` order the grant was recorded in, not the struct's field order. `Engine` now has a `CommandContext` for TypeScript's transient instance fields, starting with `entryPromotionRumorEntering` (empty between commands, as on any snapshot). The model generator emits an accessor for a required literal property shared by an untagged object union (`EffectOp::op()`), so code never names numbered variants; a test checks it against every rule-pack op. Then pilot rows 10 to 15 and 21 to 34 where they are read-only: `activeAgenda`, `agendaRoundSources`, `agendaRoundControlAllowed`, `loyalTo` (`cardLoyalTo` now takes a nullable race: `null` matches a null loyalty, `undefined` never does), `activeParticipantPolicies`, `effectiveBabylonInfluence`, `continuityKind`, `continuitySources`, `ongoingKind` and `omenDirectValues`. An engine-method probe may adapt its result with `run` (card lists compare as IDs).
- **Probing every command reaches the rare branches.** Probing every 10th command never saw an active Preeminence or Leaders' World Theo grant (`.b5-experiments/shadow-20261124/probe-behavior`: 19 files, 4,216 tests, 320,847 `behavior` calls, all equal). `B5_KERNEL_SHADOW_PROBE_EVERY=1` on the 18 targeted files (`probe-every`) made 354,007 card probes per method and 2,124,042 `loyalTo` calls, all equal; `hasActivePreeminence` answered `true` 12 times, `leadersWorldTheoAllowed` 10 and `chrysalisWaiver` 19. `declarationBlanks` has still never answered `true` in a probed state.
- **Mutator probes.** A probe spec marked `mutates` runs the method on a copy of the engine in both languages (the TypeScript copy is built with the engine's own what-if constructor and then takes the snapshot's state exactly, undoing the constructor's legacy-save repairs) and compares the result under the probe rule and the state left behind under the command state rule, record order included. A Rust `Rejected` with TypeScript's thrown message counts as a match. The first mutators: `agendaRoundObserve` and `agendaRoundForgingThreshold` (which returns `Unsupported` where it would ask `continuityRuleDecision`), `agendaVictoryHomeAllowances` and `assumeSinclairReplacement` (catalog order through `Content::definitions`). On seven agenda test files, probing every command (`probe-mutators`): `assumeSinclairReplacement` changed the state in all 1,401 calls, all equal; `agendaRoundObserve` matched 1,385 times and reached the untranslated race choice 16 times; `agendaVictoryHomeAllowances` matched all 1,401 calls but never saw a conquered home. `omenDirectValues` matched all 2,864 calls on the Omen and Eye tests but only ever answered empty: those tests build Omen states outside commands.
- **Next batch: bookkeeping and the Shadow War checks.** `log` (the commanding-seat key compares `executingCommand?.actor` with `commandCheckpoint?.activeSeat`, both `undefined` outside a command, which TypeScript counts as equal), `prompt`, `forgetDeckOrder`, `setDeckOrder`, `reconcileFiniteInfluence`, `reconcileDiscardLedger`, `recordBabylonMilestone`, `checkShadowWarThreshold`, and the `stats.ts` helpers `shadowWarThreshold` and `tableEnhancements`. `CommandContext` gains `executingCommand` (its `actor`) and `commandCheckpoint`. `EngineError::Unrepresentable` names a value the typed model cannot hold (a fraction in an `i64` field, an array-index record key) instead of truncating it. On twelve agenda, Shadow War and discard-order test files, probing every command (`probe-bookkeeping`, 326 tests): every call equal; `log` changed the state in all 6,426 calls, `setDeckOrder` in 3,725 of 3,726, `prompt` in 28, `reconcileDiscardLedger` in 4, and `tableEnhancements` was non-empty 22 times. `checkShadowWarThreshold`, `recordBabylonMilestone`, `reconcileFiniteInfluence` and `forgetDeckOrder` never changed a probed state, so their changing paths are still unexercised; a full run probing every 10th command is the next chance to reach them. `freeCharacterEntryActions` still waits for `canSponsor` and the payment reads.
- **Part 5: the command path (step 6 complete, 2026-11-25).**
  - **What is translated.** `apply` (admission, checkpoint, receipts, events), `executeCommandBody`, the setup branches of `dispatch` (`acknowledge`, `submitDeck`, `setPreference`, `selectOpening`), the Crusade-pile `submitChoice`, and `pump` with its reconcile chain:
    - `engine/command.rs`, `pump.rs`, `post_dispatch.rs`, `continuity_reconcile.rs`, `setup.rs`, `zones.rs`, `random.rs`, `ratings.rs`, `shadow_war.rs`, `bookkeeping.rs` and `traits.rs`.
    - `pump`'s closing automatic choice is `auto_option`.
    - Each reconciler is either translated or guarded: an exact no-op guard returns `Unsupported` unless the code can prove TypeScript would do nothing there. A guarded path counts as "not translated yet", never as a match.
  - **The Crusade pile in `selectOpening`** goes through `Engine.choice`, which builds the question-source identity and the decision ID. That takes in `effectiveTraits`, translated whole from `stats.ts`, with the JavaScript regular-expression semantics spelled out.
  - **`B5_KERNEL_SHADOW_STRUCTURAL`** (on by default) runs every command that starts in setup through `Engine::apply`, using the addon's `structural-apply` operation. The harness compares:
    - the result, the state (with record order) and the random state with TypeScript's;
    - every seat projection of the structural after-state, produced by the resident Rust projection code (`resident_visibility.rs`, kept as reusable in section 2; the structural tree has no `project` of its own yet).
  - **Structural injections.** Result, state, random-state and record-order mismatches are injected into the structural path as well.
  - **Edit guards.** Tests that edit the shared rule pack or catalog definitions in place now change what both engines read:
    - Before probes and structural runs, the harness compares `JSON.stringify(BEHAVIORS)` with the loaded text. On a difference it marks the row `rulePackEdited` and skips both.
    - A deep catalog check re-registers a catalog whose definitions were edited (`catalogEdited`).
  - **New probes:**
    - Mutator probes for sixteen reconcilers, `pump` and `observeContextualMarkGains`.
    - Query probes for `politicsMaximumUnrest`, `roundControlAllowed`, `takeOverBlocks` and `stats.effectiveTraits`.
- **Exit-gate run** (`.b5-experiments/shadow-20261125/full-final`, release addon in `addon-release/` with provenance, 977 files, 491,278 shadowed commands, 6,512 s):
  - **Structural gate: 231,913 / 231,913 acknowledge, deck-submission and opening-selection commands that stay in setup match on the structural engine, with 0 divergences and 0 Rust errors.** That is 92,323 `acknowledge`, 92,316 `submitDeck`, 47,274 non-final `selectOpening`, 100 `setPreference` and 4 Crusade-pile `submitChoice`.
  - **Projections:** 232,018 / 232,018 structural after-states give every seat the same projection as TypeScript.
  - **The 44,937 match-starting opening selections** return `Unsupported` as the gate allows; they belong to the gameplay spine.
  - **Injections:** every injected mismatch was detected, 3,100,667 trials in all, including 232,018 each of structural result, state and random state, and 186,945 structural record-order trials.
  - **Round-trip gate:** passes for all 53,880 engine-lineage states. The 11 test-edited failures are the known test-built objects.
  - **Probes:** every probe call matched or reached an explicit unsupported path, with 0 divergences. For example, `roundControlAllowed` 7,760,293 calls, `loyalTo` 22,101,900, `stats.effectiveTraits` 3,683,650 (147,457 non-empty).
  - **Resident gameplay parity is unchanged** (92,573 / 211,818, 43.7%).
  - **Test failures:** 15 tests and 3 file hooks failed, all on wall-clock limits under the harness's load:
    - computer-player tests (Drakh, multiplayer, compare-profiles) and one planner deadline (`turn-planning-progression`);
    - the harness's own `afterAll` writer, which exceeded vitest's 10-second hook timeout on three large phase-4 files. It is synchronous, so it finished and the rows are present. It now has a 10-minute timeout.
  - The earlier probe-profile run (`.b5-experiments/shadow-20261124/full-structural`) gave the same gate result.
- **Measured throughput.** Step 6 ran from 2026-11-24 15:09 to 2026-11-25 09:30, about 18 hours wall-clock in one stream. That includes about 3.6 hours of full-suite runs and the release builds.
  - **Size:** it translated or guarded 105 `Engine` methods (127,898 characters of method source, 3.5% of the 3,683k) and 47 module helpers (40,530 characters), about 168k characters of TypeScript in all. That became 7,937 lines of Rust in `engine/`.
  - **Measurement:** the sizes come from `.b5-experiments/step6-branch-probe/translated-size.mjs`, which sums the whole TypeScript function named by each `// ts:` locator. This is an upper bound: `dispatch`, `pump`, `submitChoice` and several reconcilers are translated only for the branches setup reaches.
  - **Rate:** about 170k characters per stream-day including verification.
  - **Divergences:** one translation mistake reached a probe in that span (`cardLoyalTo` with a null race), about 1 per 170k characters. Every other divergence came from tests editing shared content in place and was fixed in the harness, not the translation.
- **Paired timing (indicative)**, measured in the exit-gate run on the 232,018 matched setup commands:
  - TypeScript: 776,686 ms (3.3 ms per command);
  - structural Rust through the addon: 3,192,274 ms (13.8 ms per command), about 4.1 times slower.
  - Each Rust call parses the whole before-state from JSON and serializes the after-state, while the TypeScript time covers the command alone. The split between that JSON transfer and the engine work was not measured.
  - This says nothing yet about resident Rust performance. Milestone F decides that with profiling, after phase 5 replaces the per-call transfer with resident handles.


**Repository state:**

- Work continues on branch `rust-port`. Step 1 is `b1a34183`, step 2 `596bae78`, step 3 `ac6172c9`, step 4 `b2d65229`, step 5 `ce47160f`, step 6 parts 1 to 3 `3bd51dce`, `5bc5b172` and `7f4b97bd`, then `2c6c1457` (behavior), `a3b432d0` (agenda reads), `f6ebcacb` (continuity and Omen reads) and `71eabeb9` (mutator probes).
- `master` is at `eb443266`. It holds the line-ending normalization commit and the three TypeScript bug-fix commits. It has not been pushed and is 4 commits ahead of `origin/master`.
- The tag `rust-reference-v1` marks the TypeScript reference at `ba8184f3`. Its provenance and green full-gate results are in [`docs/rust-reference-v1.md`](docs/rust-reference-v1.md).
- The branch `rust-port-backup` (`9f154b6e`) keeps the original unsplit snapshot. Delete it once the split history is accepted.
- The review's measurement scripts and raw output are in `.b5-experiments/plan-review-20261123/` (ignored by git). `probe.setup.ts` there already wraps `Engine.prototype` the way the shadow harness needs.

**Next step:** commit the step 6 completion, then start phase 2. The gameplay spine comes first, and its first milestone is the match-starting opening selection, which enters `resolveOptionNative` through the `declare` flow. The read path (`stats.ts`, query methods, `project()` in the structural tree) can run in parallel. Re-estimate from the coverage slope once the spine lands (section 5).

**Phase 2 gameplay spine, milestone 1 (match start), done (2026-11-25):**

- **What a match start runs.** The footprints of the 44,937 match-starting opening selections (gate run `.b5-experiments/shadow-20261125/gate-merged`) show the path:
  1. `freezeAndStart` and `calculateInitiative`;
  2. `promptConflict` for each seat;
  3. the automatic "decline" through `pump` → `autoOption` → `resolveOption` → `resolveOptionNative`'s `declare` flow → `resolveDeclareWithBudgetQuote`;
  4. `revealConflicts` and `completeVerdictReveal`;
  5. `promptAction` → `actionOptions`, which builds every action preview.
- **Translated** (`engine/match_start.rs`, `declarations.rs`, `anytime.rs`, `action_round.rs`, `action_options.rs`, `action_previews.rs`, plus the automatic-choice step in `pump.rs`): all five steps, including `promptAction` with its options and the action prompt.
  - Each declaration family, anytime-payment list, action-start prompt and action option family is a sound guard: it gives "nothing" only when a necessary condition of the TypeScript predicate fails (they are pure), and `Unsupported` otherwise.
  - The options a starting board offers are translated in full: pass, sponsorship (with its quotes), event plays, contingency placement, building influence, agenda reveal and mercenary bids. Every option preview returns early unless the card is one of a few named mechanisms, which are guarded.
  - Opening hands rarely hold a playable conflict card (63 of 44,937 starts reach the card checks), so card conflict offers are guarded too.
  - `planningReadyBoundary`, `timeJumpForecastStop`, `opportunityDeclarationBoundary` and `muddyQuote` are set only in planning and quote sandboxes, so their early returns are omitted.
- **Iteration.** `.b5-experiments/spine-20261125/iterate.sh <run>` builds the probe addon and runs the structural shadow on four `phase4` files with 441 match starts. It prints the frontier: the untranslated path each start command reaches.
- **Result** (run `spine7`): all 441 match starts match, with 0 divergences and 0 Rust errors; the setup gate holds at 2,205 of 2,205. A sample of every twelfth fixture file (run `wide1`, 46 files, 1,609 tests): 1,287 of 1,289 starts match, the other 2 stop at `canDeclarePsiInspection`; setup 6,628 of 6,628; 0 divergences.
- **Probes.** `calculateInitiative`, `promptConflict`, `completeVerdictReveal` and `actionOptions` are probed. `actionOptions` runs on a copy of the engine for every seat in an Action Round, so it also checks the guards on gameplay states:
  - `probe6` (two files, probing every command): 1,571 calls matched, 225 reached a guard, 0 diverged, and no probe of the 111 methods diverged;
  - `wide1` (probing every tenth command): 879 matched, 553 reached a guard, 0 diverged.
- **Not carried yet.** `nativeCharacterOffers` and `nativeNonCharacterOffers`, which `actionOptions` records on the engine outside the match state, are read only when a later gameplay command validates its performer. The gameplay spine must add them.
- **Remaining for later gameplay work:** the action option guards that gameplay states hit most in `wide1`: `drakhBatchActions` (first-action conflicts), `lateConflictMachineActions`, `foreignFleetActions`, `canPromote` and the activation options. Several are stricter than they need to be (any initiated conflict, any opposing fleet) and can be narrowed first.

**Phase 2 gameplay spine, milestone 2 (Action Round answers), partly done and stalled (2026-11-26):**

- **Harness.** Gameplay commands answering an Action Round prompt now run on the structural engine (`B5_KERNEL_SHADOW_STRUCTURAL_GAMEPLAY`, default `action`), reported by flow, kind and option, apart from the setup gate. TypeScript's performer records (`nativeCharacterOffers`, `nativeNonCharacterOffers`) travel with the before-state and are compared afterwards; Rust keeps them in `Engine::offers`, empty again after a rolled-back command.
- **Translated** (`engine/action_resolve.rs`, `action_end.rs`, `marked_plays.rs`): `submitChoice` and named commands through `resolveAction` for `pass`; chance bookkeeping, `queueChaos`, the resume stack, `afterAction` and the next seat's prompt; `endAction` and a Resolution round with no conflicts into the Draw round's first discard prompt. Along that path also `observeMarkedCardPlays`, `promptVerdictTension`, the settlement-partner and Overwhelmed checks, `canHeal` with the heal option and its preview, and narrower Rangers, fleet-leader, first-action, Great Machine and repair guards.
- **Continued the same day.** Narrowed or translated: timing enhancements, conquest threats, Thirdspace eliminations, `reconcileWhileRotatedActions`, `stopSustainedAbility`, and the ISA repair and leadership guards.
- **Harness fixes.** Planner sandbox engines (match IDs `turn-planning`, `public-simulation`, `public-state-analysis`) are left out of the gameplay comparison, and the summary counts them. Test definitions carrying the undeclared `cardTypes` field are registered without it, and the `def` probe ignores it.
- **Result** (`.b5-experiments/spine2-20261126/wide2`: the 46-file milestone 1 sample and eight more files, 54 files, 2,118 tests):
  - setup 9,346 of 9,346; match starts 1,806 of 1,832, the other 26 at guards that predate this milestone;
  - Action Round commands compared: 6,745 (481 planner sandbox commands skipped), of which 3,822 match and 2,923 are not translated; **0 divergences, 0 Rust errors, no probe failures**, and every match projects as in TypeScript;
  - `setPreference` 3,796 of 3,797;
  - `pass` 23 of 195;
  - other `submitChoice` answers 3 of 2,743, and 10 `monitoredDeal` commands are not translated;
  - the four `phase4` iteration files of milestone 1 contain **no** `pass` answers. The pass criterion is **not met**.
- **Run limits.** One planner test (`public-action-sandbox`, "uses the native follow-up…") failed under the load of the 54-file run and passes when its file runs alone under the harness, so it is still sensitive to the harness's added time.
- **Probes.** Run `run4` (8 files, every third command) had 0 divergences for `canHeal`, `highestBid`, `observeMarkedCardPlays`, `actionOptions`, `completeVerdictReveal` and `pump`; five tests in it timed out because the machine slept.
- **Frontier of `pass`** (172 commands): `participationOptions` 44, conflicts to resolve 39, `canPromote` 14, the auto-answered discard 14, `foreignFleetActions` 13, `monitoredObserveNative` 12, `fleetLeaderAllowed` 9, a neutralized supporting card at Draw 8, activation options 6, other 13.
- **Frontier of other answers** (2,740 not matched): attacks at `ongoingConsent` 951; `sponsor`, `play` and the rest of `resolveActionNative` 873; `canPromote` 269; activation options 166; `withNativeCharacterActor` 161; `foreignFleetActions` 116; `enhancementAttachmentLegal` 76; `participationOptions` 34; other 94.
- **Where it stalled.** The narrow guards are mostly used up: each one cleared now exposes the next blocker of the same command, and only 23 passes finish. What remains needs whole subsystems, in this order: participation options (`canParticipate` and the ability-use checks), conflict resolution (strength, outcomes, rewards, damage, aftermaths), the Draw, buy and Ready chain behind the discard prompt, and monitored deals. Then the mercenary action and the other action answers.

**Phase 2 gameplay spine, milestone 3 (participation and conflict resolution), participation done, resolution not translated (2026-11-26):**

- **Participation options** (`engine/participation.rs`): `participationOptions` with `canParticipate`, the participation restrictions, ability selection and ability use, rotation for joining, and the offers' strengths and labels. `engine/strength.rs` translates `conflictStrength` and `contribution` for the Action round. Card mechanisms on that path are sound guards (`participation: ...`, `conflictStrength: ...`). Performer records now carry `conflictId`. `attackTargets` is a guard: it needs another participant that is not a leader.
- **Resolution** (`engine/action_end.rs`): only the checks before `scoreConflict` (resolution order and the prompts before scoring), read-only. A pass with a conflict to resolve stops at a named step.
- **Why it stopped.** `scoreConflict` and `continueResolvedConflict` reach 1,459 methods, 1,225 of them untranslated (about 2 MB of packed TypeScript). That is not one milestone.
- **Result** (`.b5-experiments/spine3-20261126/wide1`, the same 54 files and 2,118 tests as milestone 2's `wide2`):
  - setup 9,346 of 9,346; match starts 1,806 of 1,832, as before;
  - Action Round commands compared: 6,745, of which 3,837 match and 2,908 are not translated; 0 divergences;
  - `pass` 38 of 195 (was 23); `setPreference` 3,796 of 3,797; other `submitChoice` answers 3; `monitoredDeal` 0 of 10;
  - no new command flows are prompted along the translated pass path.
- **Probes** `canParticipate`, `participationOptions` and `conflictStrength` are new; no divergences.
- **Frontier of `pass`** (157 commands): `scoreConflict` 40, `canPromote` 14, the auto-answered discard 14, `foreignFleetActions` 13, `monitoredObserveNative` 12, strength adjustments 10, `fleetLeaderAllowed` 9, a neutralized supporting card at Draw 8, special conflicts 11 (participation 7, strength 4), `attackTargets` 7, activation options 6, `removeInstance` 4, other 9.
- **Proposed split of the rest:**
  1. Scoring a plain conflict: `scoreConflict`'s ordinary path with Resolution-round strength and contribution, outcome, influence rewards and `cleanupConflict`, with every card mechanism guarded.
  2. Aftermaths: `continueResolvedConflict`, the aftermath round and the resolution end into Draw.
  3. Special conflicts by sample frequency (recurring conflicts first: they are most of the 40).
  4. Separately, the cheaper pass blockers: `canPromote`, `foreignFleetActions`, `fleetLeaderAllowed` and strength adjustments.
  - `canPromote` also blocks 270 other action answers, so part 4 may be worth doing first.

**Phase 2 gameplay spine, milestone 4 (cheaper blockers, part 4 of the split), done (2026-11-26):**

- **Promotion** (`engine/promotion.rs`): `canPromote` with `promotionCost`, the restrictions and permissions, the sponsor quote, the "Promote …" options and both promotion branches of `alternatePricingPlans`. `paymentCapacity` takes `development`, and a quoted character without an attached chip no longer stops. New guards: a character credit row on the quoted sponsor, and a fleet that could rotate to discount the promotion (`promotionFleetCandidates`).
- **Leading** (`engine/fleet_options.rs`): the Alyt and lead options with `fleetLeaderAllowed`, `fleetLeaderAdmissionAllowed`, leader space, chain of command, officer exchange and the leader's development preview. Where lead options exist and no card in play is face down, the command stops at `actionOpportunityPreview`, which is not translated.
- **Foreign fleets:** `foreignFleetActions` gives nothing unless a defense treaty or mutual defense could apply; those two cases are guards.
- **Strength:** `activeStrengthAdjustments` is translated; a live Legacy adjustment is a guard (`continuityWonOnCards`).
- **Result** (`.b5-experiments/spine4-20261126/wide1`, the same 54 files and 2,118 tests, all passing):
  - setup 9,346 of 9,346; match starts 1,806 of 1,832, as before;
  - Action Round commands compared: 6,745, of which 3,855 match and 2,890 are not translated; 0 divergences;
  - `pass` 56 of 195 (was 38); `setPreference` 3,796 of 3,797; other `submitChoice` answers 3, as before; `monitoredDeal` 0 of 10.
- **Probes** `canPromote`, `canPromoteRequirements`, `promotionCost`, `promotionRestriction`, `promotionPermission`, `fleetLeaderAllowed`, `fleetLeaderAdmissionAllowed`, `fleetHasLeaderSpace`, `alytLegal`, `chainOfCommandBlocksLead`, `abilityDevelopmentPreview` and `defenseTreatyAuthority` are new; no divergences. In the sample and the two targeted runs (`probe1`, `probe2`) `alytLegal`, `chainOfCommandBlocksLead` and `defenseTreatyAuthority` answered only their negative case, and `alternatePricingPlans` never returned a plan, so those positive paths (including the new promotion plans) are unverified.
- **Frontier of `pass`** (139 commands): `scoreConflict` 40, the auto-answered discard 14, `attackTargets` 14, `monitoredObserveNative` 12, `actionOpportunityPreview` 11, special conflicts 15 (participation 9, strength 6), a neutralized supporting card at Draw 8, activation options 6, `outsideAttackAbility: fleets` 4, `removeInstance` 4, other 11.
- **Frontier of other answers** (about 2,740 not matched): other `resolveActionNative` actions 960; attacks at `ongoingConsent` 951; activation options 269; `withNativeCharacterActor` 164; `outsideAttackAbility: fleets` 99; `enhancementAttachmentLegal` 77; `assistantTargets` 56; `attackTargets` 36; other under 30 each.
- **Not done:** the auto-answered discard needs the Draw and buy chain (`requiredDraw`, `offerBuy`), and `monitoredObserveNative` needs the monitored-deal engine. Neither is cheap.

**Phase 2 gameplay spine, milestone 5 (plain conflict scoring, part 1 of the split), done (2026-11-26):**

- **Resolution flow** (`engine/conflict_scoring.rs`): the conflict queue (`conflictResolutionOrder` without ordering effects), `resolveNextConflict` with the checks before scoring, `scoreConflict` for a two-sided conflict that is not a war, the status and log, the checks of `continueResolvedConflict`, `openAftermath` and the first aftermath prompt.
- **Strength:** `conflictStrength` and `contribution` also run in the Resolution round; the Resolution-only mechanisms are guards.
- **Rewards** (`engine/conflict_rewards.rs`): `applyConflictCardRewards`, `applyOps` for `gainInfluence`, `loseInfluence`, `gainBabylonInfluence`, `loseBabylonInfluence`, `adjustUnrest` and `powerBonus`, and `gainInfluence`, `loseRating`, `recordBenefit` and `setUnrest` under them.
- **Guarded, by name:** wars, multi-side conflicts, special conflicts, the other reward ops, aftermaths that could be played, and every other card mechanism on the path.
- **Not translated:** `cleanupConflict`. It runs after the aftermath round (part 2) or for a canceled conflict, so no Action Round answer reaches it otherwise.
- **Result** (`.b5-experiments/spine5-20261126/wide3`, the same 54 files and 2,118 tests, all passing):
  - setup 9,346 of 9,346; match starts 1,806 of 1,832, as before;
  - Action Round commands compared: 6,745, of which 3,855 match and 2,890 are not translated; 0 divergences;
  - `pass` 56 of 195, **as before**; `setPreference` 3,796 of 3,797; other `submitChoice` answers 3; `monitoredDeal` 0 of 10.
- **`pass` frontier** (139 commands): `scoreConflict` is gone. Its 40 commands now stop at `recurringRewards` 11, `becomeIsaGlobalAftermath` 10, a special conflict in strength 9, card targets of a reward 4, `convertConflict` 3 and `promptResolutionService` 3. None of the sample's resolved conflicts is plain, which is why no new pass matches. The other 99: special conflicts 15 (participation 9, strength 6), the auto-answered discard 14, `attackTargets` 14, `monitoredObserveNative` 12, `actionOpportunityPreview` 11, a neutralized supporting card at Draw 8, other 25.
- **Probes** `beginResolution` runs the whole flow from any Action Round with a declared conflict, and `beginResolutionForced` does so with every conflict forced to succeed or fail (the harness's mutator probes can now take `run`). On the sample: 131 and 263 calls match, 64 and 127 reach a guard, 0 diverged. The probes found one divergence, now fixed: `openAftermath` opens a discard batch, which refreshes the discard ledger outside a command. The other batches on the path do the same.
- **Unverified:** the probes reached won and lost outcomes, influence and Babylon 5 influence rewards and penalties, and the aftermath prompt with only the pass option. No run is known to have reached the `powerBonus` or `adjustUnrest` rewards, the printed per-margin and next-turn effects, the Psi-support failure, or the Resolution-only strength bonuses.
- **Next:** part 2 (aftermaths: the aftermath prompt's answers, `cleanupCurrent`, `cleanupConflict` and the resolution end), then the special conflicts by sample frequency, recurring and ISA global aftermaths first.

**Phase 2 gameplay spine, milestone 6 (special conflicts, first slice), done (2026-11-26):**

- **Recurring** (`engine/recurring.rs`): `recurringRewards` for a failed planet or location destruction (the quarter loss), a planet win whose target is gone, and a Thirdspace win (rating losses, tokens, `recurringSchedule`). The Thirdspace check in `loseRating` now stops only when a faction would be eliminated.
- **Reward cards** (`engine/reward_conversion.rs`): `becomeIsaGlobalAftermath`, `convertConflict` and `timeJumpWin`. `applyOps` accepts card targets for the two ops that ignore them.
- **Special conflicts:** `chooseAlternateParticipation` in participation (Thirdspace, with the untyped ability filter and half abilities), and the Shadow-mark conflict opposition in strength.
- **Narrowed guards:** `promptResolutionService` and `reconcileResolutionPsiDeparture` stop only with a source that could act, and `lateConflictConverted` only for a converted legitimacy or tyranny conflict.
- **Guarded, by name:** `removeInstance` (a destroyed planet or location, a failed Nanotech Plague, a second copy of an ISA aftermath), `recurringRewards: a Nanotech Plague victory`, `recurringEliminate`, `convertConflict`'s target conversions, empathy counters, expulsion immunity and location hosts, and the other special participation texts.
- **Result** (`.b5-experiments/spine6-20261126/wide1`, the same 54 files and 2,118 tests, all passing):
  - setup 9,346 of 9,346; match starts 1,806 of 1,832, as before;
  - Action Round commands compared: 6,745, of which 3,866 match and 2,879 are not translated; 0 divergences;
  - `pass` 67 of 195 (was 56); `setPreference` 3,796 of 3,797; other `submitChoice` answers 3; `monitoredDeal` 0 of 10.
- **`pass` frontier** (128 commands): `resolveOptionNative: aftermath` 16, `aftermathLegal` 14, `actionOpportunityPreview` 14, `attackTargets` 14, the auto-answered discard 14, `monitoredObserveNative` 12, `removeInstance` 11, a neutralized supporting card at Draw 8, activation options 6, `outsideAttackAbility: fleets` 4, Nanotech Plague victory 3, `neutralizationThreshold` 3, `recurringEliminate` 2, `eventAdditionalTargetLegal` 2, special participation 1, other 4. The former special-conflict strength stops are gone, and most recurring, ISA and conversion passes now reach the aftermath round.
- **Probes.** `beginResolutionForced` has two more outcomes, `win-bare` and `lose-bare`, which take the aftermaths out of the hands so that a playable one does not stop the flow. On the recurring, ISA and faction-aura files, probing every command (`probe2`): forced resolution 252 match, 180 reach a guard; `beginResolution` 42 and 66; `participationOptions` 354 of 354; `canParticipate` 1,528 of 1,528; `conflictStrength` 167 of 177; 0 diverged. Deliberate errors in the quarter loss, the Thirdspace tokens, the ISA flag, the conversion margin and the Time Jump grant were each reported as divergences (`mutation1` to `mutation3`).
- **Unverified:** a planet win whose target is gone, the Shadow-mark opposition, `convertConflict` to a target other than the faction, its skip conditions and duplicate refusal, were not reached in a traced run of those three files. No run is known to have used a half ability in an alternate-participation conflict, and no full gate ran.
- **Next:** the aftermath round (`aftermathLegal` and the aftermath answers), then `removeInstance`, which the recurring wins and losses need.

**Phase 2 gameplay spine, milestone 7 (aftermath round and cards leaving play), done (2026-11-26):**

- **Aftermath round** (`engine/aftermath.rs`): `aftermathLegal` with its budget-quote chain, the aftermath prompt with the playable cards it offers, the pass answer, `advanceAftermathRound`, `cleanupCurrent`, `cleanupConflict` and `factionConflictSupport`. The `aftermath` branch of `resolveOptionNative` is translated for the pass answer. **Playing an aftermath is not translated** (`resolveAftermath: playing an aftermath`), and a targeted card stops at `aftermathTargets` inside `aftermathLegal`.
- **Cards leaving play** (`engine/removal.rs`, `zones.rs`): `removeInstance` (attached cards, mark grants, linked locations, remembered controllers), the leaving-play branch of `moveZone`, `removeDiscardOrderEntry` and `settleDiscardBatch` for one card per owner. Agenda removal and the protections and reactions on leaving play are guards; several simultaneous discards of one owner need the ordering choice (`promptDiscardOrder`).
- **Wired in:** the recurring planet win and Plague loss, the second copy of an ISA aftermath, the four continuity removals, and the Draw cleanup's delayed and neutralized-supporting-card discards. `checkNeutralization` computes the threshold and stops only when a card would be neutralized (`markNeutralized`). The removals in `reconcileRootControl`, the recovery services and discard-on-promotion are still guards.
- **Harness.** `B5_KERNEL_SHADOW_STRUCTURAL_GAMEPLAY` now takes a list of prompt flows and defaults to `action,aftermath`.
- **Result** (`.b5-experiments/spine7-20261126/wide1`, the same 54 files and 2,118 tests; one planner test, `public-action-sandbox` "uses the native follow-up…", failed under the load of the run and passes with its file alone, run `sandbox1`):
  - setup 9,346 of 9,346; match starts 1,806 of 1,832, as before;
  - Action Round and aftermath commands compared: 6,993, of which 3,898 match and 3,095 are not translated; 0 divergences;
  - `pass` 90 of 195 (was 67); `setPreference` 3,796 of 3,797; other `submitChoice` Action Round answers 3, as before; `monitoredDeal` 0 of 10;
  - aftermath prompt answers (new): 9 of 248 match; the other 239 play an aftermath.
- **`pass` frontier** (105 commands): the aftermath answers, `aftermathLegal`, `removeInstance`, `neutralizationThreshold` and the neutralized supporting card are gone. Now: the discard prompt 30, `attackTargets` 14, `actionOpportunityPreview` 14, `monitoredObserveNative` 12, `promptDiscardOrder` 8, activation options 6, `outsideAttackAbility: fleets` 4, `markNeutralized` 3, Nanotech Plague victory 3, other 11.
- **Probes** `removeInstance` (6,150 calls, all match), `aftermathLegal` (22 of 29) and `beginResolutionRound` (the whole Resolution flow with every aftermath passed; 423 of 579) are new; the rest reach a guard, none diverged. Deliberate errors (a kept entry generation, kept commitments, a negated legality answer) were each reported as divergences (`mutation1`).
- **Unverified:** no traced run shows that the Draw cleanup discards, the non-neutralizing threshold path, the ISA duplicate discard, the Plague loss, the continuity president and cyborg removals, the linked-location discard, mark-grant release or a canceled conflict's cleanup were reached. No full gate ran.
- **Proposed next parts:**
  1. Playing aftermaths: `aftermathTargets`, the target and settlement prompts, costs, the aftermath ops and `finishAftermathPlay`.
  2. The Draw round's discard answers and the discard-order choice (38 of the 105 passes).
  3. `attackTargets`, `actionOpportunityPreview` and monitored deals.

**Phase 2 gameplay spine, milestone 8 (Draw round discard, buy and discard order), done up to the end of the discard round (2026-11-26):**

- **Draw round** (`engine/draw.rs`): the discard prompt, the discard, buy and forfeit-pick answers, `requiredDraw`, `drawOne` with deck observations and the draw record, `offerBuy`, `paidDrawCost`, the buyer's own payment (`applyInfluence`, in `payments.rs`) and `nextDrawSeat`. The auto-answered discard now runs through it.
- **Discard order** (`engine/discard_order.rs`): the ordering prompt, the position answers and `replayRuleCommand`, which reruns the paused command from its checkpoint. `EngineError::Paused` and `Settled` are TypeScript's two control-flow classes; `apply` records both as successful commands.
- **Not translated, by name:** the end of the discard round (`checkVictory`, end of turn and the Ready round), choosing the number of free draws, naming a card type before the first draw, the deck-exhaustion forfeit, draw services, surrender and neutrality options, draw awards, Draw-round card mechanisms, and replays of damage or guard answers.
- **Harness.** `B5_KERNEL_SHADOW_STRUCTURAL_GAMEPLAY` now defaults to `action,aftermath,discard,buy,forfeit-pick,discard-command-order`.
- **Result** (`.b5-experiments/spine8-20261126/wide1`, the same 54 files and 2,118 tests; 7 planner tests in `public-action-sandbox` and `turn-planning-agent` failed under the load of the run and all pass with those two files alone, run `sandbox1`):
  - setup 9,346 of 9,346; match starts 1,806 of 1,832, as before;
  - gameplay commands compared: 7,060, of which 3,939 match and 3,121 are not translated; 0 divergences;
  - `pass` 97 of 194 (was 90 of 195); `setPreference` 3,796 of 3,797; other Action Round answers 3, as before; `monitoredDeal` 0 of 10;
  - aftermath prompt answers 9 of 248, as before;
  - discard answers 9 of 9; buy answers 3 of 5, the other 2 at the end of the discard round; no forfeit-pick answers;
  - discard-order answers 22 of 57. The rest stop at: an untranslated flow of the replayed command 10, the end of the discard round 9, playing an aftermath 6, an action other than pass 4, other 6.
- **`pass` frontier** (97 commands): the discard prompt and the discard-order choice are gone. The end of the discard round 30, `attackTargets` 14, `actionOpportunityPreview` 14, `monitoredObserveNative` 12, activation options 6, `outsideAttackAbility: fleets` 4, `markNeutralized` 3, Nanotech Plague victory 3, other 11.
- **Probes** `drawsForbidden`, `forfeitsFreeDraw`, `freeDrawCounts`, `paidDrawCost`, `discardHand` (a whole hand discarded outside a command) and `drawRound` (a Draw round played by every seat but the last) are new. On five Draw-heavy files, probing every command (`probe1`): all calls match except 2 `drawRound` calls at the deck-exhaustion forfeit; 0 divergences. Deliberate errors in the deck secret keys and in the serial count of a replayed discard order were each reported as divergences (`mutation1`), and the source was restored.
- **Unverified:** `drawsForbidden` and `forfeitsFreeDraw` never answered `true` in a probed state. No run is known to have reached a forfeit-pick answer from a command, a purchase with temporary or scheduled influence, or a second ordering pause inside a replay. No full gate ran.
- **Proposed next parts:**
  1. The end of the turn: `checkVictory`, `currentVictoryCandidates`, `expireEndOfTurn`, `beginReady` and the Ready round. The untranslated call closure of `checkVictory` is about 397 methods and 460k characters (an upper bound), so it needs its own milestone with card mechanisms guarded.
  2. Playing aftermaths.
  3. `attackTargets`, `actionOpportunityPreview` and monitored deals.

**Phase 2 gameplay spine, milestone 9 (victory check, end of turn and Ready round), done (2026-11-26):**

- **Victory** (`engine/victory.rs`): `checkVictory`, `currentVictoryCandidates` and `powerOf`. Guarded: `withContinuityVictory`, Come Join Us, Secret Masters, Force Majeure, the search-home agenda, the response victories, a mobilization upkeep and an end-of-turn event return.
- **End of turn** (`engine/turn_end.rs`): `expireEndOfTurn`. Guarded: the duties and card effects that act at a turn's end (reverse benefits, delayed damage, sustained modifiers, control returning, neutralizing effects and others, each only when a record or card that could act is present).
- **Ready round** (`engine/ready.rs`): `beginReady` through readying, Ready benefits and `leaveReady` into `promptConflict`. Guarded: sustain decisions (any rotated card with an action that might be sustained), flagship transfers, ready costs and healing, and the Ready-round card mechanisms.
- **Harness.** `B5_KERNEL_SHADOW_STRUCTURAL_GAMEPLAY` now defaults to `action,aftermath,discard,buy,forfeit-pick,discard-command-order,declare`. The probe list `METHODS` had drifted out of the sorted order its unit test requires; it is sorted again.
- **Result** (`.b5-experiments/spine9-20261126/wide2`, the same 54 files and 2,118 tests, all passing):
  - setup 9,346 of 9,346; match starts 1,806 of 1,832, as before;
  - gameplay commands compared: 7,334, of which 4,019 match and 3,315 are not translated; 0 divergences (without the new flow, run `wide1`: 7,064 and 3,967);
  - `pass` 114 of 195 (was 97 of 194); `setPreference` 3,796 of 3,797; other Action Round answers 3, as before; `monitoredDeal` 0 of 10;
  - aftermath prompt answers 9 of 248, as before;
  - discard answers 9 of 9; buy answers 5 of 5 (was 3); discard-order answers 31 of 57 (was 22); no forfeit-pick answers;
  - `declare` prompt answers after the first turn (new): 52 of 270 match: `setPreference` 44 of 44, `decline` 1 of 5, declarations 7 of 221. The rest stop at `resolveDeclare: a declaration` 214, `revealConflicts` 2 and another declaration by the previous seat 2.
- **Frontiers.** The end of the discard round is gone from all of them.
  - `pass` (81 commands): `actionOpportunityPreview` 15, `attackTargets` 14, `monitoredObserveNative` 12, `legalFactionEnhancementTargets` 10, activation options 6, `outsideAttackAbility: fleets` 4, `eventAdditionalTargetLegal` 4, Nanotech Plague victory 3, `markNeutralized` 3, other 10.
  - Discard-order (26): an untranslated flow of the replayed command 10, playing an aftermath 6, an action other than pass 4, `offerElderLocationRotate` 2, other 4.
- **Probes** `stats.powerOf`, `currentVictoryCandidates` and `checkVictory` (the whole turn end from any playing state, also with one faction raised high enough to win) are new. On the 54 files: `powerOf` 4,039 of 4,039, `currentVictoryCandidates` 965 of 966, `checkVictory` 1,886 of 1,932 (the rest reach guards, 26 of them the sustain guard); no probe diverged. Traced runs show probes reaching a won match (`victorypath1`) and turn ends that ready rotated cards and open the next Conflict Round (`readied1`). Deliberate errors in the power total and the Ready-round count were each reported as divergences (`mutation1`), and the source was restored.
- **Harness load.** The planner tests that timed out in milestone 8's wide run passed in both wide runs here, so the harness was not changed for them. The sandbox exclusion covers only the structural gameplay comparison: planner sandbox engines still get probes and the resident comparison.
- **Unverified:** no run is known to have reached the agenda, elder-race, homeworld or Babylon 5 victories, most agenda power rules, or most individual expiries and Ready-round counters (promotion lapses, borrowed or temporary cards, scheduled influence activating, Psi growth). The planted victory-log error was not reported by itself, only through the other two. No full gate ran.
- **Proposed next parts:**
  1. Conflict declarations (`resolveDeclare`), which now block almost every turn after the first.
  2. Playing aftermaths.
  3. `attackTargets`, `actionOpportunityPreview`, monitored deals and `legalFactionEnhancementTargets`.
  4. Sustain decisions in the Ready round.

**Phase 2 gameplay spine, milestone 10 (conflict declarations: card and war), done (2026-11-26):**

- **Declaration** (`engine/declare_card.rs`): `resolveDeclareWithBudgetQuote` for card (`declare:<cardId>`) and war (`declare-war`) declarations, with the admission checks, payments, unique use and requirements; the faction, character, location, race, any-in-play and bluff target prompts and their answers; `promptWarTarget` and `resolveWarTarget`.
- **Offers** (`engine/declare_admission.rs`): `cardConflictOfferLegal`, `conversionDeclarationAllowed`, the agenda-round budget and the target gates, including `reviewedConflictTargetLegal`. `promptConflict` now builds the card and war options and returns to a seat that may declare again.
- **Reveal** (`engine/conflict_initiation.rs`): `addConflict`, `finalizeIsaDeclaration`, `revealConflicts`, `determineDeclarationConflict`, `applyInitiationSupport` with printed initiation costs.
- **Guarded, by name:** printed, plague-repeat, perpetual-war, recapture, inspection, deck, discard, table-agenda, First One, agenda-victory, alien, Magic Rock and team-player declarations; faction pairs, time jump, motive payments, fleet, agenda, discard-character, civic, multilateral and late-conflict targets; and the card mechanisms on the path.
- **Harness.** `B5_KERNEL_SHADOW_STRUCTURAL_GAMEPLAY` now also covers `faction-conflict-target`, `character-conflict-target`, `location-conflict-target`, `any-in-play-conflict-target`, `race-conflict-target`, `bluff-target` and `war-target`.
- **Victory probe gap (milestone 9), closed.** Events were already compared; the `win` board only sometimes produced a winner. `checkVictory` now also runs `win-clear`, which empties the other ratings. A planted victory-log error was reported (`mutation1`).
- **Result** (`.b5-experiments/spine10-20261126/wide1`, the same 54 files and 2,118 tests, all passing):
  - setup 9,346 of 9,346; match starts 1,828 of 1,832 (was 1,806);
  - gameplay commands compared: 7,374, of which 4,141 match and 3,233 are not translated; 0 divergences;
  - `pass` 114 of 195, as before; `setPreference` 3,796 of 3,797; other Action Round answers 3, as before; `monitoredDeal` 0 of 10;
  - aftermath prompt answers 9 of 248, as before; discard 9 of 9, buy 5 of 5, discard-order answers as before;
  - `declare` prompt answers: 161 of 270 (was 52): `setPreference` 44 of 44, card declarations 113 of 212, war 2 of 3, decline 2 of 5, printed 0 of 3, plague repeat 0 of 3;
  - target answers (new): location 8 of 10, race 4 of 10, war 1 of 1, faction 0 of 19. No character, any-in-play or bluff target was answered.
- **Frontier of declaration and target answers:** `participation: special conflict` 52 (37 declarations, 15 faction targets), `actionOpportunityPreview` 31, `legalFactionEnhancementTargets` 10, motive payments 7, time jump 7, faction pairs 5, payments in the Action round 5, printed 3, plague repeat 3, feint duties, foreign character actions and others 2 or less. `resolveDeclare: a declaration` is gone.
- **Probes** `cardConflictOfferLegal`, `conversionDeclarationAllowed`, `warConflictEnemySeats`, `warTargetCosts`, `resolveDeclare` (every offered option) and `declareThrough` (also the first target and every later decline, which reveals) are new. Probing every command on five files (`probe1`) and every tenth on the 54: no divergences. Planted errors in the declaration order and the war cost were each reported (`mutation1`, `mutation3`), and the source was restored.
- **Unverified:** the character, any-in-play and bluff target answers only through probes at most; the war probes saw a war in few states; no run is known to have reached printed initiation costs, the unrest search opposition, Thirdspace or contest-president declarations, recurring location targets, a second card declaration, a declaration paid from the discard pile, or most rejection messages. No full gate ran.
- **Proposed next parts:**
  1. Participation in special conflicts, now the largest block after a declaration.
  2. The remaining declaration steps by frequency: motive payments, time jump, faction pairs, then printed conflicts (which need `rotateCard` and conflicts added as initiated) and the plague repeat.
  3. Playing aftermaths.
  4. `attackTargets`, `actionOpportunityPreview`, monitored deals and `legalFactionEnhancementTargets`.

**Phase 2 gameplay spine, milestone 11 (participation in special conflicts, faction pairs and the motive prompt), done (2026-11-26):**

- **Special conflicts** (`engine/participation.rs`): the three kinds the sample reached. Search conflicts, with the raid's one supporting fleet using Military; the racial fleet skirmish (`skirmishRoleAllowed`, `skirmishCardAllowed`, and the fleet-leader case of `participationTextAllows`); and continuity conflicts, with the onslaught's home-defense exception and the ISA president's admission (`mobilizationPresident`). `conflictStrength` accepts continuity conflicts outside the Resolution round, except `destroy-babylon` and `maintain`.
- **Faction pairs** (`engine/declare_choices.rs`): `factionPairChoices` with the war, ending-a-war and non-aggression rules, the offer check, the prompt and its answer.
- **Motive payment** (same file): `motivePayments` and the prompt. Mark totals are read only for a plainly marked Techno-mage; attachments, bestowed marks and Fate Awaits are guards.
- **Still guarded:** the other special conflicts (faction services, civic outcomes, multilateral, pawn, limited strike, sustained psi attack, targeted resolution, highest-trait and single-participant rules, original race, Babylon Excalibur), participation by every card mechanism listed in milestone 3, and continuity conflicts in the Resolution round.
- **Not translated:** the motive payment's answer, which needs the `purgeMark` effect. A lone payment is answered automatically, so the 7 motive declarations in the sample now stop there instead of at the declaration.
- **Harness.** `B5_KERNEL_SHADOW_STRUCTURAL_GAMEPLAY` now also covers `faction-pair-conflict-target`. The `probe.rs` test module moved to the end of the file, which clears a `cargo clippy --all-targets` warning.
- **Result** (`.b5-experiments/spine-20261125/spine11-20261126/wide2`, the same 54 files and 2,118 tests; one planner test, `public-action-sandbox` "uses the native follow-up…", failed under the load of the run and passes with its file alone, run `sandbox1`. The first wide run, `wide1`, failed it and four `turn-planning-agent` tests):
  - setup 9,346 of 9,346; match starts 1,828 of 1,832, as before;
  - gameplay commands compared: 7,374, of which 4,160 match (was 4,141) and 3,214 are not translated; 0 divergences;
  - `pass` 114 of 195, as before; `setPreference` 3,796 of 3,797; other Action Round answers 3, as before; `monitoredDeal` 0 of 10;
  - aftermath prompt answers 9 of 248, discard 9 of 9, buy 5 of 5, discard-order 31 matched, all as before;
  - `declare` prompt answers: 165 of 270 (was 161): `setPreference` 44 of 44, card declarations 117 of 212 (was 113), war 2 of 3, decline 2 of 5, printed 0 of 3, plague repeat 0 of 3;
  - target answers: faction 15 of 19 (was 0), location 8 of 10, race 4 of 10, war 1 of 1. No faction-pair answer is in the sample; two matched on the diplomatic-state files (run `probe3`).
- **Why the gain is small:** most declarations that used to stop at the special conflict now go on to the next untranslated step, mainly `actionOpportunityPreview`.
- **Frontier** of declaration and target answers (117): `actionOpportunityPreview` 69, `legalFactionEnhancementTargets` 10, the motive payment's answer 7, time jump 7, payments in the Action round 5, printed 3, plague repeat 3, feint duties, foreign character actions, activation options, stored bluff cards and outpost tension 2 each, others 1 each. `participation: special conflict` and the faction-pair prompt are gone.
- **Frontier** of `pass` (81, unchanged): `actionOpportunityPreview` 16, `attackTargets` 14, `monitoredObserveNative` 12, `legalFactionEnhancementTargets` 10, activation options 6, `outsideAttackAbility: fleets` 4, `eventAdditionalTargetLegal` 4, Nanotech Plague victory 3, `markNeutralized` 3, others 9.
- **Probes** `factionPairChoices` (every pair behavior and seat), `motivePayments` and `participationTextAllows` (as a card and as a leader) are new. Probing every command on six files (`probe3`, 198 tests) and every tenth on the 54: no divergences. Planted errors were reported for the pair war requirement, the motive mark threshold (`mutation1`), the skirmish's race rule and, through command divergences, the raid's fleet option (`mutation2`). The sources were restored and checked by hash.
- **Unverified:** a planted error in the skirmish's one-fleet-a-side cap was **not** reported (`mutation1`), because no probed state had a skirmish fleet already committed. No run is known to have reached the fleet-leader skirmish case, the onslaught exception, an ISA president actually ignoring race, a civil war with three members, a non-aggression pair against an existing treaty, or the motive guards. `motivePayments` gave a non-empty answer in few states (11 of 4,037 on the 54 files). No full gate ran.
- **Proposed next parts:**
  1. `actionOpportunityPreview`, now the largest block (85 of the 198 declaration, target and pass stops). It needs lead and activate resolution on a what-if state.
  2. `legalFactionEnhancementTargets` (20), then the `purgeMark` effect with the motive answer (7) and time jump (7).
  3. Printed declarations (which need `rotateCard`) and the plague repeat.
  4. Playing aftermaths and `attackTargets`.

**Phase 2 gameplay spine, milestone 12 (lead previews and faction enhancement targets), done (2026-11-26):**

- **Lead previews** (`engine/opportunity.rs`): `actionOpportunityOptions` and the lead branch of `actionOpportunityPreview`, with what they need: the redacted planning world (`replacementPlanningState`, only as far as the previews read it), `characterOpportunityContext`, the margins, powers and losses of `controlMeasure` and `planningControlDelta`, `planningCardView`, `visibleAppliedMarks`, and the lead itself (`assertLeadershipLegal`, the leader's cost rotation, `finishLead`, the leader's commitment and its part of `applyParticipationEntry`). A planning world is marked by `CommandContext::planning_actor`: `afterAction` stops before the next seat and `autoOption` picks nothing. A TypeScript `catch` is `EngineError::Rejected` only; untranslated paths still fail the command.
- **Faction enhancement targets** (`engine/sponsor_legality.rs`): `legalFactionEnhancementTargets` and the existence check of `legalIsaEnhancementHosts`, replacing the stub in `canSponsor`.
- **Guarded, by name:** every activation preview (including John Sheridan's extra conflict), a leader with a sponsor discount, a measured attack threat (any ready character with an opposing commitment in a measured conflict), a conflict whose win rewards would be forecast, a damaged or neutralized fleet's card view, leads of another seat's fleet or a location, diplomacy and defensive leadership, fast transport, the Master Manipulation, Media and Irrelevant cases of a committed fleet, and an ancient sponsorship with a faction target.
- **Lead commands are still not translated:** the Action round's `lead` answer (0 of 14) does not call the new lead code, which is complete only for what-if worlds.
- **Result** (`.b5-experiments/spine-20261125/spine12-20261126/wide2`, the same 54 files and 2,118 tests, on `b509ba6a` plus this milestone. 13 planner tests in `public-action-sandbox` and `turn-planning-agent` failed under the load of the run; both files pass alone, 88 of 88, run `planner1`. The failures cut a few commands from the totals):
  - setup 9,346 of 9,346; match starts 1,828 of 1,832, as before;
  - gameplay commands compared: 7,365, of which 4,255 match (was 4,160 of 7,374); 0 divergences, projections included;
  - `pass` 132 of 193 (was 114 of 195); `setPreference` 3,840 of 3,841; `monitoredDeal` 0 of 10;
  - `declare` prompt answers: 237 of 267 (was 165 of 270): `setPreference` 44 of 44, card declarations 187 of 209 (was 117 of 212), war 2 of 3, decline 4 of 5 (was 2), printed 0 of 3, plague repeat 0 of 3;
  - target answers: faction 15 of 19, location 8 of 10, race 9 of 10 (was 4), war 1 of 1;
  - aftermath prompt answers 9 of 248, discard 9 of 9, buy 5 of 5, discard-order 31 of 57, as before.
- **Frontier** of `pass` (61): `attackTargets` 14, `monitoredObserveNative` 12, activation options 6, a measured attack threat 5, `outsideAttackAbility: fleets` 4, `eventAdditionalTargetLegal` 4, `markNeutralized` 3, Nanotech Plague victory 3, others 10.
- **Frontier** of declaration and target answers (37): the motive payment's answer 7 (`resolveOptionNative`), payments during the Action round 5, `timeJumpCandidates` 5, printed 3, plague repeat 3, time jump grant, feint duties, foreign character actions, stored bluff cards and outpost tension 2 each, others 1 each. `actionOpportunityPreview` and `legalFactionEnhancementTargets` are gone from both frontiers.
- **Probes** `actionOpportunityOptions` (lead menus of each seat's own characters and fleets, with their previews) and `legalFactionEnhancementTargets` (every card) are new. On the 54 files: previews 79 of 172 match, the other 93 reach guards (87 a measured threat, 4 a united fleet, 2 a damage readout); faction targets 141,448 of 141,448; no probe diverged. Probing every command on five files (`probe1`): no divergences. Planted errors in the leader's rotation (`mutation1`) and in the copy exclusion and target race (`mutation2`) were reported, and the sources were restored and checked by hash.
- **Unverified:** a planted error in the self-faction target filter was **not** reported (`mutation1`), because no probed state had such an enhancement. `legalIsaEnhancementHosts` has no probe of its own. No run is known to have reached a preview of a fleet with applied marks or blanked text, a rejected lead inside a preview, a Techno-mage leader's ready-offer check, or an ISA-shared enhancement host. The planning world is not a full reconstruction: a preview that grows to read more state must extend it. No full gate ran.
- **Proposed next parts:**
  1. The motive payment's answer (the `purgeMark` effect) and time jump (14 declaration stops).
  2. `attackTargets` and attack threats (19 `pass`, most preview stops), which need the attack pipeline.
  3. Monitored deals (12 `pass`).
  4. The Action round's `lead` answer, which can now reuse the lead translation after its guards are widened.
  5. Printed declarations, the plague repeat and playing aftermaths.

**Phase 2 gameplay spine, milestone 13 (motive payments, Time Jump and attack targets), done (2026-11-27):**

- **Motive payment** (`engine/declare_choices.rs`): the `motive-payment` answer, and the `purgeMark` op of `applyOps` for a plainly marked character. The purge is guarded for Doom, attached or contextual marks, Fate Awaits, a Lorien response and a Legend regaining marks.
- **Time Jump** (`engine/time_jump.rs`): `timeJumpCandidates`, the next-turn forecast on a copy of the state (scheduled influence, free readies, then the native declaration), the target prompt and answer, and using a time jump grant. The forecast needs two engine fields: it stops before the next declaration, and a first-action conflict is priced as an immediate one. A card that must pay to ready is guarded, so optional paid readies are never tried.
- **Attack targets** (`engine/attack.rs`): `attackTargets` with `cannotDeclareAttack`, `cannotBeAttacked`, the diplomatic and printed-conflict bans, the effective abilities and the attacker's ability sources. The Action round's menu now lists attack options.
- **Guarded, by name:** racial fleet skirmishes, Starfire services, foreign actors, media circuses, mass drivers, faction attack wards, protected Neutral psis, protections that read marks, `conflictCanLoseInfluence`, a marked-support duty and participation effects.
- **Attack damage is not translated.** A lead preview whose measured conflicts have a ready character with a real target now stops at `attackDamageProposal: a measured threat`. The `attack:` command is still untranslated (0 of 951).
- **Not started:** monitored deals (`monitoredObserveNative`, which needs the contract reducer in `monitored-contracts.ts` and the public facts) and the Action round's `lead` answer (0 of 14; the sample's lead commands stop at `activation options` and `withNativeCharacterActor`, not at the lead itself).
- **Result** (`.b5-experiments/spine-20261125/spine13-20261127/wide1`, the same 54 files and 2,118 tests, all passing):
  - setup 9,346 of 9,346; match starts 1,828 of 1,832, as before;
  - gameplay commands compared: 7,374, of which 4,292 match (was 4,255 of 7,365); 0 divergences, projections included;
  - `pass` 155 of 197 (was 132 of 193); `setPreference` 3,840 of 3,841; `monitoredDeal` 0 of 10;
  - `declare` prompt answers: 253 of 270 (was 237 of 267);
  - target answers: faction 15 of 19, location 8 of 10, race 9 of 10, war 1 of 1, as before;
  - aftermath prompt answers 9 of 248, discard 9 of 9, buy 5 of 5, discard-order 31 of 57, as before;
  - lead-preview probes: 100 of 172 match (was 79). The other 72 reach guards: 48 a damage readout, 20 a measured threat, 4 a united fleet.
- **Frontier** of `pass` (42): `monitoredObserveNative` 12, activation options 6, `outsideAttackAbility: fleets` 4, `eventAdditionalTargetLegal` 4, Nanotech Plague victory 3, `markNeutralized` 3, `recurringEliminate` 2, `assistantTargets` 2, continuity injury mark removal 2, others 1 each. `attackTargets` is gone.
- **Frontier** of declaration and target answers (23): payments during the Action round 5, plague repeat 3, printed 3, outpost tension 2, feint conflicts 2, activation options 2, foreign character actions 2, stored bluff cards 2, others 1 each. The motive payment, `timeJumpCandidates` and the time jump grant are gone.
- **Probes** `attackTargets` (every card in play against every initiated conflict), `purgeMark` (a one-mark purge from each marked character) and `timeJumpForecast` (up to four discarded conflicts for every seat) are new. On the 54 files: attack targets 927 of 937 (10 guards), purges 133 of 146 (13 guards), forecasts 18 of 18; no probe diverged. Probing every command on six files (`probe1`, 266 tests): no divergences. Planted errors were reported for the attacker's ability threshold and the forecast's declaration reset (`mutation1`), and for the purged mark count (`mutation2`). The sources were restored and checked by hash.
- **Unverified:** a planted error in purging a **printed** mark was **not** reported (`mutation1`), because no probed state purged a mark that was only printed. No run is known to have reached most of the attack protections (draal, Ivanova, Trace, war fleets, the tactical target, neutrality or non-aggression bans, trait and race restrictions, combat restrictions), a forecast with scheduled influence or a first-action conflict, a nested forecast, or the motive and Time Jump rejection messages. `motivePayments` was non-empty in 11 of 4,041 calls. No full gate ran.
- **Proposed next parts:**
  1. The planning card view's damage readout (48 preview stops).
  2. The attack damage pipeline (`outgoingDamage`, `attackDamageProposal`, `attackPacketAmount`), which also unlocks the `attack:` command.
  3. Monitored deals (12 `pass`).
  4. Activation options and `withNativeCharacterActor`, which block the `lead` answer and other action commands.
  5. Printed declarations, the plague repeat and playing aftermaths.

**Phase 2 gameplay spine, milestone 14 (card damage readout, attack damage and the attack command), done (2026-11-27):**

- **Damage readout** (`engine/opportunity.rs`): `damageReadout` in the planning card view. The new probe also found that the view left out `race` for a card without one, where TypeScript writes `null`; fixed.
- **Attack damage** (`engine/attack_damage.rs`): `attackDamageProposal`, `attackPacketAmount`, `resist` and its helpers, `markTotal`, `outgoingDamage`, `strifeAttackDamage` and `characterAttackModifier`. Lead previews now measure attack threats.
- **Attack command** (`engine/attack_command.rs`): the `attack:` answer on a participant of an initiated conflict, from `attack` through the damage batch, neutralization, the attack history and context, and the character action record (`withNativeCharacterActor`). The rotation checks now use the performing action's kind instead of refusing during one.
- **Guarded, by name:** attacks outside a conflict, ability, source and return-ability choices, led attacking fleets, fleets neutralized with leaders, response windows and face-down contingencies, damage protections, interruptions, and the card effects on the path. `resist` refuses sustained or boosted actions, gestalts, shield nets, Weakness aids, support affinities, agenda teep resistance and the Cosmic Database case.
- **Harness.** The probes `resist`, `markTotal`, `outgoingDamage`, `strifeAttackDamage`, `attack` (each legal attack run whole on a copy), `planningCardView` and `planningCardViewHarmed` are new.
- **Result** (`.b5-experiments/spine-20261125/spine14-20261127/wide1`, the same 54 files and 2,118 tests, all passing):
  - setup 9,346 of 9,346; match starts 1,828 of 1,832, as before;
  - gameplay commands compared: 7,374, of which 4,899 match (was 4,292); 0 divergences, projections included;
  - `attack:` 607 of 951 (was 0);
  - `pass` 155 of 197, `declare` prompt answers 253 of 270, faction targets 15 of 19, location 8 of 10, race 9 of 10, war 1 of 1, as before; `setPreference` 3,840 of 3,841; `monitoredDeal` 0 of 10;
  - aftermath prompt answers 9 of 248, discard 9 of 9, buy 5 of 5, discard-order 31 of 57, as before;
  - lead-preview probes: 173 of 177 match (was 100 of 172; which states are probed changed with the commands that now match). The other 4 reach the united fleet guard;
  - new probes: `resist` 16,120 of 17,064 (944 guards: 696 a sustained action, 232 `sustainedPsiModifier`, 16 the Cosmic Database), whole attacks 171 of 261, card views 2,921 and harmed card views 11,684, all matched; no probe diverged.
  - Three unused parameters were removed from `attack_command.rs` after this run; clippy and the probe-list test were rerun, the sample was not.
- **Frontier** of `attack:` (344): `canRepair` 161, `outsideAttackAbility: fleets` 57 and a race permission 31, `assistantTargets` 20, the `preAttack` response window 16, `characterRetrievalLegal` 7, others 6 or less. Most are the next seat's menu after the attack, not the attack itself.
- **Frontier** of `pass` (42) and of declaration and target answers: as in milestone 13, apart from single stops that moved.
- **Validation.** Planted errors were reported for the severe-damage readout (`planningCardViewHarmed`), half-damage rounding (`resist`) and the attack history's damage (600 commands and the `attack` probe), run `mutation1`. The sources were restored and checked by hash.
- **Unverified:** a planted error in a preview threat's neutralization threshold was **not** reported (`mutation1`). Most of `resist`'s card-specific resistances, the non-`Strife` branches of `strifeAttackDamage` (non-zero in 37 of 4,266 probes), non-zero `markTotal` (183 of 17,526), first strike, return strikes after one, fleet prelude damage, location neutralization, agenda neutralization losses reaching a feast, and every attack rejection message have no known run. Whether any run produced an `altered` damage readout was not checked. No full gate ran.
- **Not started:** united fleets in previews and monitored deals.
- **Proposed next parts:**
  1. `canRepair` with its recovery preview (161 attack stops), then `outsideAttackTargets` and `assistantTargets` in the action menu.
  2. Monitored deals (12 `pass`).
  3. The response windows and led attacking fleets of an attack.
  4. Activation options, which block the `lead` answer and other action commands.
  5. Printed declarations, the plague repeat and playing aftermaths.

**Phase 2 gameplay spine, milestone 15 (repairs, outside attacks, assist and the pre-attack window), done (2026-11-27):**

- **Repairs** (`engine/repair.rs`): `canRepair`, the free Drakh repair, their recovery previews, `fleetRepairBlocked` and the unmarked fleet services. The repair command is not translated.
- **Outside attacks** (`engine/outside_attack.rs`): the ordinary `outsideAttackTargets`, for fleets and for characters with a race permission. The Action round's menu now lists these attacks. Special and granted attacks, retaliation grants, Mindwalker retaliations and the attack command outside a conflict are guarded.
- **Assist** (`engine/assist.rs`): `canAssist`, the faction ambassador of `assistantTargets` and both assist options with their previews. A Non-Aligned faction's species ambassadors are guarded.
- **Pre-attack window** (`engine/response_window.rs`): `anyContingencyMatches`, `contingencyMatchesTrigger` and the first prompt of `openResponses` for `preAttack`, with the two attack follow-up checks. Answering the window, continuity and response policies and a reveal inside a card play window are guarded.
- **Fixed from milestone 14.** The attack context read the target's loyalties with the attacker's card definition; TypeScript uses the target's own. The new window made commands reach it: five commands diverged before the fix.
- **Harness.** The probes `canRepair`, `canRepairHarmed` (readied and damaged on a copy), `canAssist`, `outsideAttackTargets` and `anyContingencyMatches` are new.
- **Result** (`.b5-experiments/spine-20261125/spine15-20261127`, the same 54 files and 2,118 tests). The run `wide1` passed 2,110: eight planner tests in `public-action-sandbox` and `turn-planning-agent` failed under load. Both files passed alone (88 of 88) and passed again under the shadow harness (`planner1`). The counts below are `wide1` with those two files taken from `planner1` (`merged`):
  - setup 9,346 of 9,346; match starts 1,828 of 1,832, as before;
  - gameplay commands compared: 7,374, of which 5,126 match (was 4,899); 0 divergences, projections included;
  - `attack:` 827 of 951 (was 607);
  - `pass` 161 of 197 (was 155); `declare` prompt answers 254 of 270 (was 253);
  - target answers: faction 15 of 19, location 8 of 10, race 9 of 10, war 1 of 1, as before; `setPreference` 3,840 of 3,841; `monitoredDeal` 0 of 10;
  - aftermath prompt answers 9 of 248, discard 9 of 9, buy 5 of 5, discard-order 31 of 57, as before;
  - lead-preview probes: 173 of 177, as before;
  - new probes: `canRepair` 277 of 277, `canRepairHarmed` 552 of 554 (2 guards), `canAssist` 5,585 of 5,585 (8 non-trivial), `outsideAttackTargets` 2,923 of 2,923 (5 non-trivial), `anyContingencyMatches` 222 of 222 (3 non-trivial); no probe diverged.
- **Frontier** of `attack:` (124): attacks outside a conflict 38, activation options 19, `characterRetrievalLegal` 7, a participation character mechanism 6, `promptFleetWithdrawal` 6, special attacks 5, a character's follow-up choice 5, others 3 or less.
- **Frontier** of `pass` (36): `monitoredObserveNative` 12, activation options 7, `eventAdditionalTargetLegal` 4, Nanotech Plague victory 3, `markNeutralized` 3, `recurringEliminate` 2, continuity injury mark removal 2, others 1 each.
- **Frontier** of declaration and target answers (23): payments during the Action round 5, printed 3, plague repeat 3, then 2 or 1 each.
- **Validation.** Planted errors were reported for the repair preview's price (`canRepairHarmed`), the outside race permission (`outsideAttackTargets`), the assist label (`actionOptions`) and a contingency's host (`anyContingencyMatches`), run `mutation1`. The sources were restored and checked by hash.
- **Unverified:** the positive branches of the new menu rules are thinly covered, as the non-trivial probe counts show. No run is known to have reached a free repair, a repair cap, a repair ban or an unmarked fleet service; the fleet permissions by tension, open season, leader text, reciprocal race or trap, or the universal condition aftermath; the Juphar, conditional, home faction, Psi Corps or Drakh assistant texts; a captain search; or `doubleCrossLegal` and `judgementAttacker` answering yes. No full gate ran.
- **Not started:** united fleets in previews. Monitored deals ran in parallel as milestone 16.
- **Proposed next parts:**
  1. Activation options (19 `attack:`, 7 `pass`), which also block the `lead` answer and other action commands.
  2. The attack command outside a conflict (38).
  3. Monitored deals (12 `pass`): done in milestone 16.
  4. Answering response windows, fleet withdrawal and led attacking fleets.
  5. Printed declarations, the plague repeat and playing aftermaths.

**Phase 2 gameplay spine, milestone 16 (monitored deals), done (2026-11-27):** built on milestone 14, in parallel with milestone 15.

- **Contract reducer** (`engine/monitored_contracts.rs`, from `monitored-contracts.ts`): observing events, assessing a native action, and validating, revising, accepting and closing a negotiation. Events no translated flow emits (support evaluation, votes, ballot closing) are not modeled.
- **Engine** (`engine/monitored_deals.rs`): the public facts, `monitoredObserveNative` with its priming and penalties, the `monitoredDeal` commands (`propose`, `counter`, `accept`, `reject`, `abandon`, and `fulfill` up to the native action it submits) and the fulfillment menu. `beginResolution` no longer refuses every state with monitored deals, only one with a due commitment to a live conflict.
- **Guarded, by name:** an open vote round (`monitoredBallotFacts`), a voluntary action that would breach (the staged warning), confirming or cancelling a warning, and the existing guards on a card leaving play, an attack, a declaration, scoring and a replay. Authorizing a deal context, reversal and confirming a breach sit in flows that are not translated.
- **Result** (`.b5-experiments/spine-20261125/spine16-20261127/wide1`, code commit `bbd954d9`, the same 54 files and 2,118 tests):
  - 2,117 tests passed. One planner test (`public-action-sandbox`, the native follow-up recruit) failed its assertion in the sample; it passed alone, with and without the shadow (`flake1`);
  - setup 9,346 of 9,346; match starts 1,828 of 1,832, as before;
  - gameplay commands compared: 7,374, of which 4,905 match (was 4,899); 0 divergences, projections included;
  - `monitoredDeal` 6 of 10 (was 0): the 4 `fulfill` commands stop at `withNativeCharacterActor`, the support action;
  - `attack:` 607 of 951, `pass` 155 of 197, `declare` prompt answers 253 of 270, as before.
- **Merged with milestone 15** (`.b5-experiments/spine-20261125/merge15-16-20261127/wide1`, the same 54 files and 2,118 tests): setup 9,346 of 9,346; match starts 1,828 of 1,832; gameplay commands 5,132 of 7,374; 0 divergences, projections included; `attack:` 827 of 951; `pass` 161 of 197; `monitoredDeal` 6 of 10; `declare` prompt answers 254 of 270; no probe diverged. 2,117 tests passed; the planner test that failed in milestone 16's sample (`public-action-sandbox`, the native follow-up recruit) failed again and passed alone, 49 of 49.
- **The 12 `monitoredObserveNative` stops** are gone, but those `pass` commands still do not match: 4 now stop at activation options and 8 at `eventRotationCandidates`.
- **Frontier** of `pass` (42): activation options 10, `eventRotationCandidates` 8, `eventAdditionalTargetLegal` 4, `outsideAttackAbility: fleets` 4, `markNeutralized` 3, Nanotech Plague victory 3, `assistantTargets` 2, continuity injury mark removal 2, `recurringEliminate` 2, others 1 each. No monitored-deal stop is on this sample's frontier.
- **Outside the sample**, on `monitored-psi-peer` and four `phase4-monitored-*` files (`monitored1`, 116 tests, 0 divergences): `monitoredDeal` 320 of 326, and the monitored stops are `monitoredSupportCheckpoint`, `monitoredClosingAction: a due commitment` and `monitoredDeclarationPreflight`.
- **Probes** `monitoredAcceptanceOpen`, `monitoredDealFacts`, `monitoredTargetSeats`, `monitoredObserveNative`, `monitoredNativeCommand` and `monitoredFulfillmentChoices` are new. The last three install a deal state built from the probed state, so they run from states without one. On the 54 files: acceptance 1,976 of 1,976, facts 1,975 of 1,976, target seats 258 of 258, observations 6,737 of 6,741, commands 12,506 of 12,519, menus 962 of 963; no probe diverged. The unmatched calls are guards (an open vote, and 4 observations at `queueInfluenceLossResponse`).
- **Rejection messages.** The harness does not count a differing rejection message as a probe divergence (it lands in `tsError`). The 9 such command calls on the sample were all the open-vote guard (instrumented run `tserr-wide`, harness restored and checked by hash), so every rejection Rust gave matched TypeScript's message.
- **Validation.** Planted errors were reported for the facts' initiated sequence and the draft revision (`mutation1`), the penalty amount (`mutation2`), the commitment sequence (`mutation3`) and the turn-expiry reason (`mutation5`). The penalty and expiry errors were each first missed (`mutation1`, `mutation4`): no probed state had a source event play, and the probe rewound turn 1 to turn 0. The probe was fixed both times. The sources were restored and checked by hash.
- **Unverified:** a fulfillment past its submitted action; whether any probed menu offered an action; the war-started, eliminated, canceled-conflict and public conflict-initiated branches (no known run); a voluntary action assessed as allowed (probes run outside a command); most of the guards named above. No full gate ran.
- **Proposed next parts:**
  1. The support action (`withNativeCharacterActor`), which finishes `fulfill`.
  2. `monitoredSupportCheckpoint`, `monitoredClosingAction` with a due commitment and `monitoredDeclarationPreflight`, which the monitored test files reach.
  3. The deal authorization prompt and the staged breach warning.

**Phase 2 gameplay spine, milestone 17 (monitored-deal fulfillments), done (2026-11-27):** built on the merge of milestones 15 and 16.

- **Joining a conflict** (`engine/participation_command.rs`): `participate` for `support:` and `oppose:`, with the character actor around it, its rotation, the commitment, joining fleet leaders and the end of the action. A fulfillment submits this path. `applyParticipationEntry` is now shared with attacks and records fleet roles and Action round support. `queueMonitoredPsi` and `promptMonitoredPsi` are translated; answering the Psi Arbitrators prompt is not.
- **Checkpoints** (`engine/monitored_deals.rs`): the support evaluation at scoring, the declaration preflight, the declared targets, the round-closing check with a due commitment, and the attack's `monitoredAssert`, which before refused every state with an active deal.
- **Fixed from earlier milestones.** The payment key was written to every offer with equal fields; TypeScript writes it only on the record used. One character's support and opposition of one conflict have equal fields, so the first translated supports diverged in their offers (13 commands on the monitored files, run `monitored1`).
- **Guarded, by name:** a voluntary breach (`stageMonitoredWarning`); another controller's card; a choice of ability or of supported side; the first rotated psi supporter; rotation costs; media permission, Sneak Attack, psychedelic cards, combat trauma, relationship aftermaths, fleet response participation, Homunculus, conflict entry policies and mines.
- **Harness.** The probes `participate`, `participateFulfilling`, `attackMonitored`, `monitoredSupportCheckpoint`, `monitoredDeclarationPreflight`, `monitoredDeclaredTargets` and `monitoredClosingAction` are new.
- **Result** (`.b5-experiments/spine-20261125/spine17-monitored-fulfillment`, code commit `88aa251e`, the same 54 files and 2,118 tests):
  - the run `wide1` passed 2,104: 14 planner tests in `public-action-sandbox` and `turn-planning-agent` failed. Both files passed alone without the shadow (88 of 88). Under the shadow alone one still failed (`planner1`, below). The counts are `wide1` with those two files taken from `planner1` (`merged`);
  - setup 9,346 of 9,346; match starts 1,828 of 1,832, as before;
  - gameplay commands compared: 7,374, of which 5,276 match (was 5,132); 0 divergences, projections included;
  - `monitoredDeal` 10 of 10 (was 6); `action:support` 131 of 181 (was 0); `action:oppose` 9 of 23 (was 0);
  - `attack:` 827 of 951, `pass` 161 of 197, `declare` prompt answers 254 of 270, as before;
  - new probes: `participate` 646 of 728 and `participateFulfilling` 646 of 728 (guards), `monitoredSupportCheckpoint` 505 of 507, `monitoredDeclaredTargets` 258 of 264, `monitoredClosingAction` 1,768 of 1,978, `attackMonitored` 180 of 518, `monitoredDeclarationPreflight` 5 of 9; no probe diverged. The unmatched calls of the last three include breaches, where TypeScript throws the warning.
- **The planner failure.** In `planner1`, under the shadow with only those two files, `public-action-sandbox`'s native follow-up recruit still failed, at 5.4 s against its 5 s deadline. It passed under the shadow with the probes off (`flake1`, 49 of 49), and with all probes on and that test's deadline raised to 120 s (`deadline1`, 49 of 49; the test file restored and checked by hash). So the harness's added work meets the deadline; the answers do not differ. `planner1`, `flake1`, `deadline1` and `monitored3` ran while another session had uncommitted edits to the TypeScript engine in this folder (since committed as `2541d1d3` and `2c763992`); `wide1` ran on a clean `88aa251e`.
- **Monitored files** (`monitored3`, the five files of `monitored-files.txt`): 116 tests passed, 0 divergences; `monitoredDeal` 326 of 326 (was 320), gameplay 657 of 1,154 (was 613), `action:support` 25 of 42, `action:oppose` 4 of 12. The remaining monitored stops are `stageMonitoredWarning`: 2 `pass` and 2 declaration answers.
- **Rejection messages.** New rejections are "That participation is not legal.", "That ability cannot be used for this participation.", "That card cannot rotate for this action.", the canceled-action and Bogged Down messages; each was read against TypeScript's. Command results compare the message, and none differed. An instrumented run on two monitored files (`mutation3`, harness restored and checked by hash) logged every probed TypeScript throw there: Rust answered `Unsupported` to each except the 6 planted ones, with no differing message. The sample's probe throws were not logged; no probed call there had Rust answer where TypeScript threw.
- **Validation.** Planted errors were reported for an opposer's side (`participate`), the cleared fulfillment (`participateFulfilling`), a support shortfall, the attack ban's target kind and the due duties of a round close (`mutation1`), the preflight's single target (`mutation3`) and the declared targets (`mutation4`). The preflight and declared-target errors were each first missed: the preflight probe's card could not be declared, and the declared conflicts kept a voluntary initiator and no target. Both probes were fixed. The sources were restored and checked by hash.
- **Unverified:** most guards above never fired in a run; whether any compared command or probe raised a Psi Arbitrators prompt, as no count isolates it; leaders joining a fleet, for the same reason; and breaching actions, which stay unsupported. No full gate ran.
- **Not started:** the deal authorization prompt, the staged breach warning with confirm and cancel, and answering the Psi Arbitrators prompt.
- **Frontier** of support and opposition (64 not matching): `contingencyActionLegal` 19, activation options 10, `responseLorienPromotionOptions` and `responseLorienParticipation` 6, a choice of ability 5, a feint duty 4, `hasTensionOppositionDuty` 4, participant policies 3, an aftermath mechanism 3, `markedFleetSupport` 3, others 2 or less. The `pass` and declaration frontiers are those of the merge.
- **Proposed next parts:**
  1. `contingencyActionLegal` (19 support and opposition) and activation options (10, with 11 `pass` and 2 declaration answers).
  2. The attack command outside a conflict and the sponsor, play and activate actions, which hold most unmatched commands.
  3. The staged breach warning with confirm and cancel, then the deal authorization prompt.

**Phase 2 gameplay spine, milestone 18 (activation options), done (2026-11-27):** built on the milestone 15 and 16 merge, in parallel with milestone 17.

- **Activation loop** (`engine/activation_options.rs`): the loop of `collectActionOptions` over the cards whose ability may be offered, with `activationActorAllowed`, `sharedActivationAvailable`, `activatedChoiceHasTarget`, `activatedInfluenceCost` and `activatedTargetLegal`. The option it adds has an id and a label.
- **Whitelist.** Legality is translated for a fixed list of `ActivatedBehavior` fields and effect ops. An ability with any other field or op is `Unsupported`, so an untranslated clause of the predicate cannot be skipped.
- **Previews are not translated.** An option that TypeScript would give a preview is refused by card or field name: the planned quotes (Quadrant 14 and others), fixed support and mark search, character opportunities, recovery choices, paid and rotating development, weapon suppression and ability payment.
- **Guarded, by name:** continuity cards, source restrictions, state and faction targets, boost restrictions, a character credit row, another seat's fleet rotation, foreign fleet authority and a recent unrest increase.
- **Harness.** The probes `activatedTargetLegal` (each board ability against board cards, conflicts and no target; at most 16 abilities per state), `sharedActivationAvailable` and `actionOptionsReadied` (`actionOptions` with the board readied and 30 more influence) are new.
- **Result** (`.b5-experiments/spine-20261125/spine18-20261127/wide1`, the same 54 files and 2,118 tests, without milestone 17):
  - 2,117 tests passed. The planner test that failed in milestone 16's samples (`public-action-sandbox`, the native follow-up recruit) failed again and passed alone, 49 of 49 (`flake1`);
  - setup 9,346 of 9,346; match starts 1,828 of 1,832, as before;
  - gameplay commands compared: 7,374, of which 5,139 match (was 5,132); 0 divergences, projections included;
  - `attack:` 831 of 951 (was 827); `pass` 162 of 197 (was 161); `declare` prompt answers 256 of 270 (was 254);
  - `monitoredDeal` 6 of 10, `lead` 0 of 14, `sponsor`, `play` and `activate` 0, as before;
  - probes: `actionOptions` 1,770 of 1,869, `actionOptionsReadied` 1,762 of 1,869, `activatedTargetLegal` 703 of 1,281, `sharedActivationAvailable` 205 of 476. The rest are guards; no probe diverged.
- **Why the counts moved little.** The activation-option stop was on 412 gameplay commands. Most of them now reach the next untranslated step: `resolveActionNative` for an action other than pass (1,307, was 1,008) and `withNativeCharacterActor` (267, was 240).
- **Frontier of activation stops:** an untranslated ability field 35 and effect op 8, the planned quote 17, `abilityDevelopmentPreview` 5, a source restriction 4, `characterOpportunityPreviews` 3. A separate run on the three files with most field and op stops (`map2`) named them: `retrieveTopNamedDiscard`, `orderedDiscard`, `casteConversions` with `targetTypes`, `targetActorRace` with `targetNonAmbassadorCharacter`, `drawKeepOrder`, `selfDamageRestoreFloor` and `targetAttachedHost`.
- **Frontier** of `attack:` (120): attacks outside a conflict 38, activation ability fields 9, `characterRetrievalLegal` 7, a participation character mechanism 6, `promptFleetWithdrawal` 6, special attacks 5, a character's follow-up choice 5, others 3 or less.
- **Frontier** of `pass` (35): activation effect ops 8, `eventRotationCandidates` 8, `eventAdditionalTargetLegal` 4, `markNeutralized` 3, Nanotech Plague victory 3, others 2 or less.
- **Validation.** Planted errors were reported for the option's label (`actionOptions` and 3 commands), the excluded self target (`activatedTargetLegal`) and a source's rotation checks (`sharedActivationAvailable`), run `mutation1`. The source was restored and checked by hash.
- **Rejection messages.** The translation adds no rejection.
- **Unverified:** the three planted errors cover three clauses only. It was not checked whether any run reached a used once-per-turn ability, an influence floor, enough aftermath copies, a Crusade pile, a repairable Drakh or Shadow fleet, a participating target or another seat's rotation answering yes. No preview guard was checked against a TypeScript preview. No full gate ran.
- **Not started:** the Action round's `lead` answer. Milestone 17 rewrote the lines it needs (`resolve_action` and `with_native_character_actor`), so it was left for after the merge.
- **Proposed next parts:**
  1. After the milestone 17 merge, the `lead` answer, then the `activate` answer (`beginActivate`) and `sponsor`, which are now the largest stop.
  2. The planned-quote and development previews.
  3. The named ability fields and ops.
- **Merged with milestone 17** (`.b5-experiments/spine-20261125/merge17-18-20261127/wide1`, the same 54 files and 2,118 tests, after Codex's Psi Corps Intelligence guard `aaacd1f4`): setup 9,346 of 9,346; match starts 1,828 of 1,832; gameplay commands 5,293 of 7,374 (was 5,132 after the milestone 15 and 16 merge); 0 divergences, projections included; `attack:` 832 of 951; `pass` 162 of 197; `monitoredDeal` 10 of 10; `declare` prompt answers 256 of 270; `support:` 136 of 181; `oppose:` 13 of 23; `lead`, `sponsor`, `play` and `activate` 0; no probe diverged. 2,116 tests passed; the two that failed (`public-action-sandbox`: the native follow-up recruit, and lead-then-participate plans) passed when the file ran alone with the shadow (49 of 49, `sandbox-alone`). Milestones 19 (`lead`) and 20 (`activate`) start from this merge.

**Phase 2 gameplay spine, milestone 19 (the `lead` answer), done (2026-11-27):** built on the milestone 17 and 18 merge (`59876090`), in parallel with milestone 20 (the `activate` answer).

- **Command** (`engine/action_resolve.rs`): a `lead:` answer runs under its character performer and takes the same checks as support and opposition before `lead` (`engine/opportunity.rs`, until now reached only by the lead preview).
- **Shared participation entry.** The preview's own copy of `applyParticipationEntry` for a joining leader is gone; a lead uses the shared one, which records a recovery participant that the copy refused as untranslated.
- **Added for a real match.** An unstuck-in-time leader is rejected with TypeScript's message, and a live foreign character action is `Unsupported`: a planning world holds neither.
- **Guarded, by name (as the preview already was):** another controller's fleet (Officer Exchange), Alyt, a non-fleet (Syria Planum), a diplomacy leader, defensive leadership, fast transport, a Theo grant, Chain of Command, a global entry ban, Irrelevant, Master Manipulation and Media permissions, a feint duty, a leader's participation text, a rotation cost and a monitored fulfillment. The `ongoing-lead`, `defensive-leadership` and `officer-exchange-lead` prompts are not translated.
- **Harness.** The probes `lead`, `leadReadied` (leader and fleet readied) and `leadCommitted` (the fleet also supporting a conflict) are new.
- **Result** (`.b5-experiments/spine-20261125/spine19-20261127/wide1`, code commit `f9858e39`, the same 54 files and 2,118 tests):
  - all 2,118 tests passed;
  - setup 9,346 of 9,346; match starts 1,828 of 1,832, as before;
  - gameplay commands compared: 7,374, of which 5,307 match (was 5,293); 0 divergences, projections included;
  - `lead` 14 of 14 (was 0); `pass` 162 of 197, `declare` prompt answers 256 of 270 and `attack:` 832 of 951, all as before; `monitoredDeal` 10 of 10;
  - probes: `lead` 254 of 265, `leadReadied` 247 of 265, `leadCommitted` 172 of 187, `actionOpportunityOptions` 173 of 177. The rest are guards; no probe diverged, and the lead probes recorded no TypeScript error that Rust answered differently.
- **Frontier** of `lead`: empty on this sample. The lead probes stop at activation ability fields, `contingencyActionLegal`, a united fleet's participation and per-source actions.
- **Frontier** of all gameplay commands: `resolveActionNative` for another action 1,257, playing an aftermath 245, `withNativeCharacterActor` 109, `enhancementAttachmentLegal` 77, attacks outside a conflict 38, activation ability fields 35.
- **Frontier** of `attack:`: attacks outside a conflict 38, activation ability fields 9, `characterRetrievalLegal` 7, `promptFleetWithdrawal` 6, a participation character mechanism 6, a character's follow-up choice 5, special attacks 5, others 3 or less.
- **Frontier** of `pass`: activation effect ops 8, `eventRotationCandidates` 8, `eventAdditionalTargetLegal` 4, `markNeutralized` 3, Nanotech Plague victory 3, others 2 or less.
- **Validation.** Planted errors were reported for the leader's sustain flag (all three lead probes and 4 commands, run `mutation1`) and for the commitment's side seat (`leadCommitted` only, run `mutation2`; in `mutation1` the earlier difference hid it). The source was restored and checked by hash. Clippy (plain and `--all-targets`) and the 153 crate tests passed.
- **Flake.** The first targeted run (`quick1`, every state probed) failed two planner tests in `public-action-sandbox`, one of them a lead-then-participate plan; the file passed alone without the shadow, 49 of 49 (`flake1`), and in `wide1`.
- **Unverified:** whether any compared command led into a conflict (only `leadCommitted` is known to), and whether any run reached the unstuck rejection, the foreign-action guard or a recovery participant on a lead. No full gate ran.

**Phase 2 gameplay spine, milestone 20 (the `activate` answer), done (2026-11-27):** built on the merge of milestones 17 and 18, in parallel with milestone 19.

- **The answer** (`engine/activation_command.rs`): `beginActivate`, `beginActivateWithChoice` and the generic path of `finishActivate`, with the prompts for an ability choice, a target and aftermath copies, the payment of influence during an action, the cost rotation, the sustained boost and the draw-and-keep prompt. A character's follow-up choice now records its performer (`characterActionActor`) instead of stopping; answering such a choice is still refused.
- **Effect ops** (`conflict_rewards.rs`): `drawCards`, `addConstructionToken`, `bankSponsorshipDiscount`, `grantCombatRestriction`, `grantAbilityConversion`, the one-conflict `highest` participation policy and `addMark`; a group source's targets are recorded.
- **Legality** (milestone 18's whitelist): `targetActorRace`, `targetNonAmbassadorCharacter`, `targetTypes`, `casteConversions`, `drawKeepOrder`, `participationPolicy` and `retrieveTopNamedDiscard`. Foreign fleet authority for an activation is translated too: it is the defense treaty check, which already existed.
- **Performer records.** `resolveAction` reads `actionOptions` for its performer records when they are stale, which a freshly loaded state always is. That read now skips the option previews (`offers_only`), which no record depends on, so an untranslated preview elsewhere on the board no longer stops an answer. Prompts and probes compute previews, and guard them, as before.
- **Guarded, by name:** every other ability field and op; continuity cards; the other boost kinds, recipients and amounts, and a boost that neutralizes its source; credit chips, corporations, corporate debts and copied events in a payment; rotation costs; lasting or first-bonus-suppressed marks, Unsung Hero, Shadowwatch, doom marks and Temporary Aid.
- **Harness.** The probes `beginActivate` and `beginActivateReadied` call `beginActivate` on a copy for each card with an ability (as the board stands, and readied with 30 more influence).
- **Result** (`.b5-experiments/spine-20261125/spine20-20261127/wide1` in the `spine-activate-fcec18` worktree, code commit `3c4ef8de`, the same 54 files and 2,118 tests, without milestone 19):
  - 2,115 tests passed. The planner test `public-action-sandbox` native follow-up recruit failed and passed alone (`flake-alone`). Two tests, one in `rollback-copy-isolation` and one in `turn-planning-agent`, failed in the worktree both with and without the shadow (see below);
  - setup 9,346 of 9,346; match starts 1,828 of 1,832, as before;
  - gameplay commands compared: 7,374, of which 5,565 match (was 5,293 on the milestone 17 and 18 merge); 0 divergences, projections included;
  - `activate` 260 of 326 (was 0); `pass` 170 of 197 (was 162); `declare` prompt answers 256 of 270, as before; `attack:` 836 of 951 (was 832);
  - `action:support` 136 of 181, `action:oppose` 13 of 23 and `monitoredDeal` 10 of 10, as before; `lead` 0 of 14, `sponsor` 0 of 718 and `play` 0 of 376;
  - probes: `beginActivate` 145 of 168 match and 12 are guards, `beginActivateReadied` 131 of 168 and 23, `actionOptions` 1,789 of 1,873 (was 1,764 of 1,863), `actionOptionsReadied` 1,782 of 1,873, `activatedTargetLegal` 823 of 1,281 (was 703), `sharedActivationAvailable` 440 of 476 (was 205); no probe diverged.
- **Worktree module copies.** This worktree has no installed packages, so `@b5/*` imports resolve through the main checkout's `node_modules` links while relative imports read the worktree. The engine TypeScript was identical in both (the main checkout differed only in a catalog test and milestone 19's probes), so the comparison is unaffected, but a test that spies on a relative import patches a second copy. The two files pass, 47 of 47, with the aliases pointed at the worktree (`vitest.worktree.config.mjs`, `flake-alone-worktree`).
- **Frontier** of `activate` (66 not matching): a legality field 13 and op 8, a command op 8 and field 3, `abilityDevelopmentPreview` 7, `per-source actions` 6, participant policies 5, a boost recipient or amount 5, a boost that neutralizes its source 4, `crusade draw` 3, a feint duty 2, a marked fleet duty 1, a source restriction 1. The instrumented run `rank1` (on a working version before the last additions) named, among the fields and ops still refused: `selfDamageRestoreFloor`, `requireConflictBabylonLoss`, `requireConflictIsBabylon4`, `blankParticipantWeapons`, `targetAttachedHost`, `responseCard`, `continuityCard`, and for running only `repairPerBaseMilitary`, `raiseTensionRace` and `retrieveTopNamedDiscard`.
- **Frontier** of `pass` (27): `eventRotationCandidates` 8, `eventAdditionalTargetLegal` 4, `markNeutralized` 3, Nanotech Plague victory 3, others 2 or less. The activation-op stop on 8 `pass` commands is gone.
- **Validation.** Planted errors in the boost amount and the ability-choice prompt were reported by both new probes (4 and 11 calls) and by 65 commands on the two files (`mutation1`). The source was restored and checked by hash. Clippy, plain and `--all-targets`, reported nothing, and `cargo test` passed 153 tests.
- **Rejection messages.** The new rejections were read against TypeScript's as they were translated. Command results compare the message, and none differed; no run logged the messages of probed throws.
- **Unverified:** no count says which new branches the compared commands or probes reached, so any of the new ops, payment checks and guards may be unexercised; the `existingAbilitiesOnly` boost in particular did not reduce the boost guard. The planted errors cover two clauses only. No full gate ran.
- **Not started:** answering `activate-choice`, `activate-target`, `aftermath-copies` and `location-draw-keep`, which no sampled command does.
- **Proposed next parts:**
  1. The `sponsor` and `play` answers, now the largest stop.
  2. The answers to the activation prompts.
  3. The remaining ability fields and ops, and the development preview.
- **Merged with milestone 19** (`.b5-experiments/spine-20261125/merge19-20-20261127/wide1`, the same 54 files and 2,118 tests): setup 9,346 of 9,346; match starts 1,828 of 1,832; gameplay commands 5,579 of 7,374 (was 5,293 after the milestone 17 and 18 merge); 0 divergences, projections included; `lead` 14 of 14; `activate` 260 of 326; `attack:` 836 of 951; `pass` 170 of 197; `declare` prompt answers 256 of 270; `monitoredDeal` 10 of 10; `sponsor` 0 of 718 and `play` 0 of 376; no probe diverged. 2,116 tests passed; the two that failed (`public-action-sandbox`: the native follow-up recruit; `turn-planning-agent`: not labeling 20 a win when native victory rules reject it) passed when both files ran alone with the shadow (88 of 88, `planners-alone`). Merge conflicts in `action_resolve.rs` (the dispatch guard now excludes `lead:`, `attack:` and `activate:`) and `probe.rs` (both probe sets kept) were resolved by keeping both sides.

**Phase 2 gameplay spine, milestone 21 (the `sponsor` answer), done (2026-11-27):** built on the merge of milestones 19 and 20, in parallel with milestone 22 (activation prompt answers).

- **The answer** (`engine/sponsor_command.rs`): `beginSponsor`, the sponsor-pick, destination and faction-enhancement prompts and their answers, and `finishSponsor` with the payment, the allowance consumption, the sponsor's rotation, agenda replacement and what follows the entry.
- **Entering play** (`engine/entry.rs`): `enterPlay` for the method `sponsor`, with the existing `continuityEntry`. Clauses only particular cards reach are guarded by name.
- **Payment, for `play` to reuse** (`engine/card_payment.rs`): `must_control_hand`, `pay_influence` (either round) and `rotate_for_cost`. `reaction_card_payment` and `prepare_dark_legacy_guard` (`declare_card.rs`) are now shared. `reaction_card_payment` now pays through `pay_influence`, so a declaration can also pay during the Action round.
- **After the entry.** The `characterSponsored` response window opens and its decline is answered. `resolveOption` runs an answer under the recorded performer for that window only (milestone 22 translates the general case). A reveal is not translated.
- **Not translated, by name:** sponsorship action events and alternate prices, enhancement hosts and attachment, shared fleets, ISA relays, free entries, the Good Press, location, acolyte, Vorlon Dreams and OQM offers, variable and Shadow Mark payments, Sprach, Talia and Something in the Air, and giving Shadow or Vorlon Marks to the ambassador.
- **Harness.** The probes `beginSponsor`, `finishSponsor` and their readied variants run on a copy for hand cards.
- **Result** (`.b5-experiments/spine-20261125/spine21-20261127/wide1` in the `spine-sponsor-573a23` worktree, code commit `04b75588`, the same 54 files and 2,118 tests, without milestone 22):
  - 2,112 tests passed and 6 failed in three planner and rollback files. Run alone, 3 of the 96 tests of those files still failed (`flake-alone`); with `@b5/*` pointed at the worktree all 96 passed (`flake-alone-worktree`);
  - setup 9,346 of 9,346; match starts 1,828 of 1,832, as before;
  - gameplay commands compared: 7,368 (6 fewer than before, cut by the failed tests), of which 6,085 match (was 5,579); 0 command divergences, projections included;
  - `sponsor` 511 of 717 (was 0); `play` 0 of 376; `activate` 260 of 326; `pass` 169 of 196 (the same 27 unmatched); `attack:` 836 of 951; `lead` 14 of 14; `declare` prompt answers 254 of 268; `monitoredDeal` 10 of 10;
  - probes: `beginSponsor` 5,638 of 5,645 match and 6 are guards, `finishSponsor` 11,430 of 11,441 and 9, the readied variants the same; none diverged.
- **A probe divergence from earlier code.** `planningCardView` (2 of 2,913) and `planningCardViewHarmed` (8 of 11,652) miss Strife marks. A build from before this milestone diverges identically (`pcv-oldaddon`), and removing this milestone's probes changes nothing (`pcv-without`). The earlier merge sample did not report it; why is not known. An uncommitted edit of `visible_applied_marks` in the main checkout, not part of this milestone, matched the one file tried (`pcv-mainaddon`).
- **Frontier** of `sponsor` (206): `enhancementAttachmentLegal` 82, `offerElderLocationRotate` 58, `homeworldReplacementLegal` 21, `agendaRoundEnter` 14, an ambassador mark on entry 5, `typedSponsorshipMatches` 4, `offerAcolyte` 4, a source restriction 4, others 3 or less.
- **Frontier** of `play` (376): all `resolveActionNative` for another action.
- **Frontier** of all gameplay commands: another action 433, playing an aftermath 245, `enhancementAttachmentLegal` 82, `withNativeCharacterActor` 68, `offerElderLocationRotate` 60, attacks outside a conflict 38, `homeworldReplacementLegal` 26.
- **Frontier** of `activate`: ability fields 13 and ops 8 and 8, `abilityDevelopmentPreview` 7, `per-source actions` 6. Of `attack:`: outside a conflict 38, ability fields 9. Of `pass`: as after milestone 20, apart from single stops.
- **Validation.** Planted errors in the sponsor-pick prompt and the sponsorship log line were reported by all four new probes and by 123 commands (`mutation1`). The source was restored and checked by hash. Clippy, plain and `--all-targets`, reported nothing, and `cargo test` passed 153 tests.
- **Rejection messages.** The new rejections were read against TypeScript's; the probes' thrown messages were not logged.
- **Unverified:** the planted errors cover two strings only, and none was planted in the entry resets, the payment or the response decline. No count says which entry guards or rejections the compared commands reached. No sampled command answered `sponsor-pick`, `sponsor-destination` or `enhance-faction`, so those answers are untested apart from `finishSponsor` itself. No full gate ran.
- **Proposed next parts:**
  1. The `play` answer.
  2. `enhancementAttachmentLegal` and the attach prompts.
  3. `offerElderLocationRotate` and `homeworldReplacementLegal`.

**Phase 2 gameplay spine, milestone 22 (the answers to activation prompts), done (2026-11-27):** built on `e12080f1`, in parallel with milestone 21 (the `sponsor` answer). Code commit `3f097745`.

- **Answers** (`engine/activation_answers.rs`): `activate-choice`, `activate-target`, `aftermath-copies`, `location-draw-keep` and `location-damage-restore`. A choice that stored a character action actor now runs under it (`resolve_option`), which milestone 20 refused.
- **Ability fields and ops:** `selfDamageRestoreFloor` (its prompt, the self damage and the influence restore) and `repairPerBaseMilitary` (with `removeDamage` as a repair and `restoreAppliedInfluence`).
- **Sustained boosts:** the ambassador, all-named and target recipients, the target mark, half-Psi and per-ability amounts, the nonzero kind, and the legality clauses for a target trait, source Psi, an exclusive key and an Intrigue target (`sustainedActions`).
- **Development preview:** `abilityDevelopmentPreview` without a leader target, on activate options and target options, for non-Leadership gains.
- **Guarded, by name:** a Leadership gain with a target, assistant bonuses, the `suppressStrife`, `readyLock`, `sheridanMarks` and `pacification` boost kinds, neutralizing the boost source, command damage protection, `discardAftermathsOnHostFullyRepaired`, and `removeDamage` by healing. `retrieveTopNamedDiscard` and `raiseTensionRace` are still not run (they need the retrieval response window and `setTension`).
- **Harness.** The probe `activationAnswer` activates each card with an ability on the readied board and answers up to three prompts, with two option offsets and with a stale source. `abilityDevelopmentPreviewBoard` asks the preview without a leader.
- **Result** (`.b5-experiments/spine-20261125/spine22-20261127/wide2` in the `spine-activation-prompts-27ceca` worktree, the same 54 files and 2,118 tests, without milestone 21, TypeScript from the worktree):
  - 2,117 tests passed. The planner test `public-action-sandbox` native follow-up recruit failed and the file passed alone with the shadow, 49 of 49 (`flake1`);
  - setup 9,346 of 9,346; match starts 1,828 of 1,832, as before;
  - gameplay commands compared: 7,374, of which 5,597 match (was 5,579 after the milestone 19 and 20 merge); 0 divergences, projections included;
  - `activate` 275 of 326 (was 260); `discard-command-order` 34 of 57 (was 31); `pass` 170 of 197, `declare` prompt answers 256 of 270, `attack:` 836 of 951, `lead` 14 of 14 and `monitoredDeal` 10 of 10, as before; `sponsor` 0 of 718 and `play` 0 of 376;
  - probes: `activationAnswer` 410 of 504 match and 45 are guards, `abilityDevelopmentPreviewBoard` 184 of 185, `beginActivate` 149 of 168 (was 145), `beginActivateReadied` 137 of 168 (was 131), `actionOptions` 1,793 of 1,873, `activatedTargetLegal` 851 of 1,281 (was 823), `sharedActivationAvailable` 444 of 476 (was 440); no probe diverged.
  - Five telepath and boost files (233 tests, `telepath2`): 0 divergences and no probe diverged; `activationAnswer` 411 of 522 and `abilityDevelopmentPreviewBoard` 165 of 178.
- **Main checkout TypeScript.** A worktree's `@b5/*` imports load the main checkout. Someone's uncommitted host printed-marks change appeared there during this milestone (19:39), so `wide1` and `telepath1` reported `planningCardView` Strife and Destiny differences with no command divergence. `wide2`, `telepath2` and `flake1` alias `@b5/*` to the worktree (`run-worktree.sh`, `vitest.worktree.config.mjs`) and show none. `rank1`, `quick1`, `mutation1` and `mutation2` used the plain config.
- **Frontier** of `activate` (51 not matching): a legality field 10 and op 8, per-source actions 6, participant policies 5, a command op 4 and field 3, a boost that neutralizes its source 4, `crusade draw` 3, a Leadership development preview 3, a feint duty 2, others 1. A ranking run (`rank1`) named, among the fields and ops still refused: `orderedDiscard`, `responseCard`, `continuityCard`, `requireConflictIsBabylon4`, `requireConflictBabylonLoss` with `conflictTypes`, `blankParticipantWeapons`, `targetAttachedHost`, the tension and unrest reversal ops, and for running only `retrieveTopNamedDiscard` and `raiseTensionRace`.
- **Frontier** of `pass` (27): `eventRotationCandidates` 8, `eventAdditionalTargetLegal` 4, `markNeutralized` 3, Nanotech Plague victory 3, others 2 or less.
- **Validation.** A planted error in the target answer was reported by `activationAnswer` (26 calls, `mutation1`), and one in the development preview's price by `abilityDevelopmentPreviewBoard` (150 calls), the activation probes and commands (`mutation2`). `mutation1` answered all five flows: target 70, aftermath copies 29, kept draw 33, damage restore 20, ability choice 8 (`reach.log`). The source was restored and checked by hash. Clippy, plain and `--all-targets`, reported nothing, and `cargo test` passed 153 tests.
- **Rejection messages.** The new rejections were compared with TypeScript's by hand as they were translated. The probe reached the stale-target one; no run is known to reach the others.
- **Unverified:** no planted error covers the new boost recipients, amounts or restrictions, `repairPerBaseMilitary`, the self damage or an answer under a stored character actor, and no count says which of them the compared commands reached. The aftermath, draw and restore answers have no planted error of their own. No full gate ran.
- **Proposed next parts:**
  1. Conflict-target abilities (`activatedTargetLegal`'s conflict clauses), the largest of the remaining activation fields.
  2. `retrieveTopNamedDiscard` with the retrieval response window, and `raiseTensionRace` with `setTension`.
  3. A boost that neutralizes its source (`markNeutralized` with sustained actions).
- **Merged with milestone 21** (`.b5-experiments/spine-20261125/merge21-22-20261127/wide1`, the same 54 files and 2,118 tests, run in a clean worktree with `@b5/*` aliased to its own sources because the main checkout had uncommitted engine edits): setup 9,346 of 9,346; match starts 1,828 of 1,832; gameplay commands 6,109 of 7,374 (was 5,579 after the milestone 19 and 20 merge); 0 divergences, projections included; `sponsor` 512 of 718; `activate` 275 of 326; `lead` 14 of 14; `attack:` 836 of 951; `pass` 170 of 197; `declare` prompt answers 256 of 270; `play` 0 of 376; no probe diverged, so the `planningCardView` Strife-mark divergence milestone 21 saw did not occur with the aliased sources. 2,115 tests passed; the three that failed (`public-action-sandbox`: the native follow-up recruit; `turn-planning-agent`: not labeling 20 a win, and the recruit-then-support declaration) passed when both files ran alone with the shadow (88 of 88, `planners-alone`). Conflicts: `resolve_option` takes milestone 22's general performer path (`with_native_character_actor` already falls back when the card changed entry), the declarations flow list keeps both milestones' flows, `probe_ready_board` stays `pub(crate)`, and both probe sets are kept.

**Phase 2 gameplay spine, milestone 23 (the `play` answer), done (2026-11-28):** built on `2677aeba` (the milestone 21 and 22 merge `f6fbfdc1` plus two attachment-mark commits), in parallel with milestone 24 (the rest of `sponsor`). Code commit `9c4d1222`.

- **The answer** (`engine/play_command.rs`): `beginPlay` with its conflict, faction and card target prompts, and the part of `finishPlay` a play without further answers runs: the checks, the chosen-influence prompt (Military Strength, Fireball, next-turn investment and the two elder aids), the payment, the effects, the event play record, the discard and what follows. `eventAdditionalTargetLegal`, `ordinaryEventTargets` and `damageEventTargetLegal` are translated where they need no untranslated helper. `finalizeEventApplications` (`post_dispatch.rs`) is translated, which also runs after other commands.
- **Payment.** An Action Round payment inside an event now records the event on its receipt and what the event's controller applied (`noteEventApplication`); `reactionCardPayment` pays an event as itself and records its entry costs.
- **Effect ops** (`conflict_rewards.rs`): `turnRule` (not `next-card-saving`), `scheduleDrawObligation`, `discardEnhancementReversibly` and `promoteReversibly` (neither for a stored card), and the printed Military payment. These branches skip the Shadow War check, as TypeScript's do.
- **Legality now reached.** `eventPlayLegal` refused any candidate target before, which hid that four clauses also need an affordable target (ready action, ready own fleet, printed cost and current ability payments, and the highest or full-ability policies). It now tests the price, and judges the event strength conflict and required faction marks.
- **Guarded, by name:** reversals, event modes, sponsorship action events, selections, rotation costs, mark costs, negation windows, copied events, every other prepared event kind, other chosen influences, other previews and effect ops, and any `eventAdditionalTargetLegal` clause that needs an untranslated helper. The answers to the prompts a play opens (`target`, `event-chosen-influence` and the rest) are not translated.
- **Harness.** The probes `beginPlay`, `finishPlay` (no target, conflicts, ambassadors and board cards) and their readied variants run on a copy for hand events.
- **Result** (`.b5-experiments/spine-20261125/spine23-20261127/wide3` in the `spine-play-033daf` worktree, the same 54 files and 2,118 tests, without milestone 24, TypeScript from the worktree):
  - 2,117 tests passed. The planner test `public-action-sandbox` native follow-up recruit failed and the file passed alone with the shadow, 49 of 49 (`flake1`);
  - setup 9,346 of 9,346; match starts 1,830 of 1,832 (was 1,828 in the merge sample; which change moved it was not checked). The earlier counts below are that sample's, taken before the two attachment-mark commits;
  - gameplay commands compared: 7,374, of which 6,292 match (was 6,109); 0 divergences, projections included;
  - `play` 179 of 376 (was 0); `sponsor` 512 of 718, `activate` 275 of 326, `attack:` 836 of 951, `lead` 14 of 14 and `monitoredDeal` 10 of 10, as before; `pass` 174 of 197 (was 170); `declare` prompt answers 256 of 270, as before;
  - probes: `beginPlay` 1,803 of 1,890 match and 80 are guards, `beginPlayReadied` 1,804 and 84, `finishPlay` 2,334 of 10,903 and 8,504, `finishPlayReadied` 2,389 and 8,477 (most of those offer a target the effect cannot apply to), `eventPlayLegal` 2,170 of 2,181 (was 2,151), `actionOptions` 1,813 of 1,873 (was 1,793); no probe diverged.
- **Frontier** of `play` (197): `reversalChoices` 47 (Not Meant to Be), `damageEventSources` 21, other effect ops 14, `eventRotationCandidates` 14, `sponsorActionTargets` 12 and `beginSponsorActionEvent` 8, `eventAdditionalTargetLegal` 12 (a player's enhancement or gains), `combatEventAttacks` 10, `ledFleetIds` 8, `substitutedInfluenceFloor` 7, `eventModes` 6, negation windows 5, `readyTargetLegal` 5, others 4 or less.
- **Frontier** of all gameplay commands: playing an aftermath 245, `enhancementAttachmentLegal` 82, `withNativeCharacterActor` 68, `offerElderLocationRotate` 60, another action 53, `reversalChoices` 47, attacks outside a conflict 38. Of `sponsor`: as after milestone 21. Of `activate`: ability fields 10 and ops 8, per-source actions 6, participant policies 5. Of `attack:`: outside a conflict 38, ability fields 9.
- **Divergences found and fixed on the way:** an event that lacked an affordable target was offered as playable (one command); an event payment recorded no entry cost (26 probe calls); a removal that lowers the Shadow War threshold started the war before the play was logged (one command).
- **Validation.** Planted errors in the target prompt and the play log line were reported by all four probes and by 32 commands on four files (`mutation1`). The source was restored and checked by hash. Clippy, plain and `--all-targets`, reported nothing, and `cargo test` passed 153 tests.
- **Rejection messages.** The new rejections were compared with TypeScript's by hand as they were translated; the probes' thrown messages were not logged.
- **Unverified:** the planted errors cover two strings only; none was planted in the payment records, the new effect ops, event finalization or the legality changes. No count says which new ops, rejections or guards the compared commands reached. No full gate ran.
- **Proposed next parts:**
  1. The answers to the play prompts (`event-chosen-influence` 65 and `target` 67 sampled commands, then `event-strength-choice` 14 and `player-intervention-prevent` 15).
  2. Event reversal (Not Meant to Be).
  3. The damage events' sources and rotation costs, then sponsorship action events.

**Phase 2 gameplay spine, milestone 24 (the remaining `sponsor` stops), done (2026-11-28):** built on `2677aeba`, in parallel with milestone 23 (the `play` answer). Code commit `e1bb6f14`.

- **Attachment legality** (`engine/attachment_legality.rs`): `enhancementAttachmentLegal` and `enhancementHostLegal`, used by the sponsorship price (recalled, cost from the host, host discounts), `enhancementSponsorLegal` and `canSponsor`. A shadow-tech attachment from hand that passes the cheap refusals is guarded, and `ancientSponsorshipAvailable` now refuses when a legal host exists.
- **First One locations** (`engine/marked_plays.rs`): the offer, its `elder-location-rotate` answer, the influence gain (with the persisted record under a gain limit) and the pump's automatic answer. Contacts and mages stay guarded.
- **Other stops:** the Multiple Homeworld replacement options (listed, not resolved), `agendaRoundEnter` (a species choice and a Forging threshold are guarded), the ambassador mark on a location's entry, and the filtering of used typed sponsorship discounts.
- **Shared helpers changed:** `rotate_location_for_effect` added to `card_payment.rs`; `record_benefit_with` (the `persist` flag) added in `conflict_rewards.rs`, where `additional_conflict_income_forbidden` is now `pub(crate)`; the flow list and one dispatch block in `declarations.rs`; the `elder-location-rotate` step in `pump.rs`; `assist.rs::assistant_for` now `pub(crate)`; `attachment_and_replacement_guards` (`action_options.rs`) now takes the collected options.
- **Harness.** New probes: `enhancementAttachmentLegal`, `homeworldReplacementLegal`, `agendaRoundEnter`, `elderRotation`, and `sponsorAnswer`, `sponsorAnswerDestination`, `sponsorAnswerFaction`, which sponsor a hand card and answer the prompts. The last two give the card a catalog definition that opens the prompt.
- **Result** (`.b5-experiments/spine-20261125/spine24-20261127/wide1` in the `spine-sponsor-rest-1b810b` worktree, the same 54 files and 2,118 tests, without milestone 23, `@b5/*` aliased to the worktree):
  - 2,117 tests passed. The planner test `public-action-sandbox` native follow-up recruit failed and the file passed alone with the shadow, 49 of 49 (`flake1`);
  - setup 9,346 of 9,346; match starts 1,828 of 1,832, as before;
  - gameplay commands compared: 7,374, of which 6,211 match (was 6,109); 0 divergences, projections included;
  - `sponsor` 612 of 718 (was 512); `play` 0 of 376; `activate` 275 of 326; `pass` 170 of 197; `attack:` 836 of 951; `lead` 14 of 14; `declare` prompt answers 256 of 270; `monitoredDeal` 10 of 10;
  - no sampled command answered `sponsor-pick`, `sponsor-destination`, `enhance-faction`, `elder-location-rotate` or a response prompt; only the probes reach those answers;
  - probes: `sponsorAnswer` 16,875 of 16,881 match and 6 are guards, `sponsorAnswerDestination` 4,881 of 5,568 and 687 (the card's own entry op), `sponsorAnswerFaction` 5,568 of 5,568, `beginSponsor` 5,659 of 5,662 and its readied variant the same, `finishSponsor` 11,475 of 11,475 and its variant, `elderRotation` 1,932 of 1,932, `enhancementAttachmentLegal` 216 of 216, `homeworldReplacementLegal` 23 of 23, `agendaRoundEnter` 7 of 9 and 2; no probe diverged.
- **Frontier** of `sponsor` (106): `beginSponsor: an enhancement host` 67, `promptAttachEnhancementToCharacter` 10, an agenda round occurrence on a mark 5, `offerAcolyte` 4, a source restriction 4, a recent unrest increase 3, others 2 or less.
- **Frontier** of `play` (376): all `resolveActionNative` for another action.
- **Frontier** of all gameplay commands (1,163): another action 438, playing an aftermath 245, `withNativeCharacterActor` 68, `beginSponsor: an enhancement host` 67, attacks outside a conflict 38, `contingencyActionLegal` 23, an ability field 21, `per-source actions` 16.
- **Validation** (five files, the new probes only, after every command). The clean run reached the sponsor-pick, destination and faction-enhancement answers (`probes2.flows.jsonl`) and reported nothing (`probes3`). Planted errors in the three sponsorship answers, the host-control refusal, the agenda round data and the First One gain were each reported by their probe (`mutation1`, also 16 commands). The homeworld probe first missed its planted error because it only ever saw empty answers; after it was rewritten it reported 191 of 191 calls (`mutation2`). The sources were restored and checked by hash. Clippy, plain, `--all-targets` and `--all-features -D warnings`, reported nothing, and `cargo test` passed 153 tests.
- **A divergence from earlier code.** `phase4-enhancement-policies` (not in the sample), "Invisibility blocks the real attack command", diverges on the `attack:` command's commitments (Rust keeps 1, TypeScript 2). A kernel built from `2677aeba` diverges identically (`base-enhancement2`).
- **Rejection messages.** The two new ones (the First One rotation answer) were compared with TypeScript's by hand.
- **Unverified:** no planted error covers the host-dependent prices, the typed discount filter, the ambassador mark, the pump's automatic answer or the persisted gain-limit record. Most clauses of attachment legality have no case that is known to reach them. No full gate ran.
- **Trial merge with milestone 23** (`cdcb88c6`, `git merge-tree`, nothing merged): the one conflict among code files is `tools/kernel-parity/shadow-probes.ts` (keep both probe sets). The merged Rust tree passed `cargo clippy --all-targets` and 153 tests. This section was written after the trial, so this file may conflict too.
- **Proposed next parts:**
  1. The enhancement host choice and the attach prompts (77 of the remaining `sponsor` stops).
  2. The `attack:` divergence under Invisibility.
- **Merged with milestone 23** (`.b5-experiments/spine-20261125/merge23-24-20261128/wide1`, the same 54 files and 2,118 tests, run in a clean worktree with `@b5/*` aliased to its own sources): setup 9,346 of 9,346; match starts 1,830 of 1,832; gameplay commands 6,394 of 7,374 (was 6,109 after the milestone 21 and 22 merge); 0 divergences, projections included; `play` 179 of 376; `sponsor` 612 of 718; `activate` 275 of 326; `lead` 14 of 14; `attack:` 836 of 951; `pass` 174 of 197; `declare` prompt answers 256 of 270; `aftermath` 9 of 248; no probe diverged. 2,116 tests passed; the two that failed are in `public-action-sandbox`. The native follow-up recruit passed when the file ran alone (`sandbox-alone`). The lead-then-participate plan failed there too while milestones 25 and 26 were compiling (the test gives the planner a 5,000 ms deadline), and passed without the shadow and alone under the shadow (`lead-plans-alone`). The probe build took 7.7 hours under the same contention. Conflicts: the plan and `shadow-probes.ts`, both sides kept.

**Phase 2 gameplay spine, milestone 25 (playing an aftermath), done (2026-11-28):** built on `484bfb23` (the merge of milestones 23 and 24), in parallel with milestone 26 (the smaller action answers). Code commit `566ee139`.

- **The answer** (`engine/aftermath_play.rs`): the `aftermath:` answer, the target prompt and its answer, and `finishAftermathPlay` for a play without a further choice: the Status Quo and target rechecks, the surcharge payment, Unique use, the ops, the play record with the rule pack's `opsJson`, where the card goes (discard, or attached to its host with its lifetimes) and the advance to the next seat.
- **Targets** (`engine/aftermath_targets.rs`): `aftermathTargets` over `unprotectedAftermathTargets`, now used by `aftermathLegal`, which also judges the casualty settlements (a Soul Hunter who could pay is guarded) and the two Babylon 4 requirements.
- **Records.** `aftermathPlayContextId` is a new context field: benefit records and income carry the play, and a neutralization inside a play is not recorded for recovery.
- **Effect ops** (`engine/card_target_ops.rs`, `conflict_rewards.rs`): `continuousAbility`, `printedAbility`, `discardTarget`, `skipNextReady`, promotion and demotion of the target, the elder influence gains and losses, and the initiator's influence loss. The plain influence, unrest and power ops may now carry card targets.
- **Guarded, by name:** Valen's War, Kulan and fleet entries after a conflict, response toast, negation windows, cultural connections, resolution changes, casualty, surrender, benefit and other settlements, recovery, attack marks, combat consequences, chosen marks and abilities, learned participation and other developments, used-ability boosts, recovery services, special lifetimes, ambassador redirects, unsung diversions, ongoing promotions, and the other effect ops.
- **Harness.** New probes `playAftermath` and `playAftermathReadied` (a hand aftermath against a conflict ended won or lost on a copy, through its target prompt; some calls lend the card a catalog aftermath that chooses among targets) and `finishAftermathPlay` (the play with a given target).
- **Result** (`.b5-experiments/spine-20261125/spine25-20261128/wide2` in the main checkout, the same 54 files and 2,118 tests, without milestone 26, `@b5/*` aliased to the worktree):
  - 2,116 tests passed. Two planner tests of `public-action-sandbox` failed (the native follow-up recruit, and lead-then-participate plans) and the file passed alone with the shadow, 49 of 49 (`flake1`);
  - setup 9,346 of 9,346; match starts 1,830 of 1,832, as before;
  - gameplay commands compared: 7,374, of which 6,559 match (was 6,394 in the milestone 23 and 24 merge sample); 0 command divergences, projections included;
  - `aftermath` 174 of 248 (was 9); `play` 179 of 376, `sponsor` 612 of 718, `activate` 275 of 326, `pass` 174 of 197, `attack:` 836 of 951, `declare` prompt answers 256 of 270, `lead` 14 of 14 and `monitoredDeal` 10 of 10, all as before;
  - probes: `playAftermath` and its readied variant 446 of 480 match and 17 are guards each, `finishAftermathPlay` 373 of 390 and 13, `aftermathLegal` 28 of 29 and 1; no probe diverged.
- **Frontier** of `aftermath` (74): `prepareCasualtyAftermath` 31, other reward ops 10, `combatAftermathSeats` 8, `casualtySoulHunters` 6, card targets of an unlisted op 6, then 2 or less each.
- **Frontier** of all gameplay commands (815): `withNativeCharacterActor` 68, `beginSponsor: an enhancement host` 67, another action 58, `reversalChoices` 47, attacks outside a conflict 38, `prepareCasualtyAftermath` 31, `eventRotationCandidates` 24, other reward ops 24, `contingencyActionLegal` 23.
- **Validation** (`phase4-primitives` and `phase4-aftermath-actions`). A planted error in the play log line was reported by all three probes and by commands (`mutation1`); one in the `printedAbility` record by 2 commands (`mutation2`); one in the target prompt answer was missed until the probes lent a choosing aftermath, then reported by both `playAftermath` probes (`mutation3`). The sources were restored and checked by hash. Clippy, plain and `--all-targets`, reported nothing, and `cargo test` passed 153 tests.
- **A harness mistake found on the way.** The first `finishAftermathPlay` probe passed the original engine's card to the copy, which changed the live test state and showed as probe divergences and three test failures (`quick1`). Fixed before `quick2`.
- **Rejection messages.** The new rejections and log lines were compared with TypeScript's by hand; the probes' thrown messages were not logged.
- **Unverified:** no planted error covers the target filters, the casualty legality, the aftermath context on records, the attached lifetimes or most new ops. No count says which target kinds, ops, rejections or guards the compared commands reached. No sampled command answered an aftermath target prompt; only the probes reach it. No full gate ran.
- **Proposed next parts:**
  1. Casualty aftermaths (`prepareCasualtyAftermath`, `casualtyAftermath`, Soul Hunters), the largest aftermath stop.
  2. The remaining aftermath ops and combat consequences.

**Phase 2 gameplay spine, milestone 26 (the smaller Action Round answers), done (2026-11-28):** built on `484bfb23` (milestones 23 and 24 merged), in parallel with milestone 25 (playing an aftermath). Code commit `48a5f01e`.

- **Answers** (`engine/minor_actions.rs`): `assist` (both modes, species ambassadors), `heal`, `promote` with its sponsor pick, `action-duty`, `place` with `contingencyHosts` and the `attach-contingency` answer, `reveal-action` for a contingency that returns to hand, and `reveal-agenda`.
- **Replacement** (`engine/replacement.rs`): `replace`, `replace-free` and `replace-homeworld`, with `canNamedReplace`, `canFreeReplace`, the price, the transfers and `assignAmbassador`. `enterPlay` now takes the method `replace` as well as `sponsor` (`entry.rs::enter_play_by`).
- **Performers.** `resolveAction` no longer refuses an answer with a character performer; `withNativeCharacterActor` stops went from 68 to 0.
- **Action duties.** The menu option, the offer record when the Action prompt opens and the forfeited free draws at round end.
- **Menu.** The `reveal-action` options and the assist options of species ambassadors.
- **Guarded, by name:** Acolytes, Vorlon Dreams, loyalty bids, alternate prices, sponsorship action events and discount fleets on a promotion; Omen of Zog and the unrestricted-conflict test for contingency hosts; a damaging contingency reveal; chosen transfers, additional discard costs, Zathras, Citizen, Chrysalis, Disillusioned, contextual marks and blocked mark transfers on a replacement.
- **Not translated:** `drakh`, `promote-lorien` and `control-bid` (their menu code is still guarded), and the character replacement menu options, which carry outcome previews (`canNamedReplace`).
- **Harness.** New probes `assistAnswer`, `healAnswer`, `promoteAnswer`, `placeAnswer`, `replaceAnswer`, `homeworldAnswer`, `actionDutyAnswer`, `agendaRevealAnswer` and `contingencyRevealAnswer` (`engine/minor_action_probes.rs`): each readies the board, gives cards catalog definitions where needed, resolves the answer and answers its prompt.
- **Result** (`.b5-experiments/spine-20261125/spine26-20261128/wide1` in the main checkout's experiments folder, the same 54 files and 2,118 tests, `@b5/*` aliased to the `spine-minor-actions-46df01` worktree, without milestone 25):
  - 2,115 tests passed. Three planner tests failed (`public-action-sandbox`: the native follow-up recruit and the lead-then-participate plan; `turn-planning-agent`: the disjoint support and sponsorship plan); both files passed when run alone with the shadow, 88 of 88 (`flake1`);
  - setup 9,346 of 9,346; match starts 1,830 of 1,832;
  - gameplay commands compared: 7,370 (4 fewer, cut by the failed tests), of which 6,529 match (the merge of 23 and 24 had 6,394 of 7,374); 0 divergences, projections included;
  - `assist` 63 of 63; `place` 13 of 26; `promote` 12 of 13; `heal` 13 of 13; `replace` 2 of 12; `replace-homeworld` 5 of 5; `replace-free` 2 of 4; `action-duty` 4 of 4; `reveal-agenda` 1 of 1; `promote-lorien`, `drakh` and `reveal-action` 0 of 2 each; `control-bid` 0 of 1;
  - `play` 179 of 376; `sponsor` 611 of 717; `activate` 275 of 326; `attack:` 836 of 951; `pass` 173 of 196 (the same 23 unmatched); `aftermath` 9 of 248; `lead` 14 of 14;
  - probes (matched of calls, the rest guards unless noted): `assistAnswer` 3,827 of 3,951; `healAnswer` 6,785 of 7,002; `promoteAnswer` 805 of 854; `placeAnswer` 32,752 of 33,114; `replaceAnswer` 20,587 of 28,989 (2,155 more where TypeScript threw); `homeworldAnswer` 19 of 23; `actionDutyAnswer` 1,804 of 1,851; `agendaRevealAnswer` 13,280 of 18,170 (1 threw); `contingencyRevealAnswer` 4,407 of 4,492; `canAssist` 5,571 of 5,571; none diverged.
- **Frontier** of the unmatched answers: `place` per-source actions 9, an ability field 2, `canNamedReplace` 2; `replace` `foreignCharacterActions` 8, `canNamedReplace` 2; `replace-free` and `reveal-action` `canNamedReplace` 2 each; `promote` `offerAcolyte` 1; `drakh` `duplicateDrakhSearchLegal` 2; `promote-lorien` 2; `control-bid` 1.
- **Frontier** of all gameplay commands (841): playing an aftermath 245 (milestone 25), an enhancement host 67, `reversalChoices` 47, attacks outside a conflict 38, `eventRotationCandidates` 24, an ability field 21, `damageEventSources` 21, `per-source actions` 16, `foreignCharacterActions` 15.
- **Divergence found on the way:** an added recipient check in the pump ended assistant boosts TypeScript keeps (one `pump` probe call); the check was removed.
- **Validation** (`mutation1`, five files). A planted error in each of the nine answers was reported by its probe (also by 64 commands). The sources were restored and checked by hash. Clippy, plain, `--all-targets` and `--all-features -D warnings`, reported nothing, and `cargo test` passed 153 tests.
- **Rejection messages.** The new rejections were compared with TypeScript's by hand; the harness does not compare thrown messages.
- **Unverified:** no planted error covers the prompt answers, the assistant discount and boost records, the replacement transfers, the contingency host filters, the duty offer and forfeit records or the menu changes. No count says which guards, rejections or host filters the compared commands reached. No full gate ran.
- **Proposed next parts:**
  1. The character replacement menu options and their previews (`canNamedReplace`).
  2. `foreignCharacterActions` and `per-source actions`.
  3. `drakh`, `promote-lorien` and `control-bid` with their menu code.
- **Merged with milestone 25** (`.b5-experiments/spine-20261125/merge25-26-20261128/wide1`, the same 54 files and 2,118 tests, run in a clean worktree with `@b5/*` aliased to its own sources): setup 9,346 of 9,346; match starts 1,830 of 1,832; gameplay commands 6,698 of 7,374 (was 6,394 after the milestone 23 and 24 merge); 0 divergences, projections included; `aftermath` 174 of 248; `assist` 63 of 63; `heal` 13 of 13; `place` 13 of 26; `replace` 2 of 12; `play` 179 of 376; `sponsor` 612 of 718; `activate` 275 of 326; `support:` 154 of 181; `attack:` 836 of 951; `pass` 174 of 197; `declare` prompt answers 256 of 270; no probe diverged. 2,116 tests passed; the two that failed (`public-action-sandbox`: the native follow-up recruit and the lead-then-participate plan) passed when the file ran alone with the shadow (49 of 49, `sandbox-alone`). Conflicts: `pay_shadow_card_surcharge` takes milestone 25's optional target and milestone 26's call in `minor_actions.rs` passes `None`, as TypeScript's untargeted calls do; `shadow-probes.ts` keeps both milestones' helpers.

**Phase 2 gameplay spine, milestone 27 (the remaining `play` stops), done (2026-11-28):** built on `2dc4b102` (milestones 25 and 26 merged), in parallel with milestone 28 (the enhancement host choice and attach prompts). Code commit `79de8af2`.

- **Prompt answers** (`engine/play_answers.rs`): `target`, `event-chosen-influence`, `event-strength-choice`, `event-rotation-cost` and the player interventions (prevention and discard), with `conflictStrength`, `playerIntervention`, `rotateTargetIfReady` (characters), `scheduleTemporaryInfluence` and non-attack `dealDamage`.
- **Costs and damage events** (`engine/play_rotation.rs`): `eventRotationCandidates`, `damageEventSources`, `damageEventTargetLegal` (the tactical nuke's led fleets included), the rotation prompt and payment, and the damage of Fireball, Junk Food (a Human included), the tactical nuke and Kill Them All.
- **Reversal** (`engine/reversal.rs`): eligibility, the menu and prompt previews, `reverseEventPlay` and the reversal of the operation kinds the sample reached, zone changes and stale leaderships included.
- **Also:** elder aid payments, events that stay until the end of the turn, `requireFactionEnhancement` and `targetTurnGainCost` targeting, and the irreversible reason of a removal.
- **Guarded, by name:** sponsorship action events (`beginSponsorActionEvent`, `sponsorActionTargets`; they need commit paths in the sponsorship and promotion code milestone 28 was editing), Chosen Ones' neutralization (`setDirectNeutralization`), monitored rotation costs, a chosen influence after a rotation and the other chosen influences, reductive reversals, other reversed operation kinds, event modes, negation windows, attack damage from an effect, and the rest named in the frontier.
- **Harness.** New probe `playAnswer`: a hand event on a readied copy, then answers to its prompts at a given option. The harness does not compare the prompt answers structurally by default; the sample run adds their flows with `B5_KERNEL_SHADOW_STRUCTURAL_GAMEPLAY` (`shadow.setup.ts` is unchanged).
- **Result** (`.b5-experiments/spine-20261125/spine27-20261128/wide1` in the main checkout's experiments folder, the same 54 files and 2,118 tests, `@b5/*` aliased to the `spine-play-answers-267e36` worktree, without milestone 28):
  - 2,116 tests passed. The two that failed (`public-action-sandbox`: the native follow-up recruit and the lead-then-participate plan) passed when both planner files ran alone with the shadow (88 of 88, `flake1`). Earlier runs also failed `turn-planning-agent` tests under load;
  - setup 9,346 of 9,346; match starts 1,830 of 1,832, as before;
  - gameplay commands on the default flow list: 6,776 of 7,374 match (was 6,698); with the added prompt flows, 6,925 of 7,550; 0 divergences, projections included;
  - `play` 246 of 376 (was 179); `target` 56 of 67; `event-chosen-influence` 56 of 65; `event-strength-choice` 13 of 14; `event-rotation-cost` 3 of 4; `player-intervention-prevent` 15 of 15; `player-intervention-discard` 6 of 6; `sponsor-action-target` 0 of 5;
  - `sponsor` 612 of 718, `aftermath` 174 of 248 and `activate` 275 of 326, as before; `pass` 182 of 197 (was 174); `attack:` 836 of 951; `support:` 154 of 181;
  - probes (matched of calls, the rest guards): `playAnswer` 7,173 of 7,524, `beginPlay` 1,802 of 1,881, `finishPlay` 10,350 of 10,857, their readied variants alike, `eventPlayLegal` 2,171 of 2,174, `actionOptions` 1,817 of 1,863; none diverged.
- **Frontier** of the unmatched `play` actions and prompt answers: other reward ops 14, `sponsorActionTargets` 12 and `beginSponsorActionEvent` 8, `combatEventAttacks` 10, other reversed operations 8, `applyOps` card targets 7, negation windows 7, `substitutedInfluenceFloor` 7, `setDirectNeutralization` 7, monitored rotation costs 6, `brinkPaymentLegal` 6, event modes 6, then 5 or less.
- **Frontier** of all gameplay commands (625): an enhancement host 67 (milestone 28), attacks outside a conflict 38, `prepareCasualtyAftermath` 31, other reward ops 24, an ability field 21, `per-source actions` 20, `foreignCharacterActions` 15.
- **Divergences found and fixed on the way:** the rejection of a changed intervention discard had the wrong message and an extra chooser check (one command).
- **Validation** (`mutation1` on four files, `mutation2` on five). Planted errors in the intervention discard prompt, the side-choice prompt, the sacrifice rotation prompt, the reversal log line, the damage reversal and the zone-change reversal were reported by commands, and the sacrifice prompt by `finishPlay`, `finishPlayReadied` and `playAnswer` too. The sources were restored and checked by hash. Clippy, plain, `--all-targets` and `--all-features -D warnings`, reported nothing, and `cargo test` passed 153 tests.
- **Rejection messages.** The new rejections were compared with TypeScript's by hand.
- **Unverified:** planted errors in the elder aid amount and in the other two rotation prompts were not reported, so no run is known to reach them. No planted error covers the tactical nuke, Kill Them All's discards, lasting events, the reversal previews or the new eligibility clauses. No count says which reversed operation kinds, guards or rejections the compared commands reached. No full gate ran.
- **Proposed next parts:**
  1. Sponsorship action events with their reversal, after the milestone 28 merge.
  2. The remaining reward ops and `applyOps` card targets.
  3. `combatEventAttacks`, then neutralization from effects (`markNeutralized`, `setDirectNeutralization`).

**Phase 2 gameplay spine, milestone 28 (enhancement hosts and the remaining `sponsor` stops), done (2026-11-28):** built on `2dc4b102` (milestones 25 and 26 merged), in parallel with milestone 27 (answers to play prompts and event reversal).

- **Hosts and attachment** (`engine/enhancement_attach.rs`): the host choice of a sponsorship (`beginSponsor`, now `begin_sponsor_hosted`) and its `sponsor-enhancement-host` answer, the changed-host recheck, the host and fleet prompts after sponsorship, the `attach-enhancement` answer and `applyAttachEnhancement`.
- **Acolytes** (`engine/sponsor_acolyte.rs`): the offer on a sponsorship, the `acolyte-use` and `acolyte-discard` answers, the -2 in the price and the payment (discard and rotation).
- **Other stops:** the Seeds of Destruction gain on a Doom mark (`agendaRoundSeedsOccurrence`), the activation source restrictions (transformer search, Sheridan target, extra hand conflict, returning a named ship) and the recent unrest increase check.
- **Guarded, by name:** option previews of a host choice (half-psi, initiative abilities, personal protection, The Eye, Badge and Gloves), host consent (ongoing consent, Exodus), and on attachment: a protected character, the sponsorship race, an ability choice, a first weapon, an unsung mark diversion, recalled, unrest on the host's controller, a council vote, an elder loss choice, cyborg and a linked location. Also an Acolyte promotion discount, a Vorlon Dream payment with potential, an extra conflict or a ship to return when one exists, and a non-ASCII card id in Acolyte ordering.
- **Not translated, unreachable:** "That host is not legal for this enhancement." and "Squadron enhancements attach to fleets."
- **Shared helpers changed:** `finish_sponsor` delegates to `finish_sponsor_phased` (the Acolyte phase); `sponsor_action_cost` subtracts the Acolyte uses and is `pub(crate)`, as is `acolyte_eligible`; `sponsor_payment_offers` split from `sponsor_discount_offers`; `after_sponsorship` takes the chosen host; `conflict_rewards.rs` seeds the occurrence after a Doom mark gain and `gain_from_source` is `pub(crate)`; `agenda_round_seeds_occurrence` added in `agenda_rounds.rs`; `unrest_increased_since_action` and `source_restriction_allows` added in `activation_options.rs`; `attach_with_mark_gain`, `assign_ambassador` and `refresh_ability_snapshot` are `pub(crate)`; four flows and their dispatch in `declarations.rs`.
- **Harness.** New probes `sponsorAnswerHost` (a hand card given each kind of attaching enhancement), `sponsorAnswerAcolyte` (a character given an Acolyte definition), `applyAttachEnhancement` and `agendaRoundSeedsOccurrence`; `probe_sponsor_answer` and `answerSponsorship` also answer the four new flows.
- **Result** (`.b5-experiments/spine-20261125/spine28-20261128/wide1` in the main checkout's experiments folder, the same 54 files and 2,118 tests, `@b5/*` aliased to the `spine-enhancement-host-71505c` worktree, without milestone 27):
  - 2,115 tests passed. Three planner tests failed (`public-action-sandbox`: the native follow-up recruit and the lead-then-participate plan; `turn-planning-agent`: recruit-then-support). Both files run alone with the shadow while another session held the heavy-run lock: 87 of 88, the lead-then-participate plan failed (`planners-alone`). Without the shadow: 88 of 88 (`planners-noshadow.log`). No TypeScript engine or test file changed. With the lock held by this session, `public-action-sandbox` alone with the shadow passed, 49 of 49, 0 divergences (`sandbox-alone`).
  - setup 9,346 of 9,346; match starts 1,830 of 1,832;
  - gameplay commands compared: 7,374, of which 6,790 match (was 6,698); 0 divergences, projections included;
  - `sponsor` 703 of 718 (was 612); `play` 180 of 376; `aftermath` 174 of 248; `activate` 275 of 326; `pass` 174 of 197; `attack:` 836 of 951; `declare` prompt answers 256 of 270;
  - probes (matched of calls, the rest guards): `sponsorAnswerHost` 38,619 of 38,619; `sponsorAnswerAcolyte` 34,912 of 36,780; `applyAttachEnhancement` 211 of 216; `agendaRoundSeedsOccurrence` 1,954 of 1,954; `sponsorAnswer` 16,734 of 16,740; `sponsorAnswerDestination` 4,832 of 5,517; `sponsorAnswerFaction` 5,517 of 5,517; `enhancementAttachmentLegal` 216 of 216; no probe diverged.
- **Frontier** of `sponsor` (15): `eventRotationCandidates`, a continuity card, host option previews, a Drakh sponsorship and the Forging threshold 2 each; a Leadership gain preview, `markTotal`, a replaced location, a planned activation quote and `applySponsoredAbilityRules` 1 each.
- **Frontier** of all gameplay commands (584): `reversalChoices` 47, attacks outside a conflict 38, `prepareCasualtyAftermath` 31, other reward ops 24, `eventRotationCandidates` 24, an ability field 21, `damageEventSources` 21, `per-source actions` 16, `foreignCharacterActions` 15, `combatAftermathSeats` 14.
- **The `attack:` divergence under Invisibility** (`phase4-enhancement-policies`) is a test fixture artifact, not an engine fault. The test builds one conflict as a shallow copy of another, so both share one `commitments` array in TypeScript; the state read by Rust has two. With `structuredClone` of the commitments the file has no divergence (`invisibility-unaliased`, 8 of 8 commands; `invisibility-asis`, 7 of 8). The test was not changed.
- **Validation.** Planted errors in the attach log, the host, attach and Acolyte discard prompts and the Seeds reversible flag (`mutation1`): `applyAttachEnhancement` 63 of 168 diverged, `sponsorAnswerHost` 3 of 4,914, `sponsorAnswerAcolyte` 16 of 4,680, also 74 commands. The Seeds error was not reached until its own probe was added; then 32 of 32 diverged (`mutation4`). `mutation2` and `mutation3` did not build (a lint in `probe.rs`). The sources were restored and checked by hash. Clippy, plain and `--all-targets`, reported nothing, and `cargo test` passed 153 tests.
- **Rejection messages.** The new host, attach and Acolyte messages were compared with TypeScript's by hand.
- **Unverified:** no planted error covers the unrest check, the source restrictions, the fleet prompt, the consent guard or the generation rechecks. No full gate ran, and `--all-features -D warnings` was not run.
- **Merge with milestone 27:** expected overlaps are `declarations.rs`, `probe.rs`, `shadow-probes.ts` and this file, possibly `engine/mod.rs` and `conflict_rewards.rs`.
- **Proposed next parts:**
  1. Event reversal choices and attacks outside a conflict.
  2. Casualty aftermaths (`prepareCasualtyAftermath`).
  3. The character replacement menu options (`canNamedReplace`) and `foreignCharacterActions`.
- **Merged with milestone 27** (`.b5-experiments/spine-20261125/merge27-28-20261128/wide1`, the same 54 files and 2,118 tests, run in a clean worktree with `@b5/*` aliased to its own sources): setup 9,346 of 9,346; match starts 1,830 of 1,832; gameplay commands 6,868 of 7,374 (was 6,698 after the milestone 25 and 26 merge); 0 divergences, projections included; `play` 247 of 376; `sponsor` 703 of 718; `activate` 275 of 326; `aftermath` 174 of 248; `attack:` 836 of 951; `pass` 180 of 195; no probe divergence or Rust error. Clippy (plain and `--all-targets`) clean; `cargo test` 153 passed. 2,116 of 2,118 tests passed; the two failures were the `public-action-sandbox` planner tests (the native follow-up recruit and the lead-then-participate plan), which picked the weaker option. Alone with the shadow they failed again (47 of 49, `sandbox-alone`); alone without it all 49 passed (`sandbox-noshadow`). The merge changes no TypeScript, and milestone 28 had the file pass 49 of 49 with the shadow, so this is the known planner deadline flake under shadow overhead.
- **Partial full gate** (`.b5-experiments/spine-20261125/gate-20261128/full`, 2026-11-28, release addon, every check with injections, stopped by the owner after 173 of the suite's files because it was too slow): setup 41,863 of 41,863; match starts 8,035 of 8,060; gameplay 22,220 of 27,088 structural. It failed on two probes and five commands, all fixed in `gate-fixes-20261128`:
  - `playAftermath`/`playAftermathReadied` (3 each) and the Exodus aftermath command: Rust attached an aftermath to another seat's protected Exodus fleet where TypeScript asks its controller (`ongoingConsent`). The target flows now stop at `ongoingConsent` (`target_consent_guard`).
  - Consolidated Position, blanked: `hostHasAftermathFlag` now ignores a blanked attachment for `blocksOtherPlayersAftermaths` as well as `hostCannotAct`.
  - The Invisibility fixture shared its first conflict's arrays; it now copies with `structuredClone`. A test-edited state Rust cannot load (`attachment-query`, a deleted `attachedTo`) is listed but no longer fails the gameplay gate, as in the model gate.
  - `shadow.test.ts`: the aftermath and `purgeMark` probes now name their engine method (`variantOf`); the golden-vector test failed only because the worktree had no `node_modules` (the check itself is current).
  - Lyta Released (`phase4-permissions-reactions-twenty-review`) failed in TypeScript alone since `d2d9a6a7`; owner decision: 24 (fixture and test updated, also on `master`).
  - Verification: the four affected files with every check, 201 of 201 tests, 0 divergences, summary passes (`fix-verify`); the 54-file sample, gameplay 6,868 of 7,374 unchanged, 0 divergences, the two known planner flakes (`wide1`).
  - **Gate cost.** A deep content check (catalog 2.9 MB, 10.8 ms; rule pack 0.46 MB, 1.7 ms) is about 4% of a run: checking it only on a test's first command and on mismatch made six edit-heavy files no faster (1,099 s against 1,001 s, `ab-old`/`ab-new`) and was reverted. Where the rest of the gate time goes is not measured yet; profile before the next gate.
- **Shadow run cost, profiled** (`.b5-experiments/spine-20261125/profile-20261129`, 2026-11-29): on `phase4-assistants` with the sample settings the shadow took 142.7 s against 38 s without it. A JavaScript CPU profile put 66% of the run in Rust probe calls (62.7 s for 267,703 calls in 69 batches; TypeScript ran the same probes in about 2 s), and a native profile (`samply`, linker map) put about 40% of all samples in `memcpy` and 15% in the heap, from `Engine::behavior` and `Engine::def`. `Behavior` is 27,440 bytes because the generated model holds every optional part inline, and `Cow<'static, Behavior>` moves all of it on every return even when it only borrows; `CardInstance` is 12,080 bytes, of which 7,251 are 84 optional parts. Two fixes, outputs identical by construction:
  - Behaviors are read as `BehaviorCow` (`Cow<'static, Box<Behavior>>`, 16 bytes); `get_behavior` keeps each built copied-text or priced behavior; `Content` keeps each definition with its personality group applied (`7bc049f9`). The file: 93.3 s and 94.4 s.
  - The model generator boxes the optional struct-typed parts of `CardInstance` (`BOXED_OPTIONAL_PARTS`, `055dd81c`). The file: 88.2 s and 86.8 s; Rust probe time 11.6 s.
  - Every command verdict and probe total on the file equals the unoptimized baseline (684 commands, 181 probe methods). The 54-file sample (`wide1`): setup 9,346 of 9,346, match starts 1,830 of 1,832, gameplay 6,868 of 7,374, 0 divergences, every per-command count unchanged, the two known planner flakes; **887 s wall time against 3,056 s for the previous sample, 10,317 s of test time against 41,826 s**.
  - The TypeScript read-scope caches (`withProjectionStatCache`) are still not translated; with the copying gone the Rust probes are no longer the main cost, and what remains is mostly the harness's TypeScript work and resident open/close.

**Phase 2 gameplay spine, milestone 29 (event reversal), done (2026-11-29):** built on `523bacc2`, in parallel with milestone 30 (casualty aftermaths). Code commit `d798dc2b`.

- **Sponsorship action events** (`engine/sponsor_events.rs`): Affirm Alliance, Seductive Arguments, Crawling Chaos and Hindsight: `sponsorActionTargets`, `beginSponsorActionEvent`, the `sponsor-action-target`, `chaos-count`, `chaos-source` and `chaos-draw` answers, the commits, the payment and rotation of the event, its completion and the event play record.
- **Sponsorship and promotion under an action event:** prices (`characterActionCost`, `promotionActionCost`), `finishSponsor`, `finishPromote`, the Affirm Alliance discount and Acolyte saving, no Acolyte offer for Seductive Arguments, kept next-discounts, and the character's payment recorded under the event.
- **Reversal** (`engine/reversal.rs`): the `sponsorAction` operation (the Chaos grant and tokens, Hindsight's grant and readied cards, the drawn card back, a character back with its payments, rotations and discards). The reversal choices themselves were already translated: the 47 `reversalChoices` stops in milestone 28's sample came from its branch lacking milestone 27.
- **Reversal previews:** a guard left from milestone 1 (`unsupported("reversalPreviews")` in `event_previews_guard`) stopped every offer of a reversal event before the translated `reversal_previews` ran. It is removed.
- **Guarded, by name:** arms race (`beginArmsRace`), Let the Galaxy Burn and alternate prices in `finishSponsor` and `finishPromote`, an Acolyte promotion discount, a copied sponsorship event, a restricted reaction budget or purse, a foreign action on the ambassador's rotation, and negation windows (`offerCardPlayNegation`).
- **Harness.** New probes `sponsorActionTargets` and `sponsorEventAnswer` (a hand card made each sponsorship event, played, answered and reversed by another seat).
- **Result** (`.b5-experiments/spine-20261125/spine29-20261129/wide2` in the main checkout's experiments folder, the same 54 files and 2,118 tests, `@b5/*` aliased to this worktree, without milestone 30):
  - setup 9,346 of 9,346; match starts 1,830 of 1,832; 0 command divergences, projections included; no probe diverged;
  - gameplay commands with the added prompt flows: 7,057 of 7,560. Without them: 6,889 of 7,370 (the merge of 27 and 28 had 6,868 of 7,374);
  - `play` 272 of 376 (was 247); `sponsor-action-target` 5 of 5; `chaos-count` 6 of 6; `chaos-source` 2 of 2; `chaos-draw` 6 of 6; `target` 56 of 67; `sponsor` 702 of 717; `promote` 12 of 13; `activate` 275 of 326;
  - probes (matched of calls, the rest guards): `sponsorActionTargets` 3,734 of 3,734; `sponsorEventAnswer` 21,643 of 21,804; `playAnswer` 7,205 of 7,536; `actionOptions` 1,823 of 1,867;
  - 2,112 tests passed. Six planner tests failed (`public-action-sandbox` 2, `turn-planning-agent` 4); both files alone without the shadow passed, 88 of 88 (`planners-noshadow.log`). No TypeScript engine or test file changed.
- **Reversal frontier:** `reverseBenefit: another operation` 3 (was 8); `sponsorActionTargets` (was 12) and `beginSponsorActionEvent` (was 8) are gone. `offerCardPlayNegation` stays at 7.
- **Frontier** of all gameplay commands: attacks outside a conflict 38, `prepareCasualtyAftermath` 31 (milestone 30), other reward ops 24, an ability field 21, `per-source actions` 20, `foreignCharacterActions` 15, `combatAftermathSeats` 14, `applyOps` card targets 13.
- **Divergences found and fixed on the way** (`quick1`): a payment source missing its zero application after the negation check, and the drawn card's key recorded before the draw. `wide1` then had 0 command divergences but 294 `sponsorEventAnswer` disagreements, a fault in the Rust probe's choice of cards given Chaos Tokens, fixed before `wide2`.
- **Validation** (`mutation1`, `mutation2`, four files). Planted errors in the event play log, Hindsight's drawn card, a returned character's hand key (commands) and the preview's completeness flag (`sponsorEventAnswer`) were reported. An Affirm Alliance discount one too large was alone reported by 3 commands. The sources were restored and checked by hash. Clippy, plain, `--all-targets` and `--all-features -D warnings`, reported nothing, and `cargo test` passed 153 tests. `shadow.test.ts` without the shadow: 14 of 15; the golden-vector check fails in a worktree without `node_modules`.
- **Unverified:** no planted error covers Seductive Arguments' price or legality, an Affirm Alliance promotion, the Acolyte paths, spending or restoring Chaos Tokens, Hindsight's readied cards, the kept next-discounts or the payment under the event. The new rejection messages were not separately compared. No full gate ran.
- **Merge with milestone 30:** expected overlaps are `probe.rs`, `shadow-probes.ts` and this file.
- **Proposed next parts:**
  1. Attacks outside a conflict.
  2. The remaining reward ops and `applyOps` card targets.
  3. Negation windows (`offerCardPlayNegation`), then `combatEventAttacks` and neutralization from effects.

**Phase 2 gameplay spine, milestone 30 (casualty aftermaths), done (2026-11-29):** built on `523bacc2`, in parallel with milestone 29 (event reversal choices).

- **Translated** (`engine/casualty_aftermath.rs`): the soul hunter, martyr victim and Doom holder queries, `prepareCasualtyAftermath` with its three prompts, `finishCasualtyAftermathChoice`, `applyCasualtyAftermath` (martyr, harvest, emotions, renowned, hatred), `discardCasualty`, `casualtyPayers` and `casualtyTargetLegal`; the casualty settlement path of `finishAftermathPlay`; the casualty treatment legality of `eventPlayLegal`. New probes: `casualtyAftermath`, `casualtyBoard`, `casualtyTargetLegal`.
- **Guarded:** playing a casualty treatment event still stops at `prepareCasualty` (casualty selection and treatment are not translated). `purgeMark` of Doom now stops only where Doom converted from Destiny exists; this also lets other Doom purges through.
- **Result** (`.b5-experiments/spine-20261125/spine30-20261129/wide1` in the main checkout's experiments folder, the same 54 files and 2,118 tests, with the casualty prompts added to the structural flows): setup 9,346 of 9,346; match starts 1,830 of 1,832; gameplay 6,930 of 7,400 (was 6,868 of 7,374; the 26 added commands are casualty prompts); 0 divergences, projections included; `aftermath` 210 of 248 (was 174); `casualty-aftermath` 26 of 26; `play` 247, `sponsor` 703, `activate` 275 and `attack:` 836 unchanged. No probe divergence or Rust error. 2,116 tests passed; the two failures were the known `public-action-sandbox` planner flakes (alone without the shadow: `sandbox-noshadow.log`).
- **Probes:** `casualtyAftermath` 4,334 of 5,040 matched, `casualtyBoard` 4,037 of 4,037, `casualtyTargetLegal` 16,689 of 16,689. The untranslated probe stops were `markNeutralized` 364, `offerCardPlayNegation` 240, `purgeableMarkTotal: a marked card` 50, `continuityCultureEligible` 32 and `protectCommandDamage` 4.
- **Aftermath frontier** (38 commands): other reward ops 10, `combatAftermathSeats` 8, card targets 6, `markNeutralized` 2, a chosen mark or ability 2, `continuityCultureEligible` 2, eight others once each.
- **Validation** (`mutation1`, `mutation2`, the casualty test file with every probe). Planted errors in the payer prompt text, the victims prompt minimum, the martyr and harvest Destiny amounts, the discard record, the Renowned leadership boost, the Shadow mark test, the payer count and the Hatred exemption were each reported as divergences. The source was restored and checked by hash. Clippy, plain and `--all-targets`, reported nothing, and `cargo test` passed 153 tests. The probe-name test passed; the golden-vector test of `shadow.test.ts` cannot run in the worktree (no `node_modules`).
- **Unverified:** no planted error covers the answer rechecks, the Doom mark conversion choice, the Emotions damage, the casualty event legality or the widened Doom purge. No full gate ran, and `--all-features -D warnings` was not run.
- **Merge with milestone 29:** expected overlaps are `probe.rs`, `shadow-probes.ts` and this file.
- **Proposed next parts:**
  1. Casualty treatments (`prepareCasualty`, selection and `applyCasualtyTreatment`).
  2. The other aftermath reward ops and `combatAftermathSeats`.
  3. Effect neutralization (`markNeutralized` outside an attack).
- **Merged with milestone 29 and the copying fixes** (`.b5-experiments/spine-20261125/merge29-30-20261129/wide1`, the same 54 files and 2,118 tests, run in a clean worktree with `@b5/*` aliased to its own sources): setup 9,346 of 9,346; match starts 1,830 of 1,832; gameplay commands 6,929 of 7,374 (was 6,868 after the milestone 27 and 28 merge: `play` 247 to 272, `aftermath` 174 to 210); 0 divergences, projections included; no probe divergence or Rust error. Clippy (plain and `--all-targets`) clean; `cargo test` 153 passed; `shadow.test.ts` passes without the shadow except the golden-vector test, which needs `node_modules` in the worktree. 2,116 of 2,118 tests passed: the two known `public-action-sandbox` planner flakes. Test time 938 s (11,183 s across workers) with two milestone sessions building beside it.

**Phase 2 gameplay spine, milestone 31 (attacks outside a conflict), done (2026-11-29):** built on `50126597` (milestones 29 and 30 merged), in parallel with milestone 32 (casualty treatments). Code commit `9b898394`.

- **Translated** (`engine/attack_command.rs`): ordinary outside attacks through `attack`, `beginAttackDamage`, `resolveAttackDamage` and `currentAttackStrengths`: the targets from `outsideAttackTargets` and their recheck, the effective attack abilities, the `outsideConflict` context and attack history, the stale-context path, and the return strength. The conflict-only steps (control and media checks, the irrelevance fee, fleet entry hazards, the conflict's attack and commitment lists, participation, `attackOccurred`) are skipped outside, as in TypeScript.
- **Guarded, by name:** `attack: a special attack` (`special` and `granted`), `attack: an interrupting attack`, and `beginAttackDamage: led fleet tension` (an outside fleet-against-fleet attack where either leader has `led_fleet_reciprocal_attack`; `setTension` is not translated).
- **Harness.** New probe `attackOutside` (`variantOf` `attack`): ordinary outside targets of the board's characters and fleets in the action phase.
- **Result** (`.b5-experiments/spine-20261125/spine31-20261129/wide1` in the main checkout's experiments folder, the same 54 files and 2,118 tests and flags as the merge of 29 and 30, without the casualty aftermath prompts in the structural flows, `@b5/*` aliased to this worktree; build 342 s, total 1,314 s):
  - setup 9,346 of 9,346; match starts 1,830 of 1,832; gameplay 6,965 of 7,374 (the merge had 6,929 of 7,374); 0 command divergences, projections included; no probe diverged and no Rust error;
  - `attack:` 872 of 951 (was 836); `pass` 182 of 197; `setPreference` 3,840 of 3,841; `monitoredDeal` 10 of 10; `sponsor` 703 of 718; `play` 272 of 376; `activate` 275 of 326; `declare` 256 of 270; `aftermath` 210 of 248; `action:pass` 180 of 195; `support` 154 of 181;
  - the 38 `attack: outside a conflict` stops were all in `phase4-racial-attacks.test.ts` (racial character permissions, Fanatics and Open Season): 36 now match, 2 stop at `resolveOptionNative: response`;
  - probes (matched of calls, the rest guards): `attackOutside` 6 of 6; `attack` 184 of 262; `outsideAttackTargets` 2,907 of 2,907;
  - 2,116 tests passed; the two failures were the known `public-action-sandbox` planner flakes, and the file alone without the shadow passed 49 of 49 (`sandbox-noshadow.log`). No TypeScript engine or test file changed.
- **Frontier** of `attack:`: an untranslated activation ability field 9, `characterRetrievalLegal` 7, `promptFleetWithdrawal` 6, a character mechanism in participation 6, `specialAttackAbilities` 5, `resolveOptionNative: response` 3, `damageContingencyOptions` 3, `foreignCharacterActions` 3, a united fleet 3, `hasTensionOppositionDuty` 3.
- **Frontier** of all gameplay commands: other reward ops 24, an ability field 21, `per-source actions` 20, `foreignCharacterActions` 15, `combatAftermathSeats` 14, `applyOps` card targets 11, `substitutedInfluenceFloor` 11, `combatEventAttacks` 11.
- **Validation** (`mutation-*`, `phase4-racial-attacks.test.ts` with every probe; `mutations.txt`). Each planted error was reported: the return strength's halving flipped (28 commands, 12 `attackOutside` probes), another `conflictId` in the outside history (36 commands, 33 probes) and a stale-context check that rejects a current attacker (36 commands, 33 probes). The source was restored and checked by hash (`mutation-hashes.txt`). Clippy, plain and `--all-targets`, reported nothing, and `cargo test` passed 153 tests. `shadow.test.ts` without the shadow: 14 of 15; the golden-vector check fails in a worktree without `node_modules`.
- **Unverified:** no planted error or known run covers the three new guards or the `That outside attack is no longer legal.` rejection, and rejection messages were not separately compared. `attackOutside` was reached only 6 times in the sample (probe every tenth), from one file. No full gate ran, and `--all-features -D warnings` was not run.
- **Merge with milestone 32:** expected overlaps are `probe.rs`, `shadow-probes.ts` and this file.
- **Proposed next parts:**
  1. Special and granted attacks (`specialAttackAbilities`), with the led fleet tension (`setTension`).
  2. Response window answers, `promptFleetWithdrawal` and the participation character mechanisms.
  3. The remaining reward ops and `applyOps` card targets.

**Phase 2 gameplay spine, milestone 32 (casualty treatments), done (2026-11-29):** built on `50126597` (`merge-29-30`), in parallel with milestone 31 (attacks outside a conflict).

- **Translated** (`engine/casualty_aftermath.rs`): `prepareCasualty`, the `casualty-selection` prompt and `finishCasualtySelection`, and `applyCasualtyTreatment` (subversion, suicide run, expendable, they are not for you), with `setDirectNeutralization` and the reversible demotion; `casualtyTreatment` is now a played-event and card-target op. New probe: `casualtyTreatment` (a variant of `beginPlay`).
- **Guarded:** an expendable treatment is supported only when declined: its damage removal is healing (`applyOps: removeDamage by healing`), and a payer that is not yet neutralized stops at `markNeutralized`. "Not for you" stops at `markNeutralized` on a target that is not neutralized, and at `dealSevereDamage` otherwise. A treatment recipient its source does not reach is unsupported (TypeScript passes over it; stricter). Reversing `casualtyReady`, `neutralizationBlanking` and `casualtyDiscard` stays guarded.
- **Result** (`.b5-experiments/spine-20261125/spine32-20261129/wide1` in the main checkout's experiments folder, the same 54 files and 2,118 tests, with the event, casualty and `casualty-selection` prompts added to the structural flows): setup 9,346 of 9,346; match starts 1,830 of 1,832; gameplay 7,123 of 7,590; 0 divergences, projections included; `aftermath` 210 of 248 and `play` 272 of 376, both unchanged. No probe divergence or Rust error. 2,116 tests passed; the two failures were the known `public-action-sandbox` planner flakes (49 of 49 alone without the shadow: `flaky-alone.log`). The 54 files hold no `casualty-selection` answer.
- **Casualty files** (`casualty1`, both casualty test files, every fifth command probed): 102 tests passed, gameplay 586 of 631, 0 divergences; `play` 36 of 50, `casualty-selection` 22 of 30, `casualty-aftermath` 26 of 26, `aftermath` 48 of 59.
- **Probes** (`wide1`): `casualtyTreatment` 26,662 of 29,008 matched (2,336 unsupported), `casualtyAftermath` 4,334 of 5,040, `casualtyBoard` 4,037 of 4,037, `casualtyTargetLegal` 16,689 of 16,689.
- **Frontier** (`wide1`): the list is longer than in the merge29-30 run (`readyActionCost` 4, card targets 2 and four smaller entries are new) because this run also compares the event and casualty prompts; the sample holds no treatment play.
- **Validation** (`mutation1` to `mutation7`, the casualty interventions file with the `casualtyTreatment` probe). Planted errors in the payer prompt text, the subversion entry key, the declined flag, the suicide run payment count, the subversion discard record and the demotion receipt were each reported as divergences. A seventh, in the expendable ready step, was not: that code sits behind the healing stop. The source was restored and checked by hash. Clippy, plain and `--all-targets`, reported nothing, and `cargo test` passed 153 tests. `shadow.test.ts` passed 14 of 15 without the shadow; its golden-vector test cannot run in the worktree (no `node_modules`).
- **Unverified:** the expendable payment after the healing stop and the damage and blanking of "not for you" are unreached; no planted error covers the answer rechecks or the suicide run discards. `shadow-probes.ts` was not type-checked. No full gate ran, and `--all-features -D warnings` was not run.
- **Noticed, not changed:** the milestone 30 `casualtyLent` probe filter reads `entry.race` (the field is `printedRace`), so its Hatred filter does nothing; the milestone 30 discard paths have no effect-scope protection guard.
- **Merge with milestone 31:** expected overlaps are `probe.rs`, `shadow-probes.ts` and this file.
- **Proposed next parts:**
  1. Effect neutralization (`markNeutralized` outside an attack) and healing damage, which open expendable and most of "not for you".
  2. `dealSevereDamage` and the other reward ops and `combatAftermathSeats`.
  3. Reversal of the casualty treatment records.

- **Merged with milestone 31 and the shadow I/O fixes** (`.b5-experiments/spine-20261125/merge31-32-20261129/wide1`, the same 54 files and 2,118 tests, run in a clean worktree on `ec8f7027` with `@b5/*` aliased to its own sources and the default structural flows): setup 9,351 of 9,351; match starts 1,831 of 1,833; gameplay commands 6,967 of 7,376 (was 6,929 of 7,374; `attack:` 836 to 872); 0 divergences, projections included; no probe divergence or Rust error. Milestone 32's 7,590 total came from its added structural flows, not from this merge. Clippy (plain and `--all-targets`) clean, `cargo check --features node` clean, `cargo test` 153 passed. **2,118 of 2,118 tests passed**: the planner flakes are gone.
  - **Planner flakes fixed** (`a6c4e1e5`): the turn planner caps its search at 750 ms and the native planner at half its deadline, so probe work pushed them past the clock and they kept a weaker plan. The harness now leaves its own time (everything outside the TypeScript apply) out of `performance.now()`. Both planner files, every tenth state probed, with a Rust build running beside them: 88 of 88 (`shadow-io-20261129/flakefix3`; before the fix, 86 of 88 in `flakefix2`).
  - **Shared catalog** (`783c7513`): resident matches share the registered event catalog through an `Arc` instead of copying it. **Longest-first order** (`33b842bd`): `ShadowSequencer` starts the longest files first from `tools/kernel-parity/generated/shadow-file-durations.json`.
  - **Time:** 1,624 s of tests (22,865 s across workers) and a 731 s cold probe build, against 938 s (11,183 s) for the milestone 29 and 30 merge. Workers ran at about a third of a core each with memory and disk idle; the cause is not yet measured.

**Shadow run speed (2026-11-29, `ca4cadbe`, experiments in `.b5-experiments/spine-20261125/perf-20261129`):**

- **Cause of the slow sample.** On `blanked-card-combat-audit` (the slowest file), 77% of the time was query probes (V8 profile through the new `B5_KERNEL_SHADOW_CPU_PROFILE` knob), about 6,000 calls per probed state. Nearly all probe time was the answer and mutator probes (2.8 ms each in Rust: run 96 s, drop and response 54 s, JSON 13 s, copy 7 s); plain stat reads cost 18 µs each. Unpinned runs of one build varied by 2×: Windows on the Balanced plan put workers on the efficiency cores.
- **Changes.** Probe profile at `opt-level = 2` (Rust probe time 189 s to 121 s on the file; incremental rebuild 308 s, no slower). Read-scope stat caches in the Rust `Reader` (`projectionBlanking`): about 9% of Rust probe time at `opt-level = 2`. `probe` and `structural-apply` parse straight into the typed state and answer straight as text; mutator states go out as raw JSON (`raw_value`). The harness parses each answer-probe copy once and stringifies states without a deep copy (TypeScript probe time 114 s to 101 s, pinned). The Rust serialization change was not measured alone. Every command verdict and probe total on the file equals the baseline at every step.
- **Pinned 54-file sample** (`wide-pinned1`, performance-core threads 0 to 15): **626 s wall, 6,717 s across workers**, against 1,624 s and 22,865 s for `merge31-32-20261129/wide1`. 2,118 of 2,118 tests passed; setup 9,351 of 9,351, match starts 1,831 of 1,833, gameplay 6,967 of 7,376, 0 divergences, every probe total identical. Two `turn-planning-agent` tests applied one more command each: their planner runs to a wall-clock budget.
- **Merges** now use one fixed worktree (`.claude/worktrees/merge-31-32`, branch `rust-merge`) so the probe build stays incremental; a fresh worktree costs a 12-minute cold build.
- **Correction (2026-11-30, `e76bdf4b`).** Timing the stages pinned showed the `Reader` stat caches gave no measurable gain, so they were removed; the Rust gains came from the typed text protocol and raw mutator states, and from the card-behavior memo across one action-list read (`BehaviorScope`, as TypeScript's `scopedCardBehavior`), which cut Rust probe time by about a quarter. `opt-level = 2` stays for the probe profile.

**Phase 2 gameplay spine, milestone 33 (reward ops, `combatAftermathSeats`, card targets), done (2026-11-30):** built on `e76bdf4b`, in parallel with milestone 34 (activation ability fields and per-source actions). Code commit `3094ee52`.

- **Translated** (`engine/reward_ops.rs`): the failure-margin, Doom Mark, Inner Circle and participant-fleet damage ops; severe damage (flat and per Doom Mark); printed abilities per mark; `reverseLastGain`, `tryReverseBuild`, `loseTurnGains`, `stealInitiatorConflictInfluenceGains`, `scheduleReadyPayment`, `drawPerOwnSupportingCharacters`, `grantAlternateParticipation`, `takeOutsideIntoHand`, `discardTopOfDeck`; the `combatAftermath` op (guilt and apology). Also `combatAftermathSeats`, the combat consequence in `finishAftermathPlay`, `loseRating` with an explicit origin conflict, and `adjustUnrest` with `record` (was `applyOps: a recorded unrest change`).
- **Guarded, by name:** `applyOps:` `conscriptFirstOwnRace`, `callVote`, `stealInitiatorNonInfluenceBenefits`, `spotlightReplayAftermaths`, `discardSupportingFleetLeadersOnePerSeat`, `initiatorPowerBonusRotatingMedia`, `rescueNeutralizedFleetLeader`, `transferInfluence`; `combatAftermath: interference tension` (`setTension` is not translated); `drawPerOwnSupportingCharacters: a participation restriction`; `applyFleetSevereToLeaders`; and `applyOps: a protected target` for a damage recipient the source does not reach (TypeScript skips it; stricter). `neutralizeTarget`, `purgeFactionMark`, `rescueNeutralizedFleetLeader` and `transferInfluence` with a card target still report the generic `applyOps: card targets`.
- **Harness.** No new probe: the new read, `combatAftermathSeats`, is compared by `aftermathLegal` and `playAftermath`. No TypeScript engine or test file changed.
- **Result** (`.b5-experiments/spine-20261125/spine33-20261130/wide2` in the main checkout's experiments folder, the same 54 files and default flows as `wide-pinned1`, pinned, every tenth state probed, `@b5/*` aliased to this worktree):
  - setup 9,351 of 9,351; match starts 1,831 of 1,833; gameplay 6,994 of 7,376 (was 6,967); 0 command divergences, projections included; no probe diverged and no Rust error; 2,118 of 2,118 tests passed;
  - 27 commands moved to match and none stopped matching: `combatAftermathSeats` 12, other reward ops 8, card targets 6, `damageParticipantFleets` 1; `aftermath` 210 to 223 of 248, `play` 272 to 280 of 376;
  - the first sample (`wide1`, same build) lost 7 workers ("Worker exited unexpectedly", cause not found); those 7 files alone passed 330 of 330 (`crashed1`) and `wide2` was clean. `wide1` is kept and not counted.
- **Frontier** (`wide2`, 382 unsupported): an untranslated activation ability field 21, `per-source actions` 20, `foreignCharacterActions` 15, `combatEventAttacks` 11, `substitutedInfluenceFloor` 11, an untranslated activation effect op 9, `applyOps: conscriptFirstOwnRace` 9, `hasTensionOppositionDuty` 8, `canNamedReplace` 8, a participant policy 8.
- **Validation.** `targeted1` (the 9 files that reached the three guards, every state probed): 366 tests passed, 0 command or probe divergences (run before the recorded unrest change was added). `mutation1` (3 files): four planted errors in one build were each reported: the interference seat test (2 commands), effect damage one point high (Backlash and 4 other tests), the ready payment turn (Popular Tariffs) and the dropped stolen gain (Stolen Spoils). The sources were restored and checked by hash (`mutation-hashes.txt`). Clippy, plain and `--all-targets`, reported nothing, `cargo check --features node` was clean and `cargo test` passed 154 tests.
- **Unverified:** no planted error covers severe damage, the guilt deck discard, the apology, the recorded unrest change, printed abilities per mark, `loseTurnGains`, the draw, alternate participation, the outside-game card or gain reversal; no sample command is known to reach flat `dealSevereDamage`. Rejection messages were not separately compared. `shadow.test.ts` was not run, no full gate ran, and `--all-features -D warnings` was not run.
- **Merge with milestone 34:** expected overlaps are `conflict_rewards.rs` (`apply_ops` card-target list and the Shadow War skip list, if 34 adds ops), `engine/mod.rs`, possibly `attack_command.rs` (damage guards split into `command_damage_protection_guard`, `sanctuary_guard`, `note_draw_damage`) and this file. `probe.rs` and `shadow-probes.ts` are unchanged here.
- **Proposed next parts:**
  1. `combatEventAttacks` with `setTension` (opens interference and the war act events).
  2. `markNeutralized` outside an attack (neutralize and rescue ops, and the casualty treatments waiting on it).
  3. `conscriptFirstOwnRace` with its host prompt, and `purgeFactionMark`.

**Phase 2 gameplay spine, milestone 34 (activation ability fields and per-source actions), done (2026-11-30):** built on `e76bdf4b`, in parallel with milestone 33 (reward ops). Code commit `9d4b8266`.

- **Translated, ability fields** (`engine/activation_options.rs`), the 19 that reached the guard: `requireConflictIsBabylon4`, `targetNonIrrevocableEnhancement`, `requireForeignConflictTargetingActor`, `requireConflictTrait`, `targetOtherPlayerConflict`, `oncePerTurnGroup`, `currentAbilityCost`, `orderedDiscard` (with `orderedDiscardSourceLegal` and the candidates), `targetAttachedHost` (with `sharedEnhancementHosts`), `conflictType`, `conflictTypes`, `requireConflictBabylonLoss`, the `opsTargetSelf`/`currentAbilityCost` target requirement of grouped choices, and six with no clause in the options legality (`babylonSupport`, `blankParticipantWeapons`, `allowSelfFactionTarget`, `requireOtherControllerRaceRestrictedGroup`, `pickTensionDestinationFaction`, `signedDelta`).
- **Translated, per-source options** (`engine/action_options.rs`): `canUseVulnerable`, `canUseGlobalDraw`, `canBankSourceChaos`, `canTransferToBabylon` and `canReturnHostEnhancement`, listed in TypeScript's order. Choosing one of them is not translated.
- **Translated, found by the unblocked probes:** the `discountedFleetSponsor` field of a sponsor option and `unlockedFleetRefs` of the assist options (`engine/assist.rs`). `model/generated.rs` was out of date with `rules-api` for exactly these two fields and was regenerated.
- **Guarded, by name:** an ordered discard whose top card is an event to play (`discardEventPreviewLegal`); the faction and state targets, and `lowerTensionSupportOptions`, as before; the activate command's own field list is unchanged (`activate: an untranslated ability field`); choosing a per-source option stops at `resolveActionNative: an action other than pass`. No new probe: `actionOptions`, `activatedTargetLegal` and `sharedActivationAvailable` already compare these reads.
- **Result** (`.b5-experiments/spine-20261125/spine34-20261130/wide1` in the main checkout's experiments folder, the same 54 files and 2,118 tests, pinned to the performance cores, 673 s):
  - setup 9,351 of 9,351; match starts 1,831 of 1,833; gameplay 6,988 of 7,376 (was 6,967); 0 divergences, projections included; no probe diverged and no Rust error; 2,118 of 2,118 tests passed;
  - `action:attack` 880 of 951 (was 872); `play` 276 of 376 (was 272); `action:place` 22 of 26;
  - both target stops are at zero (21 ability field, 20 `per-source actions`); `activation options: an untranslated effect op` rose from 9 to 25, where most of the rest now stop;
  - probes (matched): `activatedTargetLegal` 1,051 of 1,281 (was 859), `sharedActivationAvailable` 465 of 476 (was 444), `replaceAnswer` 23,048 of 29,118 (was 20,782).
- **Frontier** of all gameplay commands: an untranslated effect op 25, other reward ops 24, `foreignCharacterActions` 15, `combatAftermathSeats` 14, `combatEventAttacks` 11, `substitutedInfluenceFloor` 11, `applyOps` card targets 11, `canNamedReplace` 8, participant policies 8, `hasTensionOppositionDuty` 8. The reward items are milestone 33's.
- **Validation.** Planted errors, each reported: the return-enhancement host check inverted (`mutation1`, 13 command divergences and 16 `actionOptions` probes); the conflict trait requirement and the ordered discard seats inverted (`mutation2`: `activatedTargetLegal` 8, `sharedActivationAvailable` 2, commands in the ordered discard file). The trait error alone also showed as 22 `replaceAnswer` divergences in `fields1` (see below); the `mutation1` files do not discriminate it. The sources were restored and checked by hash (`hashes.txt`, `hashes2.txt`). Clippy, plain and `--all-targets`, reported nothing; `cargo test` passed 154 tests. The ability-field files (successors, recovery constraints, ordered discard, ongoing review, defense) on a clean build (`fields2`): 255 tests, 0 divergences, no probe difference.
- **Stale runs, kept but not evidence:** `fields1` and `diverge3` to `diverge5` ran an addon that still held a planted error. `Copy-Item` restored the sources with their old timestamps, so cargo did not rebuild; their 22 `replaceAnswer` divergences are that trait error. Touch a restored file (or restore by writing it) before the next build.
- **Unverified:** no planted error or check shows that any run compared a state offering `vulnerable`, `global-draw`, `bank-source-chaos` or `babylon-transfer`; planted errors cover only two of the new ability clauses and neither of the two sponsorship fields (those showed as divergences before they were translated). No full gate ran, and `--all-features -D warnings` was not run.
- **Merge with milestone 33:** the only file both changed is expected to be this one; 33 touches `conflict_rewards.rs`, `engine/mod.rs` and `attack_command.rs`, 34 `action_options.rs`, `activation_options.rs`, `assist.rs` and `model/generated.rs`.
- **Proposed next parts:**
  1. The activation effect ops, in the options legality and in the activate command.
  2. `foreignCharacterActions` and `substitutedInfluenceFloor`.
  3. Choosing the per-source options and `lowerTensionSupportOptions`.

**Merge of milestones 33 and 34 (2026-11-30):** merged in the fixed merge worktree onto `e76bdf4b`; the only conflict was this file (both entries kept). `cargo check --features node`, clippy (plain and `--all-targets`, `-D warnings`) and `cargo test` (154) pass.

- **Result** (`.b5-experiments/spine-20261125/merge33-34-20261130/wide1`, the same 54 files and default flows, pinned to the performance cores, every tenth state probed, 666 s wall after an 891 s incremental probe build): 2,118 of 2,118 tests passed; setup 9,351 of 9,351; match starts 1,831 of 1,833; gameplay **7,015 of 7,376** (was 6,967; 33 alone 6,994, 34 alone 6,988, so the gains add up); 0 command divergences, projections included; no probe diverged and no Rust error.
  - `action:play` 284 of 376, `action:attack` 880 of 951, `aftermath` 223 of 248, `action:activate` 275 of 326.

**Phase 2 gameplay spine, milestone 35 (activation effect ops), done (2026-11-30):** built on `9cc6fc8c`, in parallel with milestone 36 (`combatEventAttacks` and neutralization).

- **Translated, options legality** (`engine/activation_options.rs`): the twelve ops that stopped it (`adjustTensionBetweenFactions`, `cancelConflict`, `continuityCard`, `discardEnhancementReversibly`, `gainBabylonInfluence`, `grantAbilityConversion`, `grantParticipantHalfDamage`, `removeDamage`, `responseCard`, `reverseLastTensionChange`, `reverseLastUnrestChange`, `takeControl`), with their clauses: a repairing removal, the `kulan` fleet, the `legend` continuity card, faction targets and `any-in-play` targets.
- **Translated, activate command** (`engine/activation_command.rs`, `conflict_rewards.rs`, new `engine/activation_ops.rs`): conflict targets; `raiseTensionRace` with `setTension`; a fixed `chosenConflictStrength` with its prompt and the `activated-conflict-strength` answer; `blankParticipantWeapons` with `suppressTextUntilEot`; `conflictType`, `conflictTypes`, `requireConflictBabylonLoss`, `requireConflictIsBabylon4`, `targetAttachedHost`; and the ops `removeDamage` as a free healing, `reverseLastTensionChange`, `reverseLastUnrestChange`, `grantParticipantHalfDamage`, `cancelConflict`, `discardEnhancementReversibly`, `gainBabylonInfluence`, `grantAbilityConversion`.
- **Guarded, by name:** `takeControl`, `responseCard`, `continuityCard` and `retrieveTopNamedDiscard` in the command (`activate: an untranslated effect op`); faction targets, signed amounts and other fields in the command (`activate: an untranslated ability field`); `activate: a civil-war tension destination`; a token-paid or influence-gap strength; `weaponSuppressionPreviews`; `hope` and `power-supreme` responses; continuity cards other than `legend`; a removal with a healing cost; `cancelChosenConflict: a late conflict`; in `setTension`, a value above five, a tension discard source, an air-tension partner, a diplomatic state and a defense treaty.
- **Result** (`.b5-experiments/spine-20261125/spine35-20261130/wide1` in the main checkout's experiments folder, the same 54 files and 2,118 tests, pinned to the performance cores, 680 s):
  - setup 9,351 of 9,351; match starts 1,831 of 1,833; gameplay **7,026 of 7,376** (was 7,015); 0 command divergences, projections included; no probe diverged and no Rust error; 2,118 of 2,118 tests passed;
  - `action:activate` 284 of 326 (was 275), `action:attack` 881 of 951, `action:support` 155 of 181;
  - `activation options: an untranslated effect op` fell from 25 to 2; `activate: an untranslated ability field` is 9 (was 7) and `activate: an untranslated effect op` 10, as commands now reach the command itself;
  - probes (matched): `activatedTargetLegal` 1,093 of 1,281, `sharedActivationAvailable` 471 of 476, `activationAnswer` 446 of 504.
- **Frontier** of all gameplay commands: `foreignCharacterActions` 15, `substitutedInfluenceFloor` 11, `combatEventAttacks` 11 (milestone 36), `activate: an untranslated effect op` 10, `activate: an untranslated ability field` 9, `conscriptFirstOwnRace` 9, `hasTensionOppositionDuty` 8, participant policies 8, `canNamedReplace` 8.
- **Validation.** Planted errors (`planted1`, one build, three files): the tension raise off by one was reported (1 command, plus `beginActivate`, `beginActivateReadied` and `activationAnswer` probes) and the inverted unrest reversal was reported (1 command). A third, the `any-in-play` face-down agenda test inverted, was **not** reported. The sources were restored, touched and checked by hash before `wide1` was built. `cargo check --features node`, clippy (plain and `--all-targets`, `-D warnings`) and `cargo test` (154) pass on the committed sources. `diag1` used a temporary build whose guards named the op; it was not committed.
- **Unverified:** `blankParticipantWeapons`, `participant_weapons` and `suppressTextUntilEot` were never reached (Security Detail stops at `weaponSuppressionPreviews`); no planted error or per-op check shows that a run compared `cancelConflict`, the half damage grant, the healing removal, the conflict strength answer, the `kulan` or `legend` clause, a faction target or the `any-in-play` clause. No full gate ran, and `--all-features -D warnings` was not run.
- **Merge with milestone 36:** both change `conflict_rewards.rs` (`apply_ops` card-target list and match arms; 36 splits `repair_per_base_military`, 35 renames `remove_damage_by_repair` to `remove_effect_damage`), `declarations.rs` (answered flows), `engine/mod.rs` and this file. 36 moves `check_neutralization` from `pump.rs` to `attack_command.rs`; 35 only calls it.
- **Proposed next parts:**
  1. `retrieveTopNamedDiscard` with the `discardRetrieve` response window, and the response card effects.
  2. The faction target of the command with its tension destination and signed amounts, and the civil-war destination answer.
  3. `weaponSuppressionPreviews`, `takeControl`, then `foreignCharacterActions` and `substitutedInfluenceFloor`.

**Phase 2 gameplay spine, milestone 36 (combat event attacks and neutralization), done (2026-11-30):** built on `9cc6fc8c`, in parallel with milestone 35 (activation effect ops). Code commit `09bd4377`.

- **Translated** (`engine/combat_events.rs`): `combatEventAttacks` and the act-of-war and ramming events, with the `combat-history-choice` prompt; `setTension` with `previewTension`, `recordTensionChange`, the something-in-the-air and diplomatic-state expiry; the interference combat aftermath; `declareWarState` with `declareWar` and the war relation. `neutralizeTarget`, `neutralizeReversibly`, `agendaRoundNeutralize`, `rescueNeutralizedFleetLeader`, `removeFromGame`, `neutralizeFleetLeaders`, and Chosen Ones. `checkNeutralization` and `markNeutralized` are now one translation each (`attack_command.rs`), used by attacks and effects, and `setDirectNeutralization` neutralizes.
- **Also translated**, because the ramming event stops there next: an event's mark-purge cost (`eventMarkCostSources`, the `event-mark-cost` prompt and the payment of one mark).
- **Two attack-path fixes** found while generalizing `markNeutralized`: `neutralizationHistory` is kept inside an aftermath play too, and a neutralization during conflict rewards is recorded for recovery. Casualty and neutralized-character records now use `currentResolving`. No sample command is known to reach any of the three.
- **Guarded, by name:** `politicsTensionOverflow`; `setTension: a tension discard`; `reconcileDefenseTreaties`; `declareWar: a monitored agreement`; `beginCivilWar`; `endTreatiesForWar`; `reconcileDiplomaticRatings`; `neutralizeFleetLeaders: a Starkiller retaliation`; `applyFleetSevereToLeaders`; `finishPlay: a mark cost beside another choice`; and the older `markNeutralized:` guards (conflict outcomes, extra severe damage, sustained or weakness actions, discarded leaders, removed hosts and locations). `purgeableMarkTotal: a marked card` also limits the mark-cost sources.
- **Harness.** `shadow-probes.ts` and `probe_play_answer` follow the `combat-history-choice` and `event-mark-cost` prompts. No new probe. No TypeScript engine or test file changed.
- **Result** (`.b5-experiments/spine-20261125/spine36-20261130/wide2` in the main checkout's experiments folder, the same 54 files and default flows, pinned to the performance cores, every tenth state probed, `@b5/*` aliased to this worktree):
  - setup 9,351 of 9,351; match starts 1,831 of 1,833; gameplay **7,042 of 7,376** (was 7,015); 0 command divergences, projections included; no probe diverged and no Rust error; 2,118 of 2,118 tests passed (658 s of tests, after an incremental probe build). `wide1`, the same code before the validation, gave the same counts;
  - against `merge33-34-20261130/wide1`, 27 commands moved to match and none stopped matching: `combatEventAttacks` 11, `markNeutralized` 6, `setDirectNeutralization` 6, interference tension 2, card targets 2.
- **Targeted** (`targeted2`, 8 files with the event, casualty and aftermath prompt flows, every third state probed): 541 tests passed, 0 command or probe divergences; `event-mark-cost` 2 of 2, `combat-history-choice` 2 of 2, no stop left in the combat consequence file.
- **Validation** (`mutation1`, the same 8 files): four planted errors in one build were each reported, 22 divergences: interference raising tension by 1 (`tensions`), Chosen Ones neutralizing the target instead of the sacrificed teep (`neutralizedAtSequence`), ramming damage one point high (`normalDamage`) and a neutralized target stamped with the next turn (`neutralizedAtTurn`). The sources were restored with `git checkout` and touched, and the addon rebuilt for `wide2`. Clippy, plain and `--all-targets`, reported nothing, `cargo check --features node` was clean and `cargo test` passed 154 tests.
- **Unverified:** no planted error covers `declareWarState`, the war relation, the mark-cost payment, the fleet-leader neutralization or the three attack-path fixes; no run is known to reach `agendaRoundNeutralize`, the rescue op or the something-in-the-air expiry. Rejection messages were not separately compared. `shadow.test.ts` was not run, `shadow-probes.ts` was not type-checked, no full gate ran, and `--all-features -D warnings` was not run.
- **Merge with milestone 35:** expected overlaps are `conflict_rewards.rs` (the `apply_ops` card-target and Shadow War skip lists, `reward_op_path`), `reward_ops.rs` (new op arms), `declarations.rs` (prompt flows; the file is CRLF) and this file. `pump.rs` no longer holds `check_neutralization`. `startSustainedBoost: neutralizing the source` in the activate command can now call `mark_neutralized`.
- **Proposed next parts:**
  1. `reconcileDamageFloors` (stops as `checkNeutralization`) and healing damage (`removeDamage by healing`), which open expendable and the state-treatment events.
  2. Reversal of the neutralization and casualty records (`reverseBenefit: another operation`).
  3. `conscriptFirstOwnRace` with its host prompt, and `purgeFactionMark`.


Step 1 implemented this design:

- **Hook point.** Add a Vitest setup file, for example `tools/kernel-parity/shadow.setup.ts`, active only when `B5_KERNEL_SHADOW` is set. It wraps `Engine.prototype.apply`, so it sees commands from tests that call `engine.apply` directly as well as from the `command()` and `play()` helpers. The test files need no edits. `vitest.config.ts` has no setup files yet, and tests run in the `forks` pool, so each worker loads its own copy of the addon.
- **Rust side.** Use the Node addon's resident handles (`open`, `apply`, `snapshot`, `close` in `crates/b5-kernel/src/node/resident.rs`), following `throughAddon` in `resident-finish.ts`. The addon already catches panics and invalidates its sessions. `open` currently takes the whole catalog on every call; add an operation that registers each distinct catalog once per worker.
- **Per command.**
  1. Hash the TypeScript state. If it differs from the hash recorded after the previous command, the test changed state outside `apply` (16% of sampled commands). Open a fresh Rust handle from the TypeScript state in that case, and also for an engine's first command and after any non-match.
  2. Apply the command in both engines.
  3. Compare the result, the snapshot, the random state, and `project()` and `projectEvents()` for every seat. Classify the command as `match`, `needs-gameplay` (with the flow) or `diverged` (with the first differing path from `firstDifference`).
- **Comparison rule.** Struct fields compare in any order. Record entries (TypeScript `Record<…>` types) and arrays compare in order. The typed-model generator in step 3 emits the list of record paths. Until it exists, treat `instances`, `receipts` and the other top-level records as ordered by hand.
- **Query probes.** For read-only methods whose arguments are IDs and scalars (derived stats, costs, thresholds, legal options), the harness asks both engines the same question on the synchronized state and compares the answers. This verifies leaf translations before any command that uses them can run in Rust. The harness checks that each probe leaves the TypeScript state hash unchanged, because some engine code writes temporary values such as `reactionBudgetQuote` into the state.
- **Projections.** Until the pilot translates `project()`, keep the existing reduced `seat-visibility` comparison and report projection parity as a separate column.
- **Sandbox engines.** The bot sandboxes (`public-action-sandbox.ts`, `turn-planning-sandbox.ts`) apply hypothetical commands through `Engine.apply` in large numbers. Cap the commands shadowed per test and report what was skipped.
- **Failing cases.** Write each non-match as a small file in the existing exchange format (`load`, `apply`, expected result and snapshot), so the CLI runner can reproduce it without Vitest.
- **Proving the harness works.** Check that it detects a deliberately injected result, state, record-order, random-state and projection mismatch before trusting its numbers.

After step 1, continue with phase 1 steps 2–6 as described in section 4.

## 1. Summary

The card-completion prerequisite is met, and the Rust crate builds and passes its own parity suite. However, the Rust crate covers only a small, board-gated fraction of the TypeScript engine. Its current method grows the Rust code faster than it adds coverage. Continuing that way would take months, and the remaining work would become harder as cards interact in more combinations.

The fastest path to a 100% port is to stop porting observed scenarios. Instead, translate the TypeScript interpreter (`packages/engine-kernel/src/engine.ts`) method by method into Rust over a typed state model. Measure progress by running the existing fixture suite with the Rust engine shadowing every TypeScript command. Card rules are already data that both languages share (`card-rules.v1.json`). A faithful interpreter port therefore covers all 1,716 enabled cards at once, rather than one board shape at a time.

## 2. Current state (measured 2026-11-23)

| Measure | Value |
| --- | --- |
| Owner printings enabled / blocked / normalized | 1,716 / 0 / 13 of 1,729 |
| TypeScript engine (`engine-kernel/src`, non-test) | 5.0 MB; `engine.ts` alone 3.6 MB, 33,869 dense lines, about 2,500 methods |
| Shared card rules (`card-rules.v1.json`) | 771 KB, 337 distinct effect ops; `card-behaviors/index.ts` has only 9 functions left |
| Rust kernel (`crates/b5-kernel/src`) | 3.4 MB, about 95,000 lines in 43 files; `resident_event.rs` alone is 1.37 MB |
| TypeScript pending-decision flows (`resume.flow`) | 384 distinct |
| Flows referenced anywhere in Rust | 43 (about 11%) |
| Decision kinds referenced in Rust | 100 of 201 |
| Effect ops named in Rust | 335 of 337. These are named, not general; most are accepted only on specific board shapes. |
| Fixture test files (TypeScript) | 561 |
| Fixture files feeding Rust parity traces (`captureFixture`) | 1 (`core.test.ts`) |
| Resident parity runner (`tools/kernel-parity/resident-finish.ts`) | 46 scenario functions, 104 distinct cards, passes in 612 s (release build) |
| `cargo check --all-targets` | Clean, 15 s |
| Rust `#[test]` functions | 133 |
| Git status of the Rust work | Committed on `rust-port` (`41b2d53b`) during phase 0. |

### What the review sample shows

The sample is 46 of the 551 top-level fixture files (every 12th by name, 1,314 tests). The card-matrix files were not sampled. Method counts cover methods of the `Engine` class only.

| Measure | Value |
| --- | --- |
| Commands applied | 13,070 (12,814 accepted, 256 rejected) on 1,684 engines |
| Match-setup commands (never reach `submitChoice`) | 75.7% |
| Setup before the match starts (acknowledge, deck submission, earlier opening selections) | About 66% of commands, executing 128 methods in total |
| The opening selection that starts the match | 9.2% of commands, executing 468 methods, mostly option generation for the first action |
| Gameplay commands | 3,175, with 913 distinct sets of executed methods |
| Engine methods executed per gameplay command | Median 474, mean 421, maximum 735 |
| Methods shared by gameplay commands | 136 run in at least 90% of them; 427 in at least 50% |
| Engine methods executed by the sample | 1,527 of about 2,500, which is 73% of `engine.ts` by size |
| Commands preceded by a state change outside `apply` | 2,101 (16.1%) |
| Mean serialized state | 72 KB |
| Key pairs serialized in both orders, by object type | Card instance 175, conflict 382, match state 129, pending decision 20, faction 17, commitment 13 |
| Records with integer-like keys (which JavaScript reorders) | None seen |

Translating methods in the best measured order unlocks commands as follows. A command counts as unlocked when every method it executed is translated.

| Engine methods translated | Share of `engine.ts` by size | Sampled commands unlocked |
| --- | --- | --- |
| 200 | 6% | 65.8% (setup only) |
| 500 | 22% | 75.5% (all setup) |
| 1,000 | 40% | 87.3% |
| 1,250 | 51% | 94.5% |
| 1,500 | 72% | 99.8% |

Three conclusions follow:

- Setup before the match starts is cheap to port and makes a good pilot.
- Almost no gameplay command can match until several hundred shared methods exist in Rust, so that shared set is the critical path.
- Many of the shared methods generate legal options, judging by their names (`actionOptions`, `abilityActionPlans`, `activationChoices` and similar). Those that leave the state unchanged can be verified with query probes before any command runs.

Properties of `engine.ts` that the translation must handle consistently:

- About 990 methods take a `CardInstance` parameter and about 330 take a `ConflictState`. These are references into the mutable state, which Rust cannot hold while the state is mutated.
- 1,857 `throw` statements signal rejection. `apply` restores a cloned checkpoint when one is thrown. Four thrown classes are control flow, not errors (`RuleCommandPaused`, `RuleCommandSettled`, `MonitoredCommandWarning`, `PaymentApplicationRefused`).
- 68 private fields outside the snapshot carry context during a command, and 131 `finally` blocks restore them.
- 13 sites build a what-if engine over a cloned state with `Object.create(Engine.prototype)`.
- `resume` payloads are typed `Record<string, unknown>` in `model.ts`, so their shapes cannot be generated from the types. `model.ts` has 1,275 optional fields.
- 875 lines are longer than 500 characters and hold 18% of the file; the longest is 4,249 characters.

### What works and is reusable

These parts are general, not tied to a board shape. They carry forward into the new approach:

- Snapshot schema v1 load/export, command-ID validation, and receipt and stale-version admission (`lib.rs`).
- Deterministic RNG covering the legacy seeded RNG and the private HMAC counter stream (`match_random.rs`).
- Influence payment planning (`influence_payment.rs`), deck validation (`deck_validation.rs`), the shared rule-pack loader (`card_rules.rs`), and event finalization.
- Seat and spectator visibility, reconstruction visibility, event projection and replay export (`resident_visibility.rs`, `resident_replay.rs`).
- The Neon Node-API addon with `forbid(unsafe_code)` and clippy `unwrap_used = forbid`, its resident handles and panic containment, plus the server backend selector (`typescript`, `rust`, `rust-resident`).
- The parity tooling: fixture capture, the CLI and addon runners, and diagnostics that report the first divergence.

### Why the current approach will not reach 100% efficiently

1. **Coverage is gated on board shape.** Handlers accept a command only on a recognized "supported board", such as an ambassador-only table, a peaceful table, or a conflict-free turn one. Otherwise they return `NeedsGameplay`. `resident_basic_action.rs` alone has 228 such exits. Every new card or interaction needs new gates, and gates multiply when cards combine.
2. **The code grows faster than the coverage.** The Rust code is already about 70% of the TypeScript engine's byte size but covers about 11% of its decision flows. Extrapolating that ratio, the finished port would be several times larger than the reference it mirrors, and harder to review.
3. **State is untyped JSON.** All gameplay reads and mutates `serde_json::Value` paths (for example `self.snapshot["instances"][id]["zone"]`). The compiler cannot catch a misspelled field or a wrong type, so each slice needs a parity run to find mistakes that a type checker would catch in seconds.
4. **The coverage signal is narrow.** Parity runs on 46 handwritten scenarios and one fixture file. The 561-file fixture corpus, which already encodes the rules oracle, is not used as the Rust acceptance signal.
5. **The live bridge reopens the match on every command.** It serializes the full checkpoint and catalog into the addon for each command. That works for an experiment, but it is not the resident-handle design the migration plan requires.

## 3. Strategy

The strategy has five parts:

- **Translate, don't re-derive.** Port `engine.ts` structurally: same methods, same control flow, same pending and `resume.flow` protocol, same event and receipt construction. Translate the whole effect-op interpreter generically, so every card that uses an op works on every board.
- **Use the type system.** Back the game state with typed Rust structs that reproduce the existing snapshot, so the compiler catches most translation mistakes.
- **Verify every command against the live TypeScript engine.** Run the existing fixture suite with Rust shadowing each command. Because Rust is reloaded from the TypeScript state after a non-match, each command gets its own verdict. The headline metric is "gameplay commands with exact parity / total gameplay commands", alongside "flows ported / 384" and "fixture tests fully matched".
- **Order the work by measurement.** Record which engine methods each command executes, and translate in the order that unlocks the most commands per unit of source. Verify read-only leaves with query probes while the commands that use them are still locked.
- **Settle the conventions once.** One stream translates the match setup first and records how each recurring TypeScript pattern maps to Rust. Parallel streams start after that.

The TypeScript engine stays the compatibility oracle. Source-linked fixtures stay the rules oracle. A disagreement between them is resolved in TypeScript first, as a separately reviewed behavior change, exactly as the existing plan requires.

## 4. Phases

Each phase lists its exit gate. Phases 2 and 3 run in parallel across several agents or engineers once phase 1 is done.

### Phase 0: Secure the work and freeze the reference (0.5 day)

1. Stop concurrent edits to `crates/b5-kernel`, then commit the current Rust work and server bridge on a `rust-port` branch. Do this even though the work is unreviewed, so nothing is lost.
2. Tag the TypeScript reference commit (`rust-reference-v1`). From then on, any change to `engine.ts` behavior needs a matching Rust change in the same commit, or must wait until parity is reached. Performance-only TypeScript work should pause; it moves the oracle without adding value to the port.
3. Record the frozen reference provenance as `AGENTS.md` requires: commands, versions, and the full `test:validate` result in a fresh validation workspace.

**Exit gate:** clean commit, tagged reference, and recorded green TypeScript gate.

**Status (2026-11-23):** done. The work is committed on `rust-port`, with the TypeScript bug fixes in separate commits ahead of the Rust snapshot. The reference is tagged `rust-reference-v1`, and its provenance is in [`docs/rust-reference-v1.md`](docs/rust-reference-v1.md). The full gate is green. It now runs the three tests that time real child processes in a separate single-worker stage, so they don't time out under parallel load.

### Phase 1: Shadow harness, typed state and pilot (5–7 days)

This phase is the critical path; everything after it parallelizes.

1. **Shadow differential harness.** Build the harness described under "Resume point". It replaces both the trace corpus and the batch runner of the earlier plan.
2. **Coverage report and method map.** In the same run, record the engine methods each command executes. Write `docs/generated/rust-port-coverage.md` with:
   - gameplay and setup commands by outcome, per flow, per effect op and per fixture file;
   - fixture tests in which every command matched;
   - the translation order that unlocks the most gameplay commands per unit of source;
   - the engine methods that no fixture executes. These have no differential oracle yet.
3. **Typed state model.** Generate Rust structs from the TypeScript `MatchState` types in `model.ts`, for example with a `ts-morph` script under `tools/kernel-parity/`.
   - Records become insertion-ordered maps. Struct-like objects become structs, and their inline anonymous types get generated names.
   - Optional fields distinguish missing from `null`.
   - The generator also emits the list of record paths that the harness compares in order.
   - `resume` payloads are untyped in TypeScript. Keep them as `Value` at first. Give each flow a typed payload when that flow is translated, based on the code that builds it and the payloads the shadow run observed.
4. **Round-trip gate.** Every state the shadow run loads into Rust must deserialize into the typed model and export equal to the original under the harness comparison rule. Add numeric, order, and hash golden vectors as described in Milestone B of the migration plan, with explicit JavaScript number semantics (`i64`/`f64` per field, and `Math.floor`/`Math.trunc` equivalents). Keep an assertion that no record has integer-like keys, because JavaScript would reorder them.
5. **Method packets.** Generate one formatted file per engine method under an ignored output directory: the method body run through a formatter, the signatures of the methods it calls, and its callers. The reference source stays untouched. Translators read packets instead of 4,000-character source lines.
6. **Pilot: match setup.** One stream translates the roughly 130 methods behind acknowledge, deck submission and the opening selections before the match starts into the new `engine/` module tree, including the `apply` wrapper, receipts, events and the parts of `project()` those states need. The pilot decides the conventions below and records them in the crate README:
   - **State references.** Methods take typed IDs and look the object up when they need it. Where TypeScript deliberately keeps a detached copy, Rust keeps an owned clone.
   - **Rejection.** A TypeScript `throw` becomes `Err` propagated with `?`. `apply` restores the checkpoint clone on `Err`, as TypeScript does. The four control-flow classes become variants of the same error type and are handled in `apply`.
   - **Command context.** The 68 scoped fields move into one context struct. A single helper sets a field for the duration of a closure and restores it on every exit path.
   - **What-if engines.** The engine is the state, the context, and shared read-only dependencies, so a query engine is a state clone.
   - **JavaScript semantics.** Each helper such as `js_locale_compare` has one definition. Ad-hoc reimplementation is forbidden.
   - **Naming.** Each Rust function keeps the TypeScript name in snake_case and a one-line `// ts: Engine.methodName` locator.

**Exit gate** (met 2026-11-25; the evidence is under "Step 6 status" in the resume point):

- The shadow run completes over the full fixture suite and detects each injected mismatch.
- The round-trip gate passes for every loaded state.
- The baseline coverage report is published.
- Every acknowledge, deck-submission and opening-selection command in the suite matches on the translated engine, including seat projections. The one exception is the opening selection that starts the match, which belongs to the gameplay spine.
- The conventions are written down, and the pilot's measured throughput (source translated per day, divergences per unit) replaces the estimate in section 5.
- An indicative paired timing of the setup commands on both engines is recorded. It is an early input on whether the port is worth finishing, not acceptance evidence; Milestone F still decides.

### Phase 2: Structural translation of the engine (2–3 weeks wall-clock, parallel)

1. **Read path first, in parallel.** Translate `stats.ts` (89 exported functions), the engine's read-only query methods including legal-option generation, and the rest of `project()`. Query probes and the projection comparison verify these on every synchronized state, so several streams can work on them before any gameplay command runs in Rust.
2. **Gameplay spine, one coordinated stream.** Translate the methods shared by ordinary gameplay commands: `submitChoice`, the reconcile and `pump` sequence in `executeCommandBody`, and the methods the coverage report shows in most gameplay footprints (427 methods run in at least half of the sampled gameplay commands). This is the critical path. Nothing else can show command-level parity until it lands. Its first milestone is the opening selection that starts the match.
3. **Flow units in unlock order, in parallel.** Assign the remaining methods as units taken from the measured translation order. Use the static call graph only to place methods that no fixture executes. Each unit owns its module files.
4. **One engine, no board gates.** New code goes in the `crates/b5-kernel/src/engine/` module tree, as one `Engine` struct over the typed state. A command whose flow is not translated yet returns `NeedsGameplay`. That is the existing honest fallback and leaves the checkpoint untouched. No other board-shape gates are allowed.
5. **Rules for translation units.** Each unit must:
   - be translated faithfully, including the TypeScript tie-breaking, iteration order, and message text, without optimizing it;
   - follow the crate's safety rules (no `unsafe`, no `.unwrap()`, errors propagated with `?`) and the pilot's conventions;
   - land with its coverage delta (commands unlocked, or query probes passing), and must not introduce any new `diverged` result;
   - not run more than one unit ahead of verification. Code that no command or probe exercises yet is listed in the coverage report as unverified.
6. **Test cadence (adopted 2026-11-25).**
   - When a feature or unit is finished, run a quick shadow run (`B5_KERNEL_SHADOW_QUICK=1`) on the test files that reach its code, plus its Rust unit tests. Choose the files from the method footprints of the latest full run, not by guesswork.
   - Run the full gate run (all checks, whole suite) much more seldom: after a large chunk lands, such as a merged batch of stream branches or a step's exit. Fix what it finds before the next chunk.
   - Run one heavy shadow run at a time. On 2026-11-25, three concurrent full runs held 20 threads at 100% for hours and caused wall-clock test failures.
   - See `docs/kernel-shadow-harness.md`, "Quick runs and gate runs".
7. **Retire the board-gated `resident_*` modules.** Keep them as an alternate path only until the translated engine passes the 46 resident scenarios. After that, delete them and keep the reusable modules listed in section 2. The 46 scenarios remain as end-to-end regression tests.

**Exit gate:** all 384 flows are translated, the round-trip gate still passes, and no command in the fixture suite returns `needs-gameplay`.

### Phase 3: Burn down divergences to zero (1–2 weeks, overlaps phase 2)

1. Triage `diverged` results by first differing path, grouped by flow and op. Divergences usually cluster on a few shared mistakes, such as iteration order, numeric semantics, or missing-versus-`null` fields. Fix the cluster, not the individual card.
2. **Differential self-play.** Drive TypeScript with the existing heuristic agents across all default decks and multiplayer seat counts, with the same shadow hook on the authoritative engine. Record seeds and shrink failing games to minimal command prefixes. This reaches positions that the fixtures never construct, and it is the first source of evidence for methods that no fixture executes. It can start as soon as the gameplay spine lands. These are computer-player matches, so run them from a frozen runtime with profiling enabled, as `AGENTS.md` requires.
3. For a method that neither the fixtures nor self-play execute, add a TypeScript fixture that reaches it. If that is not practical, publish the method as translated without differential evidence.
4. Add the Rust invariant and property tests listed in Milestone E: rejection atomicity, the random stream unchanged on failed commands, reversal of reversal, and hidden-information noninterference using paired hidden states.

**Exit gate:** zero unexplained divergences across the full fixture suite and N self-play games, with no reload after a non-match anywhere in the run. Agree on N, for example 5,000 games per seat count. Any remaining gap is published as a blocker, never silently excluded.

### Phase 4: Port the remaining engine-kernel surfaces (1 week, parallel with phase 3)

Seat projections, including the decisions, options and costs they show, are already compared from phase 1 on. The following remain to be ported or routed through the kernel API:

- `previewVisualPlacement` and any preview or quote that `project()` does not include;
- `public-state-reconstruction.ts`, `public-world-state.ts`, `monitored-*`, and `contextual-marks.ts`;
- tutorial, practice, and lab operations (currently "TypeScript only" in `rust-resident`);
- simulation primitives used by bots: `public-action-sandbox.ts`, `turn-planning-sandbox.ts`, and `sampled-continuation.ts`.

Bot policies themselves (`heuristic-agent.ts`, `learned-player.ts`) stay in TypeScript, as the migration plan specifies. They call Rust through the same authorized observation and decision API.

**Exit gate:** `rust-resident` accepts every match type, including tutorial, practice and lab, with the TypeScript application tests passing against it.

### Phase 5: Production bridge and system acceptance (1 week)

1. Replace the reopen-per-command bridge with resident native handles. Load the catalog once per process, run one serialized queue per match, and run native work off the event loop through async tasks; measure event-loop delay. A panic poisons the match handle, which then recovers from the last durable checkpoint.
2. Run the full Milestone E acceptance list from the migration plan: reconnect, persistence failure, stale and duplicate commands, saved games, historical replays routed by pinned backend, and bot fairness.
3. Extend `freezeComputerRun` to capture the Cargo lockfile, toolchain, and addon binary before any match evaluation.

**Exit gate:** the server, tutorial, finish-game, gateway, lobby and recording suites pass on `rust-resident`, and recovery is exercised.

### Phase 6: Measure, optimize, roll out (follows the existing Milestones F–G)

Benchmark the frozen TypeScript reference against the Rust candidate with profiling enabled, in sequential runs and in fresh result directories, following `AGENTS.md`. Optimize only measured hotspots, re-running the shadow suite after each change. Then roll out in the existing order: shadow, opt-in for new matches, then default, with rollback tested beforehand.

## 5. Effort and why this path is faster

| Path | Estimated time to full parity | Why |
| --- | --- | --- |
| Continue board-gated slices | About 2–4+ months; open-ended tail | Roughly 11% of flows in 4 days, extrapolated linearly, is about 5 more weeks for the flows alone. Interaction combinations then grow the gates super-linearly, and the code size grows faster than coverage. |
| Structural translation (this plan) | About 4–6 weeks wall-clock with 3–5 parallel translation streams | The interpreter is translated once for all cards. The fixture suite already exists as the oracle. Typed state moves most mistakes to compile time. Work parallelizes after the pilot and again after the gameplay spine. |

These estimates first assumed the agent-assisted throughput observed during 2026-11-20 to 2026-11-23. **The pilot measured structural translation (2026-11-25):**

- **Rate:** about 170k characters of TypeScript translated or guarded per stream-day, verification included. That is an upper bound, because partly translated functions count whole.
- **Divergences:** about one translation divergence per 170k characters reached a probe.
- **Engine methods:** at that rate the remaining 3.5M characters of method source are about 21 stream-days. With 3–5 parallel streams after the spine, that is 1–2 weeks of translation.
- **Spine:** the serial spine adds its own days on top.
- **Helpers:** the module helpers (`stats.ts` and others) add work on the same scale as the pilot's closure suggested.

The 4–6 week estimate stands; the measurement does not justify shortening it. The pilot's code was mostly read-only queries and reconcilers that setup leaves idle. Gameplay flows such as `resolveOptionNative` are denser, and branches deferred behind exact no-op guards still have to be translated. Re-estimate again from the coverage slope once the gameplay spine lands.

The gameplay spine is the main schedule risk. Until it lands, only setup commands and query probes show parity, so a slow spine delays every command-level signal.

## 6. Risks and mitigations

| Risk | Mitigation |
| --- | --- |
| TypeScript behavior keeps changing during the port | Reference tag plus a "dual change or wait" rule (phase 0). |
| Dense, highly coupled `engine.ts` makes partitions conflict | Assign units from the measured translation order. Build the gameplay spine in one stream. Give each unit sole ownership of its module files and merge daily. |
| Streams translate shared references, rejections and scoped fields differently | The pilot fixes the conventions before streams fan out (phase 1, step 6). |
| Snapshot compatibility (record order, missing versus `null`, number formatting) | Phase 1 round-trip gate on every loaded state before any gameplay translation starts. Key order inside struct-like objects is not compared, because TypeScript itself does not keep it stable. |
| JavaScript-specific semantics (floating-point math, sort stability, `localeCompare`, object key order) | Golden vectors plus helper functions with a single definition (for example, `js_locale_compare`). Forbid ad-hoc reimplementation. |
| Fixtures change state outside commands (16% of sampled commands) | The harness reloads Rust from the TypeScript state whenever the state hash changed between commands, and reports how often. |
| Reloading after a non-match hides errors that only show across commands | The exit gate of phase 3 requires a full run with no such reload. The coverage report also counts fixture tests that matched from first command to last. |
| The command count overstates progress, because setup dominates it | Report gameplay commands, distinct method footprints and flows. Report setup separately. |
| Methods that no fixture executes are translated without an oracle | The coverage report lists them from phase 1. Self-play and added TypeScript fixtures cover them, or they are published as unverified (phase 3). |
| Throwing away 3.4 MB of resident code feels wasteful | Its reusable 15–20% stays (section 2). The rest has served as a parity harness and is retired only after the translated engine passes the same scenarios. |
| Agents silently weaken parity to get green results | The comparison rule is fixed in the harness and covered by the injected-mismatch checks. Coverage reports are diffed in review, and a new `diverged` result blocks merges. |

## 7. Immediate next actions

1. ~~Build the shadow harness and prove it with injected mismatches (phase 1, step 1).~~ Done 2026-11-24.
2. ~~Run it over the full suite and publish the baseline coverage report and method map (phase 1, step 2).~~ Done 2026-11-24.
3. ~~Generate the typed state model and pass the round-trip gate (phase 1, steps 3–4).~~ Done 2026-11-24.
4. ~~Generate the method packets, translate the match setup as the pilot, and record the conventions (phase 1, steps 5–6).~~ Done 2026-11-25.
5. ~~Re-estimate from the pilot~~ (section 5, 2026-11-25), then start the read path and the gameplay spine (phase 2, steps 1–2).

## Appendix: how the measurements were taken

- Sizes come from file lengths in the working tree on 2026-11-23, including files that were uncommitted at the time.
- Flows: distinct `flow: "<name>"` literals in `engine.ts`, compared with string literals in `crates/b5-kernel/src/*.rs`. A flow referenced in Rust is not necessarily fully supported, so 11% is an upper bound on flow coverage.
- Parity: `cargo build --release --bin kernel-parity` into a separate target directory (`.b5-experiments/port-assessment-20261123/target`), then `npx tsx tools/kernel-parity/resident-finish.ts <binary>`, which passed in 612 s.
- Review sample: a Vitest setup file (`.b5-experiments/plan-review-20261123/probe.setup.ts`) wrapped every method on `Engine.prototype` and ran the 46 files listed in `sample-files.txt` beside it; all 1,314 tests passed. For each command it recorded the methods executed, a key-sorted hash of the state before and after, and the key order of the main object types. `aggregate.mjs`, `unlock.mjs`, `top-footprints.mjs`, `setup-footprints.mjs` and `gameplay-spine.mjs` in the same directory produce the figures in section 2.
  - A method counts as executed if any part of it ran. Functions outside the `Engine` class, such as those in `stats.ts`, are not counted.
  - A state change outside `apply` includes direct edits by a test and calls such as `restore`.
  - The unlock order is a greedy approximation that repeatedly completes the footprint with the most commands per untranslated byte. Method sizes are approximated by the distance between consecutive method declarations.
  - The 3 GB checkpoint estimate is 3,785 sampled checkpoints of 72 KB, scaled from 46 to 551 files.
  - The code-pattern counts are regular-expression matches over `engine.ts` and are approximate.
- No Rust code was built or run for the review, and the Rust resident runner was not re-run.
- No computer-player match evaluations were run for this assessment.
