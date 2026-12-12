# Shared cases the Rust harness marks unsupported

Checked 2026-12-12 against the case run in `.b5-experiments/rust-vs-ts-20261211/cases/rust-cases-1/rust-cases.json` (rust-port `6214695d`): 39,893 pass, 158 unsupported, 0 fail. Every unsupported case passes in TypeScript. Re-check only if the list in that file changes.

An unsupported case stops at the step named below; the steps before it did run and pass in Rust.

## Not needed for Rust (95)

These test how the TypeScript code is built, not a rule. Rust has no equivalent to test.

| Cases | Reason | Why not needed |
| --- | --- | --- |
| 75 | `spy`/`watch` call and read recorders | Count TS function calls and cache reads |
| 7 | `set` on a live behavior (heuristic-lennan-sheridan) | Patch a TS behavior object in place to feed odd values (`undefined`, `0`, `null`) |
| 4 | Non-finite numbers (`NaN`, `Infinity`) | JSON and Rust's typed state cannot hold them |
| 1 | `addContextualMark` with amount 0.5 | Rust's integer type rejects it before the call |
| 1 | `cloneMatchData` | TS deep-copy helper |
| 1 | `stats.withProjectionStatCache` | TS cache wrapper |
| 1 | `stats.preDamageAbility` helper call | TS cache identity test (the rule value itself passes elsewhere in the same file) |
| 1 | `orderedDiscard` returns a copy | JS array aliasing; Rust values are not shared |
| 1 | `prepareDiscardRecovery` keeps no caller arrays | JS array aliasing |
| 1 | `withDiscardBatch` scope | TS cache-scope test |
| 1 | engine fields (`engine.`) | Reads TS private engine fields |
| 1 | `roundUpFraction` (rules MOD07) | Pure TS arithmetic helper; Rust rounding is covered by the card cases that use it |

## Wired 2026-12-12 (branch `rules-fixes-10-26`)

The harness and probe now reach `reverseBenefit` (with a filtered operation and `[-1]`), `calculateParticipation`, `contextualControlPreviews`, `exportPublicHealing` (with `$out`), `cleanupConflict` / `applyConflictCardRewards` on a bound conflict, `conflictStrength` on a detached conflict, `behavior`, and more `damagedAftermathOverride` / `promptLocationConflictTarget` argument shapes. The `storedOnInstanceId` gap was a shortcut in the case, not Rust: the receipt in `heuristic-complex-replacements` now has the fields TypeScript's type requires.

Of the 63 cases the harness could not reach (listed in this file before the wiring), run again on that branch: **39 pass, 0 fail, 23 still unsupported, 1 not run** (ECO05 is in `rules.json`, a TypeScript-only file). The 4 non-finite cases stay with the 95.

## Still unsupported (23)

| Cases | Stops at | Note |
| --- | --- | --- |
| 5 | `calculateParticipation` argument 4: an ability override (participation-query) | Probe needs the override argument |
| 4 | Typed state (public-action-sandbox): `unknownPrivateChoice`, an `unknown` rating record, `null` presidency, `null` list | The cases feed malformed state to test TS rejection; Rust's typed state rejects it while parsing. Probably belongs with the 95 |
| 4 | Probe argument contract: `sponsorCost` `$ref` (sponsorship-query, also counts spy calls), `stats.attachedCards` with a null host, `damagedAftermathOverride` without `conflictTypes`, `promptLocationConflictTarget` without `resolveFirst` | Last two are defaults the probe could fill |
| 3 | `$invoke` / `$record` / `$partial` arguments (replacement followups, Senator resistance, Den'sha) | Case-language features the harness lacks |
| 2 | `reverseBenefit: operation outside the current state` (phase4-aftermath-states, phase4-paid-activation) | Operations these two cases build outside the state |
| 2 | `createPlanningContext` | TS computer-player API; probably not needed |
| 1 | Nested `$invoke` (public-state-reconstruction) | Case-language feature |
| 1 | `applyConflictCardRewards` on a detached conflict (inspection-conflicts) | The conflict is not in `state.conflicts` |
| 1 | Typed state: missing field `reversible` (heuristic-complex-replacements) | Another field of the same receipt; complete the case as for `storedOnInstanceId` |

None of the wired cases found a Rust bug.
