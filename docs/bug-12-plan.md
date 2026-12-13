# Bug 12 plan: targets are named at initiation, not at declaration

Branch: cut from master after the master merge lands. Plan only; nothing has been built or run for it yet.

## Rule

- **R1 p. 12, Step 2 "Reveal and Initiate Conflicts":** after everyone has decided whether to declare, all face-down conflicts are revealed. They are then initiated in declaration order, and the target is named at that point.
- **The R1 sample covers agenda conflicts too:** Knowledge is Power names its target in step 2.
- **R2:p135:e10, war:** the source is announced at declaration and the exact target (location or race) at reveal.
- **Today:** both engines ask for the target during `resolveDeclare` and log it publicly before the reveal.

## 1. Engine change (TS first, then Rust)

### Order of work

1. **Model.**
   - Add `targetPending` to `ConflictState`: the target-prompt descriptor, i.e. its kind, gate and resume partial.
   - Add `MatchState.conflictInitiation = { order: conflictId[], index, chooserSeat }`.
   - Regenerate `generated.rs` with `rust-model.mjs`.
2. **Declaration.**
   - Declaring a conflict calls `addConflict` with status `declared` and stores the target prompt instead of opening it.
   - Admission does not change: a card is offered only if at least one legal target exists now (`conflictTargetPromptHasOptions`, from bug 25).
   - Inventory of the 35 `*-target` resume flows: these open at declaration and move:
     - `faction`, `fleet`, `location`, `character`, `agenda`, `discard-character`, `any-in-play` and `faction-pair`, each as `-conflict-target`;
     - `multilateral-targets`, `war-target`, `race-conflict-target`, `printed-conflict-target`, `time-jump-target`, `bluff-target`, `arms-race-target`.
   - The others are not declaration targets: aftermath, event, activate and similar.
3. **`revealConflicts`.**
   - Reveal every card first, as now.
   - Then walk `conflictInitiation.order`. For each conflict with `targetPending`, open the same prompt for its initiator.
   - Each target flow's resume changes from "addConflict, cursor++, promptConflict" to "bind the target on the existing conflict, then `continueInitiation()`".
   - After the last conflict, run what reveal runs today: `determineDeclarationConflict`, `applyInitiationSupport`, the bluff and verdict steps, and the existing log lines, which move to the moment each target is named.

### Declaration-time checks that must move or change

- **ISA finalize (`finalizeIsaDeclaration`, called from `promptConflict`).**
  - It needs the target: psi ward, Grey Council Fleet military restriction, ISA prohibition and the Superfleet override payment.
  - It moves to the moment the target is named.
  - Target prompts must filter targets these checks would refuse.
  - At declaration, the check becomes "some target passes".
- **Muddy the Waters (`muddyDeclaration`, `completeMuddyDeclaration`, the `muddy-exchange` flow, `beforeIds`).**
  - The exchange swaps a declared conflict before reveal, so the swapped-in card now carries `targetPending` rather than a target.
  - `muddyQuote` previews have to stop at declaration.
- **Feint (`feintConflicts`, `feintDuty`, `applyFeint`).**
  - It selects one of the actor's declared conflicts and reveals a card.
  - Its duty is bound by conflict id, which is fine, but any target read moves to initiation.
- **Repeat declarations (`repeatConflictSeat`).**
  - Plague-return (line ~5052) sets `targetFactionSeat` at declaration, and Time Jump does the same through `timeJumpFinish`.
  - Both become `targetPending`, keeping their pre-filtered options.
  - `repeatConflictSeat` cursor handling stays.
- **Agenda declarations** (`agendaVictoryDeclarations`, agenda-origin `addConflict` at ~3778): the target moves to initiation, as the R1 sample shows.
- **Deck declaration (Bester, `deckDeclaration`).** Its legality preview runs `resolveDeclare` in a check engine, so the preview must stop at declaration.
- **Immediate declarations (`immediateDeclaration`, action-round declare-and-initiate effects):**
  - No change: these initiate at once, outside the Conflict Round.
  - Needs one confirming source check.
- **`monitoredDeclaredTargets`, `prepareProlongedConflicts` and `opportunityDeclarationBoundary`** each read targets of declared conflicts. Each one is re-pointed to named targets, or confirmed as not needing targets.
- **Public log lines.**
  - Lines like "X targets Y." are written at declaration, for example the faction-pair flow at 3359 and the lines the bug-12 doc lists.
  - They move to initiation.
  - Declaration logs only "X declares a conflict" (face down) or the public agenda or war source.
- **Projections.**
  - `publicConflictTargetLabel` and the declared-conflict view lines (33635–33776) show no target until it is named.
  - War shows its source race at declaration.

### Open rule questions (to ask before coding, with sources)

- **(a) A target that becomes illegal between declaration and initiation**, for example because of an earlier initiation in the same step: is the conflict lost, returned to hand, or retargeted? R1 is silent; check R2 first.
- **(b) Whether an ISA prohibition** found only at initiation refunds anything.

### Rust mirror

Same order in:
- `declare_card.rs` (3.5k lines), `declare_choices.rs`, `declare_admission.rs` and `declarations.rs`;
- `conflict_initiation.rs` (`reveal_conflicts`) and `immediate_declarations.rs`;
- the muddy, feint and ISA code paths.

The Rust work follows the TS cases file by file.

## 2. Planners (Rust `opt_4.rs` is computer-player code: asking before changing it, as you required)

- **TS `turn-planning-sandbox.ts:298` (`publicConflictTarget`).**
  - The sandbox now reaches a declaration with no target, and then the other seats' declarations, which it must not plan.
  - Change: when the sandbox declares, bind the stored target right away inside the sandbox clone only, using a planning-only engine hook such as `planningBindDeclaredTarget`, ranked by the same scorer as now. That way plan values still include the target.
  - At real initiation, the agent answers the target prompt with that same ranking.
  - Check: the planner's chosen declaration and target match the old pairing on the parity seeds.
- **Rust `opt_4.rs`.**
  - It keys on the prompt kinds, which do not change.
  - It reads the source card from the declaration partial (`source_card`, `declarationConflict`), so it must read it from the conflict being initiated.
  - The Rust turn-planner sandbox gets the same planning hook.
- **TS `heuristic-agent.ts` and the Rust heuristic helpers:** they only need the context lookup changed.
- **Frozen player versions (`player-versions/*`) are not edited.**
  - Their hashes are pinned, and they run against the live engine.
  - Risk: frozen planners may raise "Unsupported choice boundary" at initiation prompts.
  - Check with one learned-player or frozen-version run. If they break, ask the owner before deciding whether frozen versions get a compatibility hook in the engine (not in their source).

## 3. Case migration (scripted, with a check)

### Real count (static scan of `packages/rules-fixtures/cases`, excluding bases and generated)

| Measure | Tests | Files | Steps |
|---|---|---|---|
| Have a `declare:` choice | 1,404 | | |
| Answer a choice immediately after `declare:` | 300 | 41 | 322 |
| …of which the option looks like a target | 253 | 30 | 270 |
| Any later choice before the next declare, decline or pass (broad) | 795 | 92 | 868 |

My earlier 484 (79 files) used a criterion between these two.

**The exact number comes from step A below:** the recorder tags every choice that answers a declaration-time target prompt. Static scans cannot tell a target prompt from a participation prompt.

**Legacy `.test.ts` copies:** 279 `declare:` uses in 135 files.

### Script (`tools/cases/migrate-bug12.ts`, removed after use or kept as a dated tool)

- **A. Record, on the current engine.** Run every case with a recorder on the harness's `choose` step. For each step that answers a prompt whose kind is in the declaration-target set while the conflict is `declared`, record the case, step index, prompt kind, chooser, option id and conflict id. Also record which later `expect` and `invoke` steps read the target fields, target log lines or view target labels.
- **B. Rewrite.**
  - Remove each recorded target choice from after its declaration.
  - Re-insert the choices, in declaration order, after the last declaration step of that round. That is where the initiation prompts will appear.
  - Move dependent expectations with them.
  - Expected log text changes by rule: "targets" lines move, and declaration lines lose the target.
- **C. Bases.** Regenerate base snapshots that were captured with a declaration-time target prompt pending; the base index lists them.
- **D. Check (proof).**
  - **(1)** On the new engine, every moved step meets a pending prompt of the same kind, for the same chooser, offering the same option id.
  - **(2)** For every migrated case, the final state equals the final state recorded on the old engine. Normalisation strips only:
    - decision and command ids;
    - log line order and text for target announcements;
    - the order of the `conflictInitiation` bookkeeping.
  - **(3)** The case's expectation count is unchanged: no step dropped, no expectation removed.
  - **(4)** Both harnesses pass the migrated files.
  - Cases where the rule changes the outcome are not migrated by the script; they are listed for hand review with the rule cited:
    - a declaration whose legality depended on another seat's already named target;
    - Muddy, Feint or ISA cases.
  - The 2 bug-12 cases in `rules-bugs.json` then pass, unchanged.
- **E. Legacy `.test.ts` copies.**
  - These are code, so the JSON script does not apply.
  - Helper level: a `declareWithTarget(engine, seat, card, target)` helper in `rules-fixtures/src/helpers.ts` stores the target, and `finishDeclarations` answers queued targets at initiation.
  - The 135 files are rewritten to it by a codemod over the `play(... "declare:…")` + target-choice pairs. The remaining ones are done by hand, with each file's vitest as the check.

## 4. The owner's view requirement: a canvas view for the initiation step

### Engine projection (TS and Rust, per seat)

`SeatObservation.conflictRound`, shown from declaration through initiation:

- **`entries`** in presentation (declaration) order, each with:
  - conflict id, initiator, and origin (card, agenda or war);
  - its public face: before reveal, "face-down conflict" (or the agenda or war source, which is public); after reveal, card name and type;
  - the named target label, or null;
  - a status: waiting to declare, declared, revealed, choosing now, target named or initiated.
- **`currentIndex`** and **`chooserSeat`**.
- **`pendingSeats`**: the seats and conflicts still to name a target.

Redaction:
- Before reveal, a seat sees card identity only for its own face-down conflicts.
- Target prompts reveal only what is already public.
- Hand-based effects and the participation abilities from `chooseParticipationAbilities` stay private, as today.
- Tests: one projection test per seat (the initiator, the target, and a third seat, plus a spectator if spectators are supported) for face-down, revealed, choosing and named states, in both engines through the shared cases.

### Client (`apps/client`), canvas only

- A new `conflict-initiation-view.ts` builds on `conflict-briefing.ts` and `conflictPlaques`.
- One row per declared conflict, in order, each showing:
  - its initiator;
  - the card or source;
  - a target slot: named, choosing (highlighted, with the chooser's name) or pending;
  - a round header: "Initiating 2 of 4 — Narn is choosing a target".
- It is shown automatically during the Conflict Round's declare and initiate steps.
- The target prompt opens beside the highlighted row.
- Accessibility: hidden native labels, as the existing views do.
- Checks:
  - a layout unit test;
  - a choice test in the style of `*-choice.test.ts` for each state;
  - one visual check in the browser pane on a local game, at desktop and mobile sizes.

## 5. Size (my working time) and order

| Part | Estimate |
|---|---|
| Rule questions (a) and (b), source check, ask the owner | 0.5 h |
| TS engine: model, declaration, initiation loop, 15 target flows, the checks above | 6–8 h |
| Recorder + migration script + check (A–D), first pass and hand-review list | 4–6 h |
| Legacy helper + codemod (E) | 3–4 h |
| Rust engine mirror + model regeneration | 7–9 h |
| Planners: TS sandbox hook + agent, Rust `opt_4` + sandbox, after your go-ahead | 4–6 h |
| View projection (TS + Rust) and its tests | 3–4 h |
| Canvas view + choice tests + visual check | 4–5 h |
| Verification runs and fixing what they find | 4–6 h, mostly waiting on runs |
| **Total** | **about 36–48 h of my working time** |

## 6. Verification runs (timing lock, one at a time, profiling for games)

1. During work: cargo check and tsc only, plus single case files through the alias config.
2. After TS and migration: the full TS case suite (`cases.test.ts`, about 32 min on P-cores) and the full vitest suite.
3. After Rust: build, clippy (both variants) and the Rust case suite. Expected: the 2 bug-12 cases pass, with 0 new failures.
4. Server tests: inside the full vitest, plus `rust-lab-parity` and `deck-library`, compared against their known baseline failures.
5. Planner parity:
   - the 3 profiled minbari-fleets v narn-war games (60 decisions);
   - one wider parity set of all 8 pairs on seed 11, so that conflict-heavy decks are covered.
6. Frozen and learned player smoke check: one game with each frozen version that the server can still select.
7. Client:
   - client vitest (`apps/client`);
   - a browser-pane check of the initiation view on a local 3–4 seat game, with screenshots kept with the results.

## 7. Conflicts started outside the ordinary declaration step (added on request)

### Sources

How this section was built:
- **Sources** (consult chain):
  - spec §5.2 (step 3: "reveal and initiate in declaration order, selecting required targets… at the point required by the source effect");
  - R1 p. 12 step 2, including its sample: the agenda conflict Knowledge is Power names its target in step 2;
  - R1 glossary, Irrevocable;
  - R2 entries already cited in `docs/additional-conflicts-five.md`: first-action conflicts `p2:e1`, `p117:e10`, `p118:e2`; Secret Strike `p32:e1`, `p104:e6`–`e8`; Master of All `p70:e9`;
  - R2:p135:e10, war.
- **No clarification or decision overrides target timing.** I searched `clarifications.ts` and `decisions.ts`.
- **RE (Engine changes)** does not apply to `published-original-v1` beyond errata.
- **Card list** is from the enabled-card inventory. **Engine functions** are from `engine.ts`; the Rust ports mirror them.

### A. Initiated outside the Conflict Round, at once (the Action Round)

Declared and initiated in one act; the target is named in that same act. No deferral is needed: there is no separate reveal step, so nothing is announced before it.

| Card (id) | Engine path |
|---|---|
| Defuse the Situation (`owner:340`), "first action, as an additional conflict" | `drakhBatchActions` / `beginDrakhBatchAction` "drakh-first-conflict" → `immediateDeclaration` frame (`normalSlot` false for defuse) → `completeImmediateDeclaration` |
| Taking Credit (`owner:1445`), "initiate as your first action" | the same immediate-declaration frame, first-action ordinal |
| Opportunism (`owner:1040`), "Conflict Round or as your first action" | first-action path; its Conflict Round use is ordinary (B) |
| Secret Strike (`owner:1295`, event), "rotate a character with Intrigue to [initiate] immediately" | `beginImmediateDeclaration` (engine.ts:18640, 30721) |
| Maintain the Peace (`owner:855`, agenda), "rotate as an action to initiate a Military conflict targeting one other Military conflict" | agenda action path |
| Hunting the Blips (`owner:666`) and the other agenda "faction service" conflicts | `beginServiceAction` → `beginFactionService` → `finishFactionService` → `createServiceConflict`; `serviceSourceReady` requires phase `action` |

- **What to do:** make sure the new deferral code never applies to these:
  - `completeImmediateDeclaration` keeps binding at once;
  - the target prompt stays chooser-private (`visibility: chooser` for hand-source lists);
  - the public log names the target only after the conflict exists.
- **To check:** Secret Strike's source dispatcher reuses ordinary sources, which after the change would store `targetPending`. The immediate frame must force "bind now".

### B. Extra conflicts in the Conflict Round's declare step

These are declarations in step 1, so they get the same deferral as ordinary conflicts. Today most are created with status `initiated` and the target is set at once. That is the same bug as ordinary conflicts, and for agenda conflicts R1's own sample contradicts it.

**Sources:**
- **Printed:** King Arthur (`owner:754`), Media Circus (`owner:890`), Seeking Knowledge (`owner:1315`); all via `finishPrintedConflict`.
- **Sebastian** (`owner:1285`).
- **Agenda:**
  - Knowledge is Power (`owner:758`), via `finishRequestedAgenda` (the agenda-origin `addConflict` at about line 3778);
  - Meddling with Others (`owner:889`), via `finishContinuityCard`, "meddling-*";
  - Our Own People First (`owner:1050`) and Onslaught (`owner:1037`), via `agendaVictoryCreate`;
  - Telepath Colony (`owner:1458`), via `politicsOperation`;
  - Subvert the Nexus (`owner:1420`), via `reactionOperation`;
  - Come Join Us (`owner:249`), via `applyApplicableOps`;
  - The Secret Masters (`owner:1508`).
- **Alien Takeover** (`owner:56`, `declareAlien`) and **Den'sha** (`owner:350`, `finishDenshaReveal`).
- **Psi-inspection conflict** (`finishPsiInspectionConflict`); the card is to be named in the inventory step.
- **Grants that add a declaration:**
  - Momentum (`owner:935`), Concentrated Effort (`owner:259`), Opportunity for Chaos (`owner:1042`), Armed Resistance (`owner:86`), Perpetual Conflict (`owner:1082`);
  - Babylon 5 Unrest (`owner:115`) and We Are Not Impressed (`owner:1669`), where any player may initiate;
  - Unexpected Activity (`owner:1589`), where another player plays a conflict for the target.
- **Dual conflicts**, Raid Shipping (`owner:1191`) and Sleeper Personality (`owner:1366`), via `lateConflictExpand`: the sibling is created at initiation and copies the named target, so it follows its root.

**What to do:**
- Each of these `addConflict` sites stores `targetPending`, takes a place in `conflictInitiation.order`, and has its status set to `declared`.
- Agenda and war sources stay public at declaration (spec §5.2 item 2); only the target waits.
- The source's own costs stay where the text puts them: rotation or influence at declaration, "when initiated" costs at initiation.

**Open question:** for Unexpected Activity, who names the target at initiation: the forced initiator or the card's player? Check R2 before asking.

### C. Carried into a later turn, created when the Conflict Round opens

These are made inside `promptConflict` before the first declaration, which is what the owner meant by "at the start of the turn".

| Card (id) | Engine path | Target today |
|---|---|---|
| Prolonged Talks (`owner:1138`, event) | `prepareProlongedConflicts` → `addConflict({...old, status:"initiated"})` | copies the old conflict's target keys; nothing to name again |
| Shadow Cloud (`owner:1328`), Vorlon Planet Killer (`owner:1636`) (Irrevocable) | `recurringPrepare` | target computed by the engine ("the location with the lowest Military…"), not chosen |
| Thirdspace (`owner:1530`) | `recurringPrepare` | has no target |
| Nanotech Plague (`owner:966`) recurrence | `recurringPlagueDeclare` (a re-declaration in step 1, `repeatConflictSeat`) | target chosen at declaration today, so it gets deferral like B |
| Time Jump (`owner:1537`) | the later replay of the target card is an ordinary step-1 declaration | ordinary deferral; its own first target (a discard-pile conflict) is part of the normal path |

**Proposed timing** (needs an owner ruling; R1 and the glossary do not say when a recurring conflict's automatic target is computed):
- Treat carried and recurring conflicts as declared before the first declarer, which puts them at the head of `conflictInitiation.order`.
- Initiate them in step 2 in that order:
  - Shadow Cloud and Vorlon Planet Killer compute their automatic target then, not when the round opens;
  - Prolonged Talks keeps its previously named target, which is already public;
  - the Plague recurrence names its target at its turn.
- **Alternative:** keep them initiated when the round opens and only show them first. That changes less, but Shadow Cloud's target would ignore anything that happens during declarations.

### Does any path declare now and initiate later?

- **Yes:** all of B and the Plague recurrence in C. They use the same `targetPending` and initiation loop as ordinary conflicts.
- **No:** A, Prolonged Talks and Thirdspace.
- **Changes from "created at once" to step-2 initiation if the owner agrees:** Shadow Cloud and Vorlon Planet Killer.

### Discriminating cases (new `rules-bug12-sources.json`, both engines; at least one per path)

Each case checks four things:
- before initiation, no seat's view or public log has the target;
- the target prompt opens at initiation, in the right place in the order, for the right chooser;
- after naming, the view shows the target;
- the nearest illegal case (named too early) is refused.

| Path | Case |
|---|---|
| A | Defuse the Situation as first action: the target prompt is the initiator's own; opponents see "X is choosing a target", then the named target. No round-order change. |
| A | Taking Credit as first action: target named at once, appended after the Conflict Round's conflicts in the view. |
| A | Secret Strike choosing an agenda source (Knowledge is Power): bound at once inside the immediate frame, not deferred. |
| A | Hunting the Blips service conflict in the Action Round: bound at once. |
| A | Opportunism used as first action: bound at once. Used in the Conflict Round: deferred (B). |
| B | Knowledge is Power declared in step 1 with Narn declaring after: Narn's declaration prompt has no target. The target is named in step 2, in order (the R1 sample). |
| B | King Arthur, Media Circus and Sebastian additional conflicts: each target is named at its own step-2 turn. |
| B | Meddling with Others, Our Own People First, Telepath Colony, Subvert the Nexus and Come Join Us: one case each. |
| B | Alien Takeover and Den'sha: one case each. |
| B | Momentum or Concentrated Effort second declaration: two pending targets for the same seat, named in declaration order. |
| B | Raid Shipping: the sibling conflict takes the root's target named at initiation. |
| B | Unexpected Activity: the chooser per the ruling. |
| C | Prolonged Talks next turn: listed first, target unchanged and public, no target prompt. |
| C | Shadow Cloud: the automatic target is computed at its step-2 turn (or when the round opens, per the ruling), and a location change during declarations is or isn't reflected accordingly. |
| C | Nanotech Plague recurrence: target named at initiation. |
| C | Time Jump replay: an ordinary deferred target. |

These are about 20 cases. The rule-question cases are written only after the rulings.

### View for these paths

- **Main round list** (section 4): unchanged. It shows the step-1 declarations, including B, and carried/recurring conflicts (C) at the head, marked "continuing", with their target once named or computed.
- **Action Round initiations (A)** get a separate single-conflict initiation panel, the same component in single mode:
  - header "Action Round — X initiates Defuse the Situation";
  - "X is choosing a target" for other seats; the options only for the chooser;
  - the named target once chosen.
  - It closes into a compact row under the round list, "Initiated during the Action Round", in initiation order, so it never reorders or renumbers the round list.
- **Privacy:** for Secret Strike, the hand-source choice stays chooser-private; others see only that X is initiating a conflict.

### Size added to section 5

| Part | Estimate |
|---|---|
| Inventory confirmation of every `addConflict` site (46 in TS) and its Rust twin | 1–1.5 h |
| B-path deferral at the extra-source sites, TS and Rust | 3–4 h (on top of the core) |
| C ordering + Shadow Cloud / Vorlon Planet Killer timing, after the ruling | 1.5–2 h |
| ~20 discriminating cases | 2–3 h |
| Single-conflict panel mode | 1–1.5 h |
| **New total** | **about 45–60 h of my working time** |

### Rule questions to settle first (with sources)

1. A target that became illegal before initiation (from section 1).
2. ISA refund (from section 1).
3. When Shadow Cloud and Vorlon Planet Killer compute their automatic target: when the round opens, or at step 2.
4. Unexpected Activity: who names the target.

## 8. Same outcome in both engines: audit of engine-specific optimizations (added on request)

### Principle

- **New state lives in `MatchState`, in both engines.** Each conflict's `targetPending` and the round's `conflictInitiation` (order, index, chooser) go through the generated model, so the TS and Rust states stay structurally equal.
- **What a cache may not do:** key on a target field, or treat "no target yet" as a value. When the target matters, it reads the conflict's state, which includes `targetPending`.
- **Where a target is used:** only after initiation has named it. Every read of `targetFactionSeat`, `targetCardId`, `targetLocationId`, `targetRace` and `pairTargets` is checked for whether it can run while `targetPending` is set. If it can, it is made to treat the target as absent and not as a default seat.

### Rust

| Optimization | Where | Why it stays correct / what changes |
|---|---|---|
| Planner known-position index (`Known`, `planner.rs` ~462–535) | `known.state.version == state.version && known.state == *state && known.sandbox == *sandbox` | Keyed on full state equality, so the new fields are part of the key; no change. Check: a case where two sandbox states differ only in `targetPending` / `conflictInitiation.index` and must not share reads. |
| Kept-view reads (`Reads`: `view`, `ranking`, `board`, `rules`, `rules_view`, `conflicts`, `standing`) | built per known state | Valid because they are per state. `conflict_refs` / `ConflictRef` carry id, source, initiator and type, but no target, so the plan-step record is unaffected. The `board` and `rules` strings come from the projected view, which gains the `conflictRound` projection and target-less declared conflicts; the strings change, but the key is still the state. Audit: any read that stays alive across a state change ("kept when the view is dropped") must be dropped when initiation names a target. Commit 6214695d's kept-view cases get one new case, a view read across target naming. |
| Boxed behavior parts (5d054a7e) | card behavior data | Static card data, with no game-state target. No change. |
| Shared rule pack, typed catalog re-pack (38aaac9e, 8c5e5a30, f9409a1c) | per process | Static, so not affected. The new descriptor stores the rule's behavior id and gate (a reference), not a copy of packed data, so packing still applies. |
| Definition handle (61c5c20f) | `def` | Static. No change. |
| Capture serialization (a74d6cde: "serializes only the world fields the packet reads") | the packet builder | **Must change:** the packet must include `targetPending` and `conflictInitiation`, or a restored world would lose a pending target. Covered by a snapshot/restore case mid-initiation in both engines. |
| `opt_4.rs` heuristic | scores target prompts by kind | It keeps no cache across decisions. The change is context: the source card comes from the conflict being initiated, not the declaration partial. Parity seeds show agreement. |
| Event and conflict preview scopes (`event_previews.rs`, `conflict_previews.rs`, `asset_previews.rs` "outcomes kept across a preview's branches") | previews of initiated conflicts | Audit each preview that lists "initiated conflicts" or their targets. Before initiation they must skip a conflict whose target is pending, not read an empty target. |
| Action-option / deck-knowledge projections (`proj_deck_knowledge.rs`, `proj_conflicts.rs`) | views | `proj_conflicts` shows no target while it is pending, and only public declaration facts per seat (section 4). |

### TypeScript

| Optimization | Where | Why it stays correct / what changes |
|---|---|---|
| Projection stat cache (`withProjectionStatCache`, `stats.ts`) | scoped to one projection call on a fixed state | Scope ends before any mutation, so no change. Audit any stat that reads targets (attack, war and aftermath eligibility); none may run with a pending target, and an assertion is added in dev builds. |
| Action query / preview scopes (`actionOptions` via `withReadyActionPreviewScope`, `withAmbassadorOfferPreviewScope`; `*Uncached` functions; the action-query-cache cases) | per query, refreshed after mutation (cases already check "refreshes after speculative mutations") | Naming a target is a mutation through the normal command path, so the existing invalidation covers it. One action-query-cache case is added across target naming. |
| Ability read cache (ability-read-cache cases) | immutable query scopes | Same as above. |
| Turn-planning sandbox reuse (`reads(world)` → `view`, `ranking`, `rules` in `turn-planning-sandbox.ts` 162–194) | per sandbox world, keyed by world identity and state | The planning-only "bind declared target" hook mutates the sandbox world, so it must reset `reads(world)`, as `execute` does. Check: the sandbox's chosen plan equals a fresh sandbox's on the parity seeds (the existing determinism cases). |
| `councilVoteComparisons` cache (local Map per call) | per call | Not affected. |

### How the outcome is proven equal

- **The shared case suite:** the migrated cases and section 7's cases run in both harnesses, plus one snapshot/restore case mid-initiation and the cache cases above.
- **Self-play parity:**
  - the 3 profiled games;
  - all 8 pairs on seed 11;
  - one 4-seat game and the 10-seat game 271 cut at 256 decisions.
  - Each compares every decision (`compared == decided`, `excluded 0`) and the final state hash.
- **Any difference fails the run.** The difference is traced to its cache or optimization before going on.

## 9. No slowdown beyond a small margin (added on request)

### Method

- **Same machine, sequential, profiled, under the timing lock, pinned to 0xFFFF** (performance cores, owner-approved).
- **Before:** the branch's base commit (the master-merge tip), built with the same profile.
- **After:** the finished branch. Both are measured in the same session, back to back.
- **Repeats:** two before-runs give the noise band; then two after-runs.
- Fresh results directory per run: `.b5-experiments/rust-port-lanes/bug-12/perf-{before,after}-N/`.

### Measurements

- **Per-decision planner time, median and p95, both engines** (from the parity JSONL `searched` and `other` buckets), plus total self-play wall time, for:
  - the 3 parity games (minbari-fleets v narn-war, seeds 11–13, 60 decisions);
  - one 4-seat game (the default 4-seat self-play setup on a fixed seed, to be named before the before-run);
  - the 10-seat game 271, cut at 256 decisions.
- **Rust case-suite time:** `case_files_run_on_the_structural_engine` wall time. The TS case-suite time is recorded too, for reference.
- **Engine peak memory:**
  - Rust: peak private bytes from the existing sampler in the self-play runs and the case suite;
  - TS: process peak RSS and V8 heap high-water mark in the same runs.
- **Profiles kept:** CPU profiles (V8 `--cpu-prof`, relative directory) and the Rust stack-sampler hot spots, with seeds, configuration and commit hashes, as AGENTS.md requires. A missing profile is reported explicitly.

### Limit (as proposed)

- **Speed:** no more than 3% slower on the median per-decision time, for each engine and each workload.
- **Memory:** no growth beyond the noise band from the two before-runs.
- **p95 and total wall time:** reported. A p95 regression larger than the noise band is also investigated.
- **Over the limit:** profile (compare before and after hot spots), fix, and measure again before merge. No fidelity loss is allowed as a fix.

### Expected cost and the main risk

- The deferral itself is cheap: one prompt per targeted conflict, the same number of prompts as today, just later.
- **The main risk is planner work.** If the sandbox's planning-only bind hook makes the planner evaluate both declaration and initiation, it doubles target ranking. The hook reuses the one ranking pass, so each target is scored once.
- **Second risk:** larger states from `conflictInitiation` in the known-position equality comparison. It is small: one short array and an index.

### Runs and time (added to the estimate)

| Run | Wall time per run (P-cores, estimate) | × runs |
|---|---|---|
| Release/probe builds, before and after (incremental after the first) | 10–25 min | 2 |
| 3 parity games + 4-seat + 10-seat/256, profiled, both engines | 25–40 min | 4 (2 before, 2 after) |
| Rust case suite (timed) | 5–6 min | 4 |
| Analysis, comparison table, profile diff | 1 h | 1 |

- **Total:** about 4–5 h, mostly waiting on runs, plus 2–4 h reserved for profiling and fixes if a limit is exceeded.

## Updated total

| Part | Estimate |
|---|---|
| Sections 1–7 | 45–60 h |
| Section 8: optimization audit (reading every listed path in both engines), its extra cases (cache across target naming, snapshot mid-initiation, sandbox determinism) | 3–4 h |
| Section 9: measurement runs and analysis | 4–5 h, plus 2–4 h reserve |
| **Total** | **about 52–73 h of my working time** |

## 10. No extra memory in either engine (added on request)

### Storage design (this replaces the "descriptor" wording in sections 1 and 8)

- **Per conflict: no stored prompt.**
  - The target prompt is rebuilt at initiation from what the conflict already holds: `behaviorId` (which gives the conflict text and its target gate), `initiatorSeat`, `cardInstanceId` and the source's entry generation.
  - The only new per-conflict field is one optional flag, `targetPending?: true` (Rust: `Option<bool>`). It is skipped in serialization when unset, so a conflict without a deferred target is byte-for-byte unchanged.
  - Resume data that today rides in the declaration prompt (pre-filtered Time Jump entries, Plague return options, pair choices) is recomputed from current state at initiation, which R1 p. 12 requires anyway.
- **Per round: one small field.**
  - `MatchState.initiatingConflictId?: string`, set only during step 2 and removed when step 2 ends.
  - The order comes from the existing `declarationOrder` on each conflict, so no order array is stored.
  - The `conflictRound` view projection is computed per view, never stored.
- **Planner caches add nothing.**
  - The known-position index compares states; it gains no entries and no keys.
  - The planning-only bind hook writes the target into the sandbox world's existing target fields, so no side cache.
  - The single-ranking rule in section 9 also avoids a second ranking result.
- **Replay and snapshots:** one optional flag per affected conflict and one optional id per match, only during step 2.

### Measurement (with section 9's runs: same machine, sequential, profiled, lock, 0xFFFF)

- **Self-play engine peak, both engines:** the 3 parity games, one 4-seat game, and game 271 cut at 256 decisions.
  - Rust: peak private bytes from the existing sampler.
  - TS: process peak RSS and V8 heap high-water mark.
- **Noise control, as in the 2026-12-11 memory report:**
  - `MIMALLOC_PURGE_DELAY=0` for Rust runs, because the default delay alone spread one 10-seat game over 130–156 MB;
  - median of 5 runs per workload for the memory figures.
  - This adds runs, counted below.
- **Server container peak on the rust-process backend:** the same container setup and measurement as the rust-process backend report, before and after, with the same scripted session.
- **Rule:** any growth beyond the run-to-run spread of the before-runs is profiled (allocation profile on Rust, heap snapshot diff on TS) and fixed before merge.

### Extra time

| Part | Estimate |
|---|---|
| Memory runs (5 × the self-play set, before and after, plus 2 container runs) | about 3–4 h wall, unattended |
| Analysis | 0.5 h |

## 11. Confirming the earlier requirements

- **Same-outcome audit of each engine's own optimizations:** section 8. It covers the planner known-position index, kept-view reads, boxed behaviors, the rule pack and catalog packing, the definition handle, capture serialization, `opt_4`, the preview scopes, and TS projection, action, ability and sandbox caches, each with the reason it stays correct or the change needed.
- **≤3% median speed limit with before/after runs:** section 9.
- **This section:** memory (section 10). Section 10's storage design applies to section 8's audit.

## 12. Rule questions through the consult chain

Chain: spec, clarifications/decisions, R1 body and glossary, RE, R2/R3. R3 is not available locally; no unseen text is assumed.

### Q1. A declared conflict has no legal target when its turn to initiate comes

- **Answer: it is not initiated and the card is discarded. It is not a lost or unsuccessful conflict.**
  - R1 p. 12: the target "must be declared at this time" (initiation), so a conflict that cannot name one cannot be initiated.
  - Spec §5.2 already discards "a duplicate Limited/Unique conflict revealed later… without generating a second legal conflict". The R1 glossary, Limited, says the additional copy is discarded.
  - Spec hidden-agenda rule: "an invalid reveal follows the discard rule".
  - R2:p106:e5, e7, e10 (Shadow Cloud / Vorlon Planet Killer): with no legal target "it does not re-initiate — it is discarded", and "this does not mean that it was unsuccessful".
- **Consequences:**
  - no aftermaths, no result, no success or failure effects;
  - it does not count as an initiation for "if you did not initiate a conflict this turn" (Secret Strike, R2:p104:e6), because it was never initiated.
  - Once named, a target that later leaves play does not stop the conflict (R2:p20:e4: "If the target of a conflict leaves play, the conflict still resolves").
- **Still open:** whether costs paid at declaration are refunded. See owner question A.

### Q2. ISA, Psi-ward and Grey Council Fleet checks that need the target

- **Answer: they restrict which targets are offered at initiation, and the Superfleet override is paid when that target is named. Nothing needs refunding.**
  - R2:p56:e2 and e3: "Any Military Conflict that could lower Babylon 5's influence is not allowed by an ISA member."
  - R2:p106:e6: an ISA member may initiate Shadow Cloud / Vorlon Planet Killer because it "does not specifically target another ISA member". The prohibition depends on the target, so it applies when the target is named.
  - R1 p. 12 puts target naming at initiation.
- **At declaration:** the card is offered only if some target would pass these checks, as bug 25 already does for "has any target".
- **If none passes by initiation:** Q1 applies.
- **Not an owner question.**

### Q3. When Shadow Cloud and Vorlon Planet Killer pick their automatic target

- **Answer from the chain:**
  - The first turn they are played they "are treated as normal conflicts" (R2:p106:e8), so their first target is named at step 2 like any other.
  - After that they "re-initiate themselves" during the next Conflict Round (R2:p13:e3, p106:e11). Their play requirements and a legal target are checked at re-initiation (R2:p106:e5); with no legal target they are discarded, not unsuccessful (R2:p106:e7, e10).
  - Their target is "the location with the lowest Military…" at that moment (card text).
- **Still open:** where re-initiation sits in the round, which changes what "lowest Military" sees. See owner question B.

### Q4. Unexpected Activity (`owner:1589`): who names the target

- **Answer: the forced player (the actual initiator) names the target, at that conflict's step-2 turn.**
  - The card text says "a conflict card for him which he must initiate… one the target player can validly initiate".
  - R1's ordinary initiation rules apply.
  - The project's reviewed interpretation (`docs/final-forty-checkpoint-20261118.md` §Unexpected Activity): "Native target/cost choices remain with the actual initiator."
  - No R2 entry. The event's owner chooses only which card.
- **Not an owner question.**

### Owner rulings (owner ruling 2026-12-12)

- **A. Refund (owner ruling 2026-12-12; decision D09 in `packages/rules-original/src/decisions.ts`).**
  - When a revealed conflict is discarded at initiation for lack of a legal target, the costs paid at its declaration are returned: the influence comes back, and the characters rotated to declare it are readied.
  - The refund is exactly what was actually paid at declaration (the recorded deltas), not the printed cost.
  - Owner ruling 2026-12-13: the refund includes reveal-time payments for the discarded conflict. Full Mobilization's reveal fee is recorded in `declarationPaid` when the card is revealed, and the recorded amount is returned. It is not recomputed from current unrest. Both engines.
  - Shadow of a Shadow's Chaos paid at reveal is refunded the same way. `declarationPaid.chaos` records the actual drop on each source, by entry generation. Cases: the Chaos refund case in `bug12-initiation.json` (owner:1328 whose only target location leaves play) and its legal-target control.
  - Cases: the no-target case checks the discard, that nothing was initiated, and the refund. A control case with a legal target checks that the costs stay spent.
- **B. Shadow Cloud and Vorlon Planet Killer (owner ruling 2026-12-12, option 1).**
  - In later turns they re-initiate when the Conflict Round opens, before declarations. That is today's behavior.
  - A case pins that timing.

## Updated total

| Part | Estimate |
|---|---|
| Sections 1–9 | 52–73 h |
| Section 10: memory runs and analysis | 3.5–4.5 h, mostly unattended |
| **Total** | **about 56–78 h of my working time** |

## 13. Speed and memory check: owner decision, use today's baselines (supersedes the "before" runs in sections 9 and 10)

### What changes

- **No new "before" runs.** Today's measurements are the baseline.
- **After the change, repeat exactly the same runs:** same scripts, image build steps, environment settings, seeds, workloads and core mask.
- The "4-seat game" in sections 9 and 10 is replaced by the baseline's N=1 and N=8 workloads.
- The 5-repeat median plan is dropped. Each after-run matches its baseline's repeat count.

### Baselines

| # | Baseline | Where | What it gives |
|---|---|---|---|
| 1 | Memory toggles, all-on configuration | `.b5-experiments/memory-toggles-20261212-r3/all-on__{two-1,two-8,ten-271-256}/`, `config.json`, `results.jsonl`, `summary.md` | Container (cgroup), engine and node peaks plus wall time for N=1, N=8 and the 10-seat game 271 cut at 256 decisions |
| 2 | Setup session's 10-seat rerun on d53fd8c0 | that session's results directory (path to be taken from its report) | 49 s wall, 603 MB container peak |
| 3 | Phase 3 parity games (P-cores, 0xFFFF) | `.b5-experiments/rust-port-lanes/rules-fixes-10-26/4d895255-pcores-rerun/` (`parity.jsonl`, `parity-cpu/`, `parity.log`; Rust case suite in `cases.log`) | Per-decision times (searched/other, p50/mean/max, both engines) and CPU profiles for seeds 11–13, 60 decisions; Rust case suite 309 s |
| 4 | Setup session's post-merge full check, once it lands | its results directory | Parity and Docker figures on the merged master |

Details of baseline 1:
- Image `b5-server:toggles` (`sha256:935d81ca…`).
- All-on environment: `B5_SERVER_RUN=compiled`, `B5_ENGINE_ALLOCATOR=mimalloc`, `B5_CATALOG_SINGLE_COPY=1`, `B5_HEALTHCHECK=curl`, `B5_PLANNER_KNOWN=digest`.
- `B5_MEASURE_UNTIMED=1`, so the Rust search ignores its deadline.
- Workloads are the self-play setup files listed in `config.json`.
- Baseline all-on figures in MB / s:
  - two-1: 494 cgroup / 156 engine / 389 node / 20 s;
  - two-8: 784 / 276 / 553 / 593 s;
  - ten-seat: 668 / 187 / 539 / 123 s.
- Its summary flags the 123 s ten-seat wall time as a single unexplained sample. That is why baseline 2 (49 s, 603 MB) is the wall-time and container reference for the ten-seat game.

### After-runs (same settings; under the timing lock; one at a time; profiled where the baseline was)

1. The memory-toggles all-on configuration, the three workloads (two-1, two-8, ten-271-256), rebuilt into a new image from the bug-12 branch with the same build steps and environment. Written to a fresh directory, `.b5-experiments/bug-12-after/memory-toggles-all-on/`.
2. The 10-seat rerun, in the same form as baseline 2.
3. The phase 3 parity games: the same command as `pcores.sh` (filter "minbari-fleets v narn-war", seeds 11–13, `B5_PLANNER_DECISIONS` default 60, `--cpu-prof` with a relative directory, 0xFFFF), plus the Rust case suite timed the same way.
4. The setup session's post-merge full check, repeated once it exists, with the same parity and Docker steps.

The scripts and harness for 1, 2 and 4 belong to the setup session. Before running I'll take the exact commands from its results directories (or ask it), and won't reconstruct them.

### Limits

- **Speed:** the median per-decision time no more than 3% slower than its baseline, for each engine and each workload. p95 and wall time are reported.
- **Memory:** no growth in container, engine or node peak beyond noise.
  - The baselines are mostly single samples. Noise is taken from the spread the baselines already show, e.g. the 10-seat all-on peaks across the r3 configurations that did not affect memory (catalog-single, health-curl).
  - Anything above that is treated as possible growth.

### Caveat, and what happens on a breach

- **The baselines predate the master merge,** and the bug-12 branch is cut from post-merge master. If an after-run breaches a limit:
  1. Rerun only that one baseline on master (same settings) to separate the merge's effect from bug 12's.
  2. If master alone shows the change, report it as the merge's effect, not bug 12's.
  3. If bug 12 adds to it, profile (CPU profile diff and Rust stack sampler; allocation profile or heap snapshot diff for memory) and fix before merge, without loss of fidelity.
- **Baseline 4,** once it lands, is the closest post-merge reference. Where it covers a workload, it is used as the primary baseline for that workload.

### Time (replaces section 9's run table and section 10's extra time)

| Part | Estimate |
|---|---|
| Image build for the after-runs | 15–25 min |
| Memory-toggles all-on, three workloads | about 15–20 min wall (two-8 alone was about 10 min) |
| 10-seat rerun | about 2 min |
| Parity games | about 1 min |
| Rust case suite | about 5 min |
| Post-merge full check repeat | as long as the setup session's original |
| Analysis and table | 1 h |
| Reserve for a master rerun of one breached baseline, plus profiling and fixes | 2–4 h |

- **Total:** about 2.5–3.5 h, plus the 2–4 h reserve.

## Updated total (supersedes the earlier totals)

| Part | Estimate |
|---|---|
| Sections 1–8 work (engine, cases, Rust, planners, view, outside-round paths, optimization audit) | 48–68 h |
| Section 13 measurement | 2.5–3.5 h, plus 2–4 h reserve |
| **Total** | **about 51–72 h of my working time** |

## 14. Re-estimate against real data, milestone, hand review (supersedes all earlier totals)

### Yardstick: the rules-fixes-10-26 package (commit timestamps, 2026-12-12)

- **Work done:** 23 bugs plus Debt of Gratitude, in both engines, with cases, Rust harness wiring and about 170 legacy corrections.
- **Time:** from 10:49 (7768dc92 committed) to 15:37 (4d895255), all fixes, cases and legacy corrections, about 5 h of active work. Phase 3 then ran until 18:44, mostly unattended runs.
- **About 8 h wall in all**, so roughly one working day.

### Milestone M1 (time-boxed)

- **M1:** the TS engine change (core move plus the declaration-time card rework of sections 1 and 7) is done, and the migrated cases pass in TS.
- **Time box:** about half a day (4 h of work) from starting.
- **If M1 overruns,** I stop and report what is taking the time before continuing.
- **After M1,** in parallel, each in its own session:
  - the Rust mirror;
  - the view (projection in both engines plus the canvas panel);
  - the legacy `.test.ts` codemod.
- **The planners (TS sandbox, Rust `opt_4` and sandbox) come after both engines are done.** Then the verification and section 13 measurement.

### Hand review of the migration

- A random 5% of the auto-migrated, proven-equal cases, with at least one per migrated file, is read by hand against its original.
- **Sampling:** stratified by file, seeded so it can be reproduced, with the sample list saved with the migration results.
- **Purpose:** catch systematic script errors the equality check could miss, such as an expectation moved past the point it was meant to check, or a log expectation rewritten to something vacuous.
- **If one sampled case is wrong,** the script is fixed and the whole migration is rerun and rechecked.

### Estimate table

| Part | Package yardstick | Bug 12 estimate | Earlier plan |
|---|---|---|---|
| Core move, TS (declaration stores the target, initiation loop, 15 target flows, ISA/Muddy/Feint/repeat/agenda/deck checks, outside-round paths of section 7) | 24 fixes in both engines in about 5 h, so roughly 10 min per fix per engine | 3–4 h | 6–8 h + 3–4 h (section 7) |
| Case migration script + equality check + 5% hand review | about 170 legacy corrections plus 108 case repairs within that day | 1.5–2 h | 4–6 h |
| **M1 (both rows above)** | | **about half a day (4–6 h); stop and report if over** | |
| Rust mirror (own session) | same package: Rust mirrored alongside TS | 3–4 h | 7–9 h |
| Legacy `.test.ts` codemod (own session) | about 170 legacy edits done inside the package day | 1–2 h | 3–4 h |
| View: projection (TS + Rust) + canvas panel + choice tests + browser check (own session) | no direct yardstick (new UI) | 2.5–3.5 h | 7–9 h |
| Planners, after both engines (TS sandbox hook, Rust `opt_4` + sandbox) | | 1–2 h | 4–6 h |
| Section 7 discriminating cases (about 20) and section 8 audit cases | case writing in the package: 108 failing cases in a few hours | 1–1.5 h | 5–7 h |
| Verification (full TS suite, Rust suite, clippy, server, parity) | phase 3 took about 1 h wall on P-cores | about 1.5 h wall, mostly unattended | 4–6 h |
| Section 13 measurement (after-runs only) + analysis | | 2.5–3.5 h wall, mostly unattended; reserve 2–4 h if a limit is breached | 4–5 h + 2–4 h |
| **Total work, if done in one session** | about 1 day for 24 fixes | **about 15–22 h** | 51–72 h |
| **Elapsed with the parallel split** | | **about 1.5–2 working days:** M1 half a day, the three parallel sessions half a day, then planners, verification and measurement half to one day | |

- **Why bug 12 is larger than any single fix in the package:**
  - it touches every conflict-declaration path, about 46 `addConflict` sites in TS and their Rust twins;
  - it moves about 300–800 case steps;
  - it adds a new view.
- **The case work is mechanical, done by script with a check, and the three parallel sessions remove most of the elapsed time.**
- **This matches your own estimate:** 3–5 h per engine for the core move including the declaration-time card rework.

## 15. Working rules (owner, binding for all bug 12 work and its parallel sessions)

1. **No side changes** unless one is strictly needed so that the change does not harm the engine's correctness, speed or memory.
2. **Polish means only the engine's correctness and efficiency.**
   - No speed or memory work unless bug 12 itself made the engine more than 3% slower on the median, or used noticeably more memory.
   - In that case, fix only that regression.
3. **Retrospective note.** Any improvement noticed but not made (speed, memory, cleanup or design) is recorded in `docs/bug-12-retrospective.md` and not acted on.
   - One entry each: the file or function, what was seen, and the likely gain.
4. **Estimates are not budgets.**
   - Each milestone ends as soon as its done-criteria are met, and is reported straight away.
   - The M1 time box is only the point at which to stop and report.
   - Nothing beyond the plan and the owner's requirements is added.

## 16. Test-first order (owner priority; supersedes the milestones of section 14)

### M1: the cases only, all of them

**Contents:**
1. The scripted migration of the declare-then-target steps (section 3), with its oracle.
2. The ~20 cases for paths outside the Conflict Round (section 7).
3. The cache-audit cases (section 8).
4. The view-projection cases (section 4: `SeatObservation.conflictRound` per seat, hidden information).
5. The legacy `.test.ts` codemod (section 3 E).

**Hand review:**
- every case whose outcome changes (the script's review and skip lists, plus the authored cases 2–4);
- the seeded random 5% of the proven-equal migrated cases, at least one per file (section 14).

**Done when:**
- the cases and the oracle are committed;
- run on the current engine, they fail exactly where expected, i.e. where the target prompt now arrives at initiation rather than declaration;
- any case that fails for another reason is listed with its reason.

### Tools (written; light smoke checks only so far)

#### Recorder: `tools/cases/bug12-record.test.ts`

- **Run:** `B12_RECORD_OUT=<fresh dir>`, on the current engine.
- **Scope:** every case test that declares a conflict (any `declare…` choice or the `declare` command).
- **Per step visit (nested ones too, by path) it records:**
  - the pending prompt before the step (kind, flow, chooser);
  - the option actually submitted;
  - the conflicts after the step (id, status, declaration order, targets).
- **It also records** every engine's final state.
- **Output:** one gzipped JSONL per case file.
- **Harness change:** an optional `onStep` hook on `runTest`, and `lastCapturedCommand()` in `capture.ts`. Nothing else changes.

#### Migration: `tools/cases/migrate-bug12.mjs <records> <manifest> [--write]`

- **Which choices move:** a choice whose recorded prompt flow is one of the 15 declaration-target flows (§1).
- **Where they move:** to the step that reveals its conflict, i.e. the first later step where the conflict is no longer `declared`. Choices revealed by the same step move together after it, in declaration order. If the target choice itself triggers the reveal (the last declarer), the order is already right and the test is left unchanged.
- **Editing:** moves step text spans, so each file keeps its own formatting (files mix 1- and 2-space indentation).
- **At write time it checks** that the same steps exist (same multiset) and that names are unchanged (D3).
- **Not migrated; listed for hand work, with the reason:**
  - template-expanded files (matrix templates);
  - target choices nested in `scope`, `for` or `refused`;
  - conflicts revealed by a state write (`set status`): the new engine would not prompt there;
  - rounds never revealed in the test;
  - tests that don't pass today.
- **Review list:** migrated tests with board reads (`expect`, `invoke`, `call`) between declaration and initiation.
- **Oracle:** `--write` saves the recorded final states of the migrated tests to `tools/cases/bug12-oracle/`, which is committed.

#### Checks: the same test file, `B12_CHECK=<manifest>`

- **Old engine (`B12_CHECK_MODE=old`):** each migrated test must first fail at its manifest `firstFailure` step, the step that now stands where the first moved target choice was.
- **New engine (`B12_CHECK_MODE=new`):**
  - D1: each moved step meets the recorded prompt (kind, flow, chooser) and is offered the recorded option.
  - D2: every engine's final state equals the oracle after normalization. Normalization drops event lines that mention a target, event sequence numbers and the serial counter, and renames id-like strings (`prefix-<n>`) by order of first appearance.
  - D4: the test passes.

#### Smoke results (E-cores, 12 files)

- The recorder and D2 on the same engine report zero differences, so normalization and capture are deterministic.
- The self-checks for reorder, planning and splicing pass.
- Every target choice in the sampled files is already in place, because the last declarer's choice reveals. Real moves will come from multi-seat rounds.
- **The full count comes from the full recorder run.**

#### Full recorder run and migration (2026-12-12, commit 3ba76e70, P-cores)

- Recorder: 218 declaring case files, 5 min. Records and manifest are kept in `.b5-experiments/bug-12/record-20261212-210831/`.
- Only multi-seat rounds move. 19 recorded tests have a target selection that waits for another declarer:
  - 18 are migrated by the script, in 5 files (matrix templates count once per template). The oracle covers each one (`tools/cases/bug12-oracle/`).
  - 1 (phase4-capture POL04 contested) never reveals because it scores the war by state writes. It was migrated by hand: Narn's decline is inserted before the war target.
- A selection is the target choice plus its follow-up prompts for the same chooser (e.g. Reverse Engineering's destination host). Binds that feed its command id and `state.pending` checks just before it move with it.
  - A single declarer's selection, including the copy's target and host, keeps its place: its own last choice reveals.
- Old-engine check: every migrated test fails first at its expected step (0 differences).
- Seeded 5% sample (seed 20261212, one per file): Feast of Strife vs Sleeping Z'ha'dum, Underground Resistance vs Time Jump, Personal Crusade vs Attacking Pawns, Draal vs Saber Rattling, POL03/POL04 uncontested war. Each was reviewed by hand; the moves are correct.
- Legacy detector over every non-case test: 72 hits.
  - Real moves are in the legacy twins of the same cards: card-matrix 02/05/07/08 (Feast of Strife, Personal Crusade, Incentives, Draal, Underground Resistance, Unexpected Activity), phase3-politics, phase4-capture and turn-planning-progression (planner).
  - The other 30 + 14 hits are Reverse Engineering's target-then-host selections by a single declarer, which are not moves.
  - This replaces the 135-file codemod estimate.
- Unrelated failures: `default-deck-priority-integration.test.ts` fails 3 tests on master's data. It is not touched by bug 12.

#### Section 7 path cases (M1)

New cases fail on the current engine at their first check after the declaration, except the guards, which pass on both engines by design.
- **B (`bug12-sources.json`):**
  - Meddling with Others and Our Own People First: their type/rule choice with the target waits for initiation.
  - Alien Takeover: no target announcement before reveal.
  - Momentum: two declarations by one seat with both targets unnamed; the single legal target binds at initiation.
  - Raid Shipping: the sibling takes the root's target.
  - Unexpected Activity: the forced initiator names the target at initiation. This is the reviewed interpretation, and the consult chain does not contradict it.
- **A guards:** Taking Credit (target conflict bound in the same act), Secret Strike with a targeted card source, and Defuse the Situation (no target, initiated in the same act).
- **C guard:** Prolonged Talks reinitiates before declarations, keeping its stored target with no prompt.
- **Cache audit (`bug12-initiation.json`):** the same seat's projection is read twice at one state and again after naming on one engine.
- **Cited instead of written:**
  - Come Join Us and Subvert the Nexus are Action Round activations whose target is named at once. They are guarded by `phase4-remaining-tactics.json` (owner:249, step 48) and `phase4-reactions-twenty.json` (owner:1420, step 19).
  - Hunting the Blips: `phase4-recovery-faction-services-five.json` owner:666 binds its victim at once.
  - Secret Strike's war source: `phase4-secret-strike.json`, "can choose an ordinary war source", steps 9–12.
  - Snapshot/restore mid-initiation: `bug12-initiation.json` test 3.
- **No case needed:**
  - Den'sha has no target; its reveal is a declaration requirement.
  - Opportunism has no target.
  - The engine does not offer Knowledge is Power as a Secret Strike source: play is refused when it is the only source.

### Engine work (step 5 of the order below)

#### TypeScript (commit 60358b04 and its follow-up)

- **Design:**
  - Declaration creates the conflict without a target and records `targetPending` (the kind of target step) and `declarationPaid` (what D09 refunds).
  - After every card is revealed, `initiateNextConflict` walks the declaration order and opens each pending target step.
  - The resumed choice binds onto the declared conflict (`nameInitiatingConflictTarget`), not a new one.
  - With no legal target, the conflict is discarded uninitiated and its declaration costs are returned (Q1, D09).
  - Deferral applies only in the Conflict Round's declare step (`deferNow`). Action Round initiations, immediate declarations and replacement planning keep naming the target at once.
- **Follow-up fixes (before the Rust mirror):**
  - A deferred war recorded an `initiationInfluenceCost` of 0. It now records the cost paid when its target is named.
  - The declaration baseline used for the D09 refund moved from an engine field into `MatchState.declarationBaseline`, so rollback and saved games keep it. It is cleared when the declaration is recorded, at each declare prompt and at reveal.
- **Case corrections** (each one fixes the case, not the expectation):
  - `bug12-sources.json` Raid Shipping: `targetRace` "equals null" became `absent: null-or-missing`, because the field is omitted rather than null.
  - `bug12-sources.json` Unexpected Activity: added Hole In Your Mind's ability designation after the target. It follows the target, as in `phase4-target-conversion-five.json`.
  - `bug12-initiation.json`: five view checks read `conflicts[*targetFactionSeat=…]`, a field projected conflicts lack, so they passed vacuously. They now read `briefing.targetLabel`.
- **Recorder normalizer** (`tools/cases/bug12-record.test.ts`, D2 only):
  - drops `currentArgs`, `receipts`, and the command actor of "X reveals a Y conflict." events;
  - renames embedded id tokens with the same rename map;
  - sorts object keys.
  These differences came from command order, not from the rules.
- **Results:** 30 of 31 bug-12 case tests pass. The migration check (new mode, D1/D2/D4) reports 0 problems.
- **Open question:** D09's Full Mobilization case expects only the declaration fee back. The engine charges the fee again at reveal, and that second charge is not refunded. The question is whether the reveal fee also comes back (see the TS phase report).

#### Rust (commit d48d5032)

- Mirrors the TypeScript helpers in `crates/b5-kernel/src/engine/initiation_targets.rs`. The hooks are in `conflict_initiation.rs`, `declarations.rs`, `declaration_sources.rs`, `declare_card.rs` and `projection.rs`.
- The Rust harness needed a full base rebuild (commit 1fe8b1df). The rebuild also rewrote every named base, but only for the new decisions hash.
- The D09 refund cases pushed a Psi ward without the `id` that the typed model requires. TS accepted the partial entry; Rust stopped with "state outside the typed model". The cases now give the ward an id.
- **Result:** in both engines, 30 of 31 bug-12 tests pass. Both fail the same Full Mobilization refund check (the open question above).
- **Capture packet (section 8 audit):** `public-state-shapes.json` now classifies `initiatingConflictId`, `declarationBaseline`, `targetPending` and `declarationPaid` as public. Both engines read that file. The generator cannot run in a worktree, so the entries were written by hand in its format.

#### Test resolution in a worktree

- Outside `tools/cases`, vitest in this worktree resolves `@b5/*` to the **main checkout**. Earlier non-case test runs (planner, reconstruction, client) therefore tested master's engine.
- From commit c9f9f44d on, every non-case test runs with `.b5-experiments/bug-12/vitest.worktree.config.ts`. It is an ignored copy of the cases config's alias.

#### View (commit 3f0358d6)

- `apps/client/src/conflict-initiation-view.ts` builds the panel model from `conflictRound`, so it shows only what that seat may see.
- The multiplayer HUD draws it under the match header in the Conflict Round:
  - rows in initiation order;
  - the current conflict highlighted, with who is choosing;
  - "Still to name a target";
  - Hide/Show, with a hidden native status line and button.
- Outside the Conflict Round, a public conflict-target decision gets the panel in single mode ("Action Round — X initiates …").
- Phones show four rows around the current one, so the board stays visible for the target choice.
- Unit tests, plus one engine-driven test through Sebastian's initiation, cover the initiator, the other seat and a spectator.
- **Browser check:** the real HUD code rendering real engine projections in an isolated Vite page (`.b5-experiments/bug-12/view-check/`), at desktop and phone sizes, with a 10-seat round as a stress test. This page stands in for the planned local 3–4 seat game.

#### Full-suite triage (2026-12-13)

- The full vitest run on this branch had 97 failures that M1 did not have. M1's fixed list of target prompts missed inspection, requested-agenda, target-conversion and People First targets.
- The detector (`tools/cases/bug12-detect.setup.ts`) now flags any Conflict Round choice that gives a still-declared conflict a target, whatever its prompt.
- **Two engine bugs, fixed in both engines (commit 6a19481f):**
  - Initiation took only conflicts declared this turn. M1 initiated every declared conflict at reveal.
  - Targets named at initiation skipped the ISA Military check and the Alliance Superfleet override cost.
  - Shared cases that fail without each fix: 8 in `phase4-isa-declaration-timing.json` and `phase4-isa-global-policies.json`; 2 in `phase4-babylon-outcome-cards.json`.
- **63 legacy tests:** the target choice moved after reveal, with no expectation changed (commit c6cdb815).
- **19 legacy tests asserted the old timing:** no conflict, or the source unrotated, after a refused target choice. The coordinator approved new values on 2026-12-13:
  - the refusal is kept;
  - the state is unchanged, the same seat is still asked, and the conflict waits for its target;
  - Sebastian and PCI are rotated at declaration (D09).
  - Old value, new value and source per test are in the notes folder's `bug-12-review-list.md`.
- access-control's artwork test times out under load on master too. It is not part of bug 12.
- **Case twins (88 tests in 11 case files), migrated the same way as their vitest twins:**
  - 53 matrix and 7 legacy Underutilized Resources tests: after the declaration, the round reveals and Human names Narn.
  - 2 Psi Corps tests: the target choice moved after the reveal (migrate script, D1/D2 checked against the M1 oracle).
  - 1 matrix Unexpected Activity vs Saber Rattling: Human declines, then Narn names the target.
  - 19 refused-choice twins: the same approved follow-through as the vitest twins (state unchanged apart from receipts, same decision and chooser, conflict declared with a pending target). Sebastian and PCI expect rotated=true.
  - 6 deck-hand and policy twins: the rest of the round declines before the target checks.
  - Check (`.b5-experiments/bug-12/twin-check`): all 88 pass on this branch. The original versions pass on M1. 82 of the migrated versions fail on M1 at or after their first changed step. The 6 decline-only twins also pass on M1, because declining the rest of the round is legal under both engines.
  - Hand-reviewed: every Underutilized Resources change and a seeded sample (seed 12) of the rest.
- **Conflict ids:** 80 `conflict-N` literals in `phase4-late-conflict-six.json` and `rules-bugs.json` shifted by one, because the conflict now exists before its target prompt and takes its serial earlier. These are id renames only; maps are in `.b5-experiments/bug-12/idmap/`.

#### Planners (section 2, commit c9f9f44d)

- The planner-sandbox hit was real: `turnRuleKey` hashed `initiatingConflictId`. That is a raw conflict id, and it differs between the sandbox's reconstructed world and the real one. The planned Drakh ability step therefore never matched, and the agent fell back to one ability.
- It is now bookkeeping in both engines, like `cursor`. All 42 turn-planning tests pass.

- The TS sandbox already settled other seats' declarations by declining them, before and after this change, so plan values keep the same pairing.
- The only difference is that the target step now comes after those declines. When the real board differs at that step, the agent drops the plan and its fallback ranks the target. That is the same heuristic ranking the sandbox uses.
- The old flow already replanned at the first action after other seats declared, so the number of replans does not change.

### Order

1. After the merge: cut the branch from master, then move the tools over.
2. Once the timing lock is free: run the recorder over the full case set, then the migration, the old-engine check and the hand review.
3. Write the authored cases (outside-round, cache-audit, view-projection) and run the codemod.
4. **M1 done:** commit and report.
5. Engine work in TS and Rust until every case passes in both harnesses, with D1, D2 and D4 on the new engine.
6. Then the planners, the view, verification and measurement (section 13).
