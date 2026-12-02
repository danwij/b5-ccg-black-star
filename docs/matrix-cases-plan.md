# Card matrix as case files (step 2b of the conformance cases plan)

Goal: the card matrix's tests run as JSON case files on both engines, like the other translated tests
(`docs/conformance-cases-plan.md`), so the Rust kernel is checked against the matrix's own oracles
without TypeScript at run time.

## What the matrix is

- **30,653 tests in the 8 `card-matrix-0N` shards**, 63% of the suite. They are generated per
  enabled card (1,716 subjects) and layer by `card-matrix/register-shard.ts`:

  | Layer | Tests | Engine? |
  |---|---|---|
  | core | 1,716 | yes |
  | mechanism | 1,716 | yes |
  | property | 1,716 | yes |
  | type-interaction | 23,789 (subject × declared type × up to 5 sampled counterparts) | yes, except one "has at least one enabled X" check per type |
  | spot | 1,716 | no: catalog and behavior-registry checks |

- `card-matrix/probes.ts` (3,743 lines) is a dispatcher. Each layer function is a chain of
  `if (<id list>.includes(card.id)) { probeX(card, counterpart); return; }` that sends the card to one
  of about 333 probe functions. Those probe functions live in 290 fixture modules (about 2.4 MB),
  and each one branches internally on the card and the counterpart (`if (peer.id === "owner:1343")`).
- Many of those fixture modules are already in case files. The phase4 tests call the same probe
  functions for named cards: `phase4-monitored-deal-peers.json` (wave 18) is
  `probeMonitoredDealPeer` for 2 subjects × 35 peers. 148 of the 290 modules have a related case
  file today.

So one generated test is "probe function F, branch B, with these card IDs". Translating 30k
generated
tests one by one would cost about 210M tokens and produce near-copies. Translating each probe
function once as a template with no branches would miss the branches.

## Approach: record, group by shape, translate one per group, generate the rest

1. **Record the dispatch** (tooling, one session). A matrix-only vitest setup wraps the exports of
   the fixture modules the matrix imports (`vi.mock` with `importOriginal`), so every generated test
   logs:
   - the probe function it reached;
   - its arguments as card IDs (subject, counterpart, interaction type);
   - its capture, with the commands and states that `tools/cases/capture.ts` already records.

   The log is plain data under `.b5-cases-verify/matrix/`, and the matrix itself is not changed.
   Spot-layer tests and the "has at least one enabled X" checks build no engine, so they go to
   `outOfScope` with that reason, as for other test files.
2. **Group by shape** (tooling, inside step 1). Two instances share a shape when they reach the same
   probe function and their captures have the same sequence of command kinds and the same number of
   expectations. A shape is a branch path through the probe function. Output: a table of shapes,
   each listing the probe function, its instance count and one representative test.
   **This table sizes the work.** Stop and report it before step 3.
3. **Templates in the case format** (harness, one session; TS and Rust).
   - A case file may hold `templates`: `{ "id", "params": ["subject", "peer"], "steps": [...] }`.
   - It may also hold `instances`: `{ "template", "name", "args": { "subject": "owner:8", ... } }`.
   - Both harnesses expand each instance into an ordinary test by binding its args as `${subject}`
     and `${peer}`. Expansion happens at load time, so the runner, the gates, and the Rust coverage
     table see plain tests.
   - Values that depend on the card (a printed cost, an ability) are read from `catalog.<id>` paths
     or computed with the existing `$add` / `$floorDiv` forms. Gate 2 catches a template that bakes
     in one card's literal.
4. **Pilot** (5 shapes, one agent each).
   - Pick shapes from different layers, including one large `type-interaction` shape and one
     whose module already has a phase4 case file.
   - The agent translates the representative like any test (same brief, same four gates), then
     generalizes it into a template.
   - A generator writes the instances of that shape from the step 1 table.
   - Measure tokens per shape and how many instances pass gates 1 and 2 without edits. Report the
     measurements, then size the remaining waves from them.
5. **Waves by shape** (as the current waves).
   - One agent per shape, grouped by fixture module so related shapes share context.
   - Gates per shape:
     - **gate 1 (runs) and gate 2 (same commands and states)** on every instance, since every
       instance has its own capture;
     - **gate 3 (mutations fail) and gate 4 (assertion count)** on the representative and on a
       sample of 3 instances, because they cost the most;
     - **coverage**: every generated matrix test name is either an instance or out of scope.
   - An instance that fails gate 2 shows that the shape grouping missed a branch. The
     instance splits into a new shape and is queued again; it is not edited by hand.
6. **Upkeep.** When the counterpart sample changes (`typeSampleSize`, a card enabled), rerun the
   recorder and generator. New instances of known shapes need no agent; a new shape goes to the
   next wave. `B5_MATRIX_FULL_TYPE_SWEEP=1` generates the full sweep from the same templates.

## Where the files go

- `packages/rules-fixtures/cases/matrix/<fixture-module>.json`: templates plus generated instances,
  one file per fixture module. Instances can be regenerated; templates are written by agents.
- `tools/cases/matrix-record.*` and `tools/cases/matrix-generate.mjs`: the recorder and generator.
- Progress (`pct.cjs`) counts matrix instances separately from the non-matrix tests.

## Out of scope

- Changing `plan.ts`, `probes.ts`, or the fixture modules. The recorder only observes them.
- Fixing Rust divergences the matrix cases find. They go to the engine discussion, as for the other
  case files. Most instances will start as "unsupported" in Rust: the current case run has 706
  passes against 5,904 unsupported tests.
- Running the matrix live against Rust. That is the approach in `docs/matrix-on-rust-plan.md`
  (untracked, author unknown): a Rust-backed `Engine` under the existing TypeScript matrix. It does
  not fit the case-file approach: the probes keep references to instance objects and write to them
  (`s.host.marks.vorlon = 2`), which a state taken from Rust would leave stale. Its differential
  signal already exists in the shadow gate (`tools/kernel-parity/shadow.setup.ts`), which replays
  matrix commands and queries on Rust.

## Estimates

| Step | Effort |
|---|---|
| 1–2. Recorder, shape table | one session |
| 3. Templates in both harnesses | one session |
| 4. Pilot, 5 shapes | half a day |
| 5. Waves | set by the shape count: about 333 probe functions, several shapes each. If there are 600–1,000 shapes at the current pace of 16 files per wave, that is roughly 40–60 waves, unless the pilot shows shapes are cheaper than files |

## Risks

- **Too many shapes.** If counterpart branches split most probe functions into many shapes, the
  shape count approaches the instance count and templates save little. The step 2 table shows this
  before any translation starts.
- **Card-derived values.** A template has to compute what the probe computed from card data. Where
  the vocabulary cannot (a probe reading derived text or deep behavior fields), the shape goes to
  `requests.md` like any other vocabulary gap.
- **Gate 2 at scale.** Each instance needs its own capture, so 30k captures. The recorder writes
  them in one pinned, parallel matrix run, and later verify runs reuse them under the existing
  newer-than-test-file rule.
