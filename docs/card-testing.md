# Testing card rules and interactions

**Since the TypeScript engine was frozen (2026-12-16):** implement in `crates/b5-kernel` only. For a new or changed card, "matrix" and "fixture" below mean hand-written case files that Rust runs, modelled on the existing ones in `packages/rules-fixtures/cases` (`matrix/` for the five layers). The requirements on what they must prove are unchanged; the TypeScript matrix and probes are not extended. See "Rules engine" in `AGENTS.md`.
The TypeScript commands below (`test:matrix`, `test:batch`, `test:validate`, the mutation runs) describe how the existing evidence was made. They are not a gate for new work.

## Goal

Prove that **every enabled owner-pool card** obeys **general rules** (R1 attack/damage/participation/economy) and that **shared mechanisms** compose correctly. When a card interacts with another **card type**, expand coverage against a **stratified sample** of enabled printings of that type (not the full cartesian product).

## Layers (required for each enabled card)

| Layer | What it proves | Harness |
| --- | --- | --- |
| Core rules | Attack exchange, neutralization math, leadership/fleet, influence floors with this card present | `probeCore` |
| Mechanism | One EffectOp or behavior flag used by this printing (plus illegal-neighbor type check) | `probeMechanism` |
| Spot | Enabled coverage + behavior template id resolves | `probeSpot` |
| Type interaction | Subject × sampled enabled printings of each interacting type | `probeTypeInteraction` |
| Property | Short legal sequence keeps zones, influence, uniqueness | `probeProperty` |

Automated suite: `packages/rules-fixtures/src/card-matrix/card-matrix.test.ts`  
Plan derivation: `buildCardTestPlan` / `interactionTypesFor` in `card-matrix/plan.ts`  
Counterpart sampling: `sampleCounterparts` in `card-matrix/counterparts.ts`

Run: `npx vitest run packages/rules-fixtures/src/card-matrix`

### Behavioral requirements for a passing layer

Layer registration establishes that a probe exists. The following requirements establish whether its assertions provide useful evidence:

- **Independent oracle:** derive expected legality and quantities from reviewed wording and the printing. Do not ask the subject's validator whether a case is legal and then assert the command agrees. Shared stat calculations may support the fixture, but the subject-specific permission decision being tested cannot supply its own expected answer.
- **Real sampled interaction:** use the sampled printing as the actual target, host, participant, payer, or affected source. Injecting it into an irrelevant zone and running a standard scenario elsewhere does not exercise that pairing.
- **Complete legal path:** a case expected to be legal must complete its commands and applicable choices. An arbitrary rejection is a failure, not an alternative passing branch. Assert actual payments, strength/damage/mark quantities, final zones, and participation status where relevant. A zero-quantity use can be legal; assert its cost and other effects explicitly.
- **Discriminating illegal neighbor:** justify rejection independently, assert it, and verify no incidental payment, rotation, or zone change. Do not infer the expected rejection from the implementation under test.
- **Same-engine property:** change the engine that was snapshotted, check invariants on the resulting state, restore, and replay that scenario. Compare settled recipient views or deterministic state, using stable command IDs when command receipts are part of the assertion.
- **Native command evidence:** each new or changed mechanism needs a material legal use through authoritative commands and its applicable choices. Direct scoring, private helper calls, synthetic state, or bypass flags can isolate a unit check, but cannot be the only evidence for a command, permission, protection, or continuation path.

Use the relevant [worked card-batch examples](card-implementation-examples.md). Existing examples demonstrate particular failure modes; a linked regression file is not a claim that every path in that mechanism is covered.

### Type-interaction expansion (sampled)

`interactionTypesFor` reads the card’s behavior (event/aftermath/activated targets, fleet-AOE ops, attach hosts, cannot-attack flags, etc.) and lists `CardType`s.

For each listed type, the matrix runs the subject against a **deterministic stratified sample** (default **5**) of enabled owner cards of that type — preferring mix of vanilla vs behavior-bearing, marked, and combat-capable printings, then evenly spaced ids.

| Env | Effect |
| --- | --- |
| (default) | Sample ≤ `B5_MATRIX_TYPE_SAMPLE` (default 5) per interacting type |
| `B5_MATRIX_TYPE_SAMPLE=N` | Cap sample size at N |
| `B5_MATRIX_FULL_TYPE_SWEEP=1` | Legacy exhaustive: every enabled printing of each interacting type |

Examples of declared interaction types:

- `aftermath.wear-and-tear` / `heavy-losses` → **fleets** as conflict participants
- `event.cannot-be-attacked-fleet` / half-damage grants → **fleets** (or characters) as hosts
- `character.cannot-attack` / `cannot-be-attacked` → **characters** and **fleets** as attack-pipeline peers
- Enhancement `attachTo: fleet` → **fleets** as attach hosts

If a type is declared but the enabled pool has zero cards of that type (e.g. no locations yet), the suite records that honestly and does not invent counterparts.

Vanilla bodies (no behavior ref) declare **no** cross-type expansion; they still run core / mechanism / spot / property.

**Why sample:** full subject×type sweeps grow roughly with enabled characters/fleets and do not stay feasible for the whole owner pool. Sampling keeps PR runs linear; use the full sweep env (or named fixtures) when hunting a type-wide regression.

## Authoring workflow (when enabling a card)

1. **Mechanism first** — Name the existing engine helpers for the card's changed entry/zone, mark, payment, ability-permission, targeting, political-endpoint, and receipt mechanisms as applicable. Prefer those shared paths; extend a helper with distinguishing tests when the sourced rule needs it. The matrix mechanism probe must hit the affected path (or extend `probeMechanism` for a new op family).
2. **Illegal neighbor** — Wrong target type must not match; covered in mechanism + type-interaction eligibility.
3. **Composition** — Keep named combat compositions in `phase4-combat.test.ts` for pipeline stacking (Strife × half damage, armor × resist, leader ≠ fleet participant). The per-card matrix does not replace those.
4. **Spot** — Owner-pool mapping stays `enabled` with a resolving behavior id (matrix enforces this).
5. **Type sample** — If the new text targets or modifies another type, ensure `interactionTypesFor` lists that type so the matrix includes sampled counterparts; add a discriminating pairwise in combat/primitives fixtures when a ruling needs a sharper oracle than the sample.

For the mechanisms being changed, also establish these contracts before enablement:

- **Permission exceptions:** identify exactly which gates are waived and which remain. Pair the new permission with an unrelated prohibition that must still apply.
- **Chained choices:** preserve actor/controller/admission semantics, the permission grant, source/target generations, and the owner of later action/event receipts. Serialize/resume at the relevant boundaries; verify temporary grants do not alter ordinary cached legality.
- **Ongoing actions:** create and associate the acting card's action record before applying its ongoing effect. Event-granted actions may need both a character-action dependency and granting-event receipts. Exercise cancellation, the matching repeat ban, and reversal of cancellation when supported.
- **Reversible lifetimes:** record actual deltas after limits and the specific entry, hand return, or relation affected. Test caps and a later use/replacement when relevant. An older reversal must not erase the newer state or replay unrelated entry effects.
- **Political targeting:** when wording concerns races/factions, use the edition's current political endpoints consistently in target generation, submission validation, and effect recipients. Add unsplit/split cases when civil war affects that mechanism.

These are conditional requirements for affected mechanisms, not a full cross-product for each vanilla printing. Reuse shared mechanism evidence and keep card-specific exceptions discriminating.

### Checking that a new probe can detect a bug

For a new or substantially rewritten probe family, perform focused mutation checks on representative legal uses:

1. Use an editable validation workspace under the experiment-storage instructions. Establish that the unmodified focused probes pass and retain the candidate source hashes.
2. Suppress the relevant subject effect without changing the test assertions. Run the affected probes and verify their quantity/zone assertions fail. A failure only in an unrelated core probe does not validate a type-interaction probe.
3. In a separate, clearly labeled run, make a known-legal subject path reject. Verify the relevant probe fails rather than taking a permissive rejection branch. Use a positive case for a family that also tests rejection.
4. Retain the mutation, run configuration, source hashes, and intended failing assertion names with each result. Import, syntax, collection, or unrelated failures do not demonstrate sensitivity to the intended defect.
5. Restore the original candidate source exactly and verify its hashes, rerun the affected focused checks, then run the normal final gate once the candidate is stable.

Do not mutate production sources, frozen runtimes, shared dependency trees, or an active validation run. Do not run the entire owner-pool suite for each mutation or repeat unchanged family checks for every printing. Mutation checks complement source-backed expectations; they cannot establish the correct rule on their own.

## Named pairwise / ruling cases

Still write focused fixtures when sources or dependency analysis say two texts interact specially (e.g. `Wastelands`+attack, `Carrier Group`+squadron, participant-fleet aftermath × leader-of-fleet). The type sample proves breadth cheaply; named pairs prove the hard edge cases.

## Inventory of unfinished cards

- Living index: [blocked-cards.md](blocked-cards.md)
- Generated listing (by reason): [generated/blocked-cards.md](generated/blocked-cards.md)
- Regenerated by `npm run triage:cards`

Enabled count alone is not coverage. Registration checks fail if an enabled card skips a layer or a declared type interaction has no probe path. Authors and reviewers must also establish the behavioral requirements above; the presence of a probe and a large passing count do not establish the quality of its assertions.

## Faster batch validation without reducing coverage

The per-card matrix is registered across **eight deterministic ID shards** so Vitest's
file workers can run it in parallel. Every enabled printing belongs to exactly one
shard. Each shard uses the **complete enabled pool** for counterpart sampling;
the five layer bodies and default sample size are unchanged. The original
`card-matrix.test.ts` retains the global plan/layer checks. `shards.test.ts` guards
complete, unique partitioning. Existing `test`, `test:matrix` and `test:matrix:full`
commands still discover the complete matrix.

During implementation, run selected subjects plus explicitly chosen relevant
regressions, including native legal/illegal, interaction, snapshot, reversal and
client/server choice tests as applicable. For example:

```powershell
npm run test:batch -- --cards owner:280,owner:566 --files packages/rules-fixtures/src/phase4-coordinated-fire.test.ts packages/rules-fixtures/src/coordinated-fire-opening.test.ts apps/client/src/coordinated-fire-choice.test.ts --workers 4
```

This uses `B5_MATRIX_CARD_IDS` for subjects only. Unknown/disabled IDs fail
collection; counterpart eligibility and sampling still use the full pool. The
focused command is an iteration aid, **not completion evidence for the full suite**.
Choose regressions from the actual changed dependencies; the command does not
claim to infer engine impact from file names.

After the batch stabilizes, regenerate triage, owner coverage, blocked inventory
and backlog once using the existing commands, inspect those artifacts, then run:

```powershell
npm run test:validate -- --workers 4
```

This runs TypeScript, the Node deck-library tests and **one unfiltered Vitest
suite**, including all matrix shards and relevant regressions. It clears inherited
subject filters and enforces at least the normal five-counterpart sample. It
retains an explicit exhaustive-sweep request. A separate complete matrix run
immediately before this gate is redundant. After a failure, iterate on focused
checks, then rerun the final gate after fixes. Do not claim full validation when
the final gate fails or has not run. If remaining failures are proven unchanged
and outside the batch, report the bounded card results separately from the failed
full gate, retaining the baseline/source comparison evidence. Do not weaken or
disable those tests. Required card/source decisions and generation checks remain
part of the batch workflow.

Both commands retain Vitest JSON and a `summary.json` under ignored
`.test-results/<timestamp>-<mode>-<pid>/`. The summary records total wall time,
stage durations, Node/platform, worker selection, test totals and per-file elapsed
times sorted slowest first. File times exclude some startup/collection overhead;
use overall wall time to compare runs. Reports include failures and commands
return a failing exit status. No results are cached or reused across revisions.

Worker count is optional: omit it to use Vitest defaults, or compare bounded
counts (for example 2 and 4) on the same revision and workload. Alternate order,
repeat runs, and compare wall-time distributions before choosing a machine's
setting. Sharding adds some module startup/memory cost; **no measured speedup is
claimed until those runs are performed**. The exhaustive type sweep remains an
explicit regression-hunt command, not a replacement for the default gate.


### Catalog-growth preflight

Before the full gate for a card batch, audit deterministic counterpart changes on existing subjects and fixed catalog-size assertions. When enabling owner events, update the explicit enabled-event count in `generic-event-costs.test.ts` to the reviewed pool total while retaining every per-printing cost assertion. Run the changed guard in the focused checkpoint. Group changes in sets of five; use a smaller full-suite checkpoint when sourced rules require broader engine work.

### Enabled-pool fixture inventory and boundary checks

Run `npm run audit:fixtures` after fixture or behavior changes to refresh `docs/generated/enabled-card-fixture-inventory.json`. It covers enabled owner printings and published seed definitions, records every behavior field path, and links assertion sources. `card-fixture-inventory.test.ts` rejects a behavior-bearing enabled printing with no explicit fixture source reference. These references locate evidence for review; they do not certify its quality or replace native and discriminating scenarios.

The pool-wide blanking and activation-zone audit files supplement per-card fixtures with shared invariants and native attack/command checks. The matrix's replay supplement requires a real pass to change the opportunity, then restores and repeats it on the same engine, comparing state and both views. See [the enabled-card audit record](enabled-card-fixture-audit.md) for scope and source oracles.

For these new probe families, `npm run test:fixtures:mutations` runs effect-suppression and known-legal-rejection checks in an editable validation workspace. `npm run test:fixtures:mutations -- --boundaries` checks the pool-wide probes. Each run retains its baseline, exact mutation, hashes, intended failing assertions, and restored-baseline result under its own `.test-results` directory. Mutation checks do not run automatically during ordinary validation and cannot run against a production or frozen source tree.


## Costs, reactions and loyalty batch

The [twenty-card worksheets](costs-reactions-twenty.md) link exact printing guards, native command/restart cases, actual peer fixtures and same-engine restore/replay. Guarded optional responses preserve the original action actor and private checkpoint. Ready skips, restricted-entry influence versus card purchases, redirected mark lifetime/reversal and multi-loyalty admission have independent distinguishing assertions. New probe families require effect-suppression and known-legal rejection checks, restored byte hashes, full-pool counterpart preflight and the unfiltered validation workspace gate.


The [agenda/final-action/response worksheets](agendas-rounds-twenty.md) cover exact owner guards and Full Mobilization's guarded published erratum. Native normal/restart and public reconstruction checks distinguish reveal-before-initiation ordering, one-time resumed support, private searched prefixes, sustain quotas, actual benefit ownership, entry/capture revisions, secondary rewards and rule-based surrender income. Each new matrix family uses actual full-pool counterparts, independent assertions, same-engine restore/replay and both effect-suppression and legal-rejection mutation checks before the unfiltered validation gate.
