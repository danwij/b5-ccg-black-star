# Engine case vocabulary (v1)

Every engine test becomes a JSON case file at `packages/rules-fixtures/cases/<test file name without .test.ts>.json`. A TypeScript harness (`tools/cases/harness.ts`) and a Rust harness (`crates/b5-kernel/tests/cases.rs`) run the same files. Only the ops below exist. **Do not invent ops or fields.** If a test needs something this list cannot express, see "When something is missing".

## File

```json
{
  "schema": "b5.engine-case.v1",
  "source": "packages/rules-fixtures/src/<file>.test.ts",
  "tests": [ { "name": "<describe> > <it>", "steps": [ ... ], "notes": [ "..." ] } ],
  "outOfScope": [ { "name": "<describe> > <it>", "reason": "..." } ]
}
```

- `name` is vitest's full test name: describe blocks and the `it` title joined by ` > `, exactly as `npm run cases:show` prints it. Tests generated in a loop (`for (const restart of [false, true]) it(...)`) are separate entries, one per generated name.
- `outOfScope` lists original tests that are not engine tests (for example a test of package selection or card coverage that never builds an engine), with the reason. Use it only for that.
- `notes` explains an original assertion that has no expectation of its own, one note per assertion. Gate 4 counts notes as assertions, so each note must say which assertion and why.

## Matrix templates

Files in the `cases/matrix` directory may define templates and instances alongside ordinary tests. A template has an id, a params list, steps, and optional notes. Each instance has a template id, the full original test name, and an args object with exactly one string value per parameter.

A matrix file with `"authored": true` holds hand-written rows with no recorded original, such as the rulebook tables `matrix/rules-*.json`. Both runners run it like any other file; `matrix-generate.mjs` leaves it unchanged.

Both runners expand instances at load time. In template steps and notes, placeholders such as `${subject}` are replaced in strings and object keys, including within nested values. References to names outside params remain runtime references. Use distinct names for template parameters and runtime bindings. Card-specific values such as costs should use paths like `catalog.${subject}.printedCost` when the original test reads them from the catalog.

Matrix generation binds subjectKey and peerKey to the corresponding card IDs with colons replaced by hyphens. When a fixture allocates synthetic setup IDs from a shared counter, the generator can recover the setup argument from the indexed original capture. Elder Mark Pressure uses fixtureSerial0 through fixtureSerial4 for the synthetic definition IDs created by its setup. Each case runner receives the selected serials as ordinary string arguments. The assertions still come from the original probe.

## References

- `"as": "x"` on a step binds a name. `${x}` inside any string is replaced by the bound value. A string that is exactly `"${x}"` takes the value itself (number, object, array). `${x.a[0].b}` reads into the value.
- Base boards also bind names (see `base`).

## Paths

Used by `set`, `merge`, `push`, `delete`, `bind`, `expect` and `$ref` / `$path` arguments.

| Form | Meaning |
|---|---|
| `state.a.b` | the match state (`engine.state`) |
| `result.ok` | the last `command` / `choose` result |
| `view.<seat>.hand` | `engine.project(<seat>)`; `view.spectator` for a non-seat |
| `engine.discardOrigins.<id>.race` | an engine field outside the state (`engine["discardOrigins"]`); a Map reads by key. TypeScript only. |
| `catalog.<card id>.printedCost` | a card definition |
| `referenceCatalog.<card id>.printedCost` | a definition in the reference catalog, before any engine is loaded or any fixture edits the catalog |
| `$x.a` | a bound value |
| `x[3]`, `x[-1]` | array index, `-1` is the last |
| `x.seat-third` | an ordinary key (dashes are fine). Bare brackets are never keys: `x[seat-third]` is a filter or index; quote it, `x["seat-third"]`, or use the dot form |
| `x["a.b"]` | an object key containing dots, written whole: `state.instances["matrix-fixture.fleet-result-1-267"].zone` |
| `x[key=value]` | the first array element whose `key` equals `value` (compared as strings) |
| `x[a=1&b.c=2]` | the first element matching every condition; keys may be nested |
| `x[name~=Forced]`, `log[*@~=Forced&@~=Impairment]` | `~=` matches a substring, `^=` a prefix (`options[*id^=support:]`), `$=` a suffix; `!key` keeps elements whose field is falsy or missing (`find(p => p.definitionId === id && !p.reversed)` is `[definitionId=${id}&!reversed]`); `a||b` keeps elements matching either group; each group is a whole condition, so `id=x||id=y`, never `id=x||y` (`&` binds tighter; `[*reactionAttachment||reactionFactionReadySkip]` for `filter(o => o.reactionAttachment || o.reactionFactionReadySkip)`); `key>n` / `key<n` compare a number field or numeric text (option IDs: `Math.max(...ids) === n` is `[*@>${n}]` length 0 on `options.$map:id` plus `[id=${n}]` defined) (`commitmentSequences[*actor=seat-human&sequence>${accepted}]` with `length` and `greaterThan: 0` for `some(row => row.sequence > accepted)`); `@` is the element itself (arrays of strings): `delete` `state.deckOrder.seat-human[@=${id}]` removes that ID. With `[*…]` and `length`, a filtered count |
| `state.operations[*id in ${ids}]` | `in`: the key equals one of a bound list's values (`ids.includes(x.id)`), for "the entries this play lists by ID" |
| `x[*a=1][-1]` | the last matching element (`filter(…).at(-1)`) |
| `state.instances[*ownerSeat=seat-human&zone=hand]` | on an object (a record), filters search its values: with `length`, a count of instances |
| `x[*a=1]` | every matching element (an array): `{"path": "state.operations[*kind=gain]", "length": 2}` is a filtered count |
| `catalog[behaviorRefsByRuleset.published-original-v1=event.feint]` | a card definition found by its fields |
| `x.$map:id` | that field of every element, in order: `{"path": "state.pending.options.$map:id", "equals": ["pass", "decline"]}` for `options.map(o => o.id)`. Nested fields use `>` (the path splits at dots): `cases.map(c => c.acceptedSeats.length).sort()` is `cases.$map:acceptedSeats>length.$sorted`, `options.map(o => o.eventOpportunity?.cases[0].definitionId)` is `options.$map:eventOpportunity>cases>0>definitionId` (a missing step gives `null`) |
| `x.$indexOf:inst-12` | the position of that element (`-1` if absent). For "A before B": `bind` `x.$indexOf:${a}` as `ia`, then `{"path": "x.$indexOf:${b}", "greaterThan": "${ia}"}` |
| `x.$min` / `x.$max` | the least / greatest of an array's numbers or an object's values (`Math.min(...x)`, `Math.max(...x)`) |
| `x.$sum` | the sum of an array's numbers or an object's values, from 0 in order (`Object.values(factors).reduce((n, v) => n + v, 0)`) |
| `x.$size` | an array's length or an object's key count (`Object.keys(state.instances).length`) |
| `x.$values` | an object's values as an array (`Object.values(x)`): `Object.values(tensions).every(n => n >= 2)` is `{"path": "state.tensions.$values[*@<2]", "length": 0}` |
| `x.$keys` | an object's keys (`Object.keys(x)`): keys starting with `master:` are `effectCounters.$keys[*@^=master:]` |
| `x[*id !in ${ids}]` | elements whose key is none of the listed values (`!ids.includes(x.id)`); a missing key counts as not listed |
| `x.$pick:id,zone` | each element reduced to those fields (`xs.map(({id, zone}) => ({id, zone}))`) |
| `x.$slice:0,8` | `x.slice(0, 8)` (end optional: `$slice:2,`) |
| `text.$split:Name` | a string split on that text (`log.split(name).length === 3` is `length: 3` on `log.$split:${name}`) |
| `x.$duplicates` | the elements that occur more than once (`length: 0` is "all unique") |
| `x.$reversed` | a reversed copy of an array (`deckOrder.reverse()` is `bind` of `state.deckOrder.seat-human.$reversed` as `rev`, then `set` of `state.deckOrder.seat-human` to `"${rev}"`; never paste the reversed list as a literal) |
| `x.$sorted` | a sorted copy of an array, JavaScript's default text order (`[...x].sort()`) |
| `x.$from:3` | an array from index 3 (`events.slice(start)`; `$from:${start}` with a bound index) |
| `x.$json` | the value's JSON text, for `contains` / `notContains` (`expect(JSON.stringify(x)).not.toContain("…")`) |
| `x.length` | an array's or string's length, for `greaterThan` / `lessThan` (`toBeGreaterThan(0)` on a length) |
| `x.$sum:amount` | the sum of a numeric field over an array (`adjustments.reduce((n, a) => n + a.amount, 0)`) |

`${x}` may appear inside a path segment (`state.instances.${card}.zone`, `state.conflicts[cardInstanceId=${card}]`). Maps and Sets read as objects and arrays.

## Ops

### Boards and engines

| Op | Fields | Does |
|---|---|---|
| `base` | `fixture` + `args?`, or `base`; `as?` | Starts an engine from a base board and makes it current. Binds the base's names. `as` names the engine (default `main`). |
| `use` | `engine` | Makes a named engine current: a `base` / `restart` `as` name, or `$name` for an engine a `call` with `live: true` returned (`sampleContinuation(...)`), so its `invoke`, `view` and `state` paths read it without the extra engine a `restart` would add. `"engine": "${e}"` inside `for` over engine names applies the same steps to each (`for (const e of [s.engine, restored])`). |
| `restart` | `as?`, `state?` | A new engine from a JSON copy of the current one's snapshot (or of a bound `state`), sharing its catalog (as `restart()` / `serviceRestart()` in the fixtures). It becomes current. Without `as` it takes the name `main`; give it its own `as` when a later `use` must still reach the engine it was restarted from. |
| `save` / `restore` | `name` | `engine.snapshot()` / `engine.restore()`. |

**Fixture bases (the usual case).** `{"op": "base", "fixture": "<module>#<function>", "args": [...]}` runs that function from `packages/rules-fixtures/src/<module>.ts` once, with those arguments, and stores the result as a snapshot under `cases/bases/fixture/` (`npm run cases:verify` does this for you). The function must return an Engine, or a bag with an `engine` or `e` field, as the setup helpers do. Arguments are JSON, plus `{"$card": "<card id>"}` for a catalog definition (`serviceSetup(id, peer)` with a peer card) and `{"$deck": "<race>"}` for a starter deck. Use the setup function the original test calls, with the same arguments: `serviceSetup("owner:275")` is `{"op": "base", "fixture": "ongoing-twenty-fixtures#serviceSetup", "args": ["owner:275"]}`. The base's bindings are the bag's fields (strings as is; instances by `id`; factions by `seatId`). A setup the test calls with changing state in between is not a base: call the setup, then translate what the test does afterwards. A new file should name the saved board itself, `{"op": "base", "base": "fixture/<module>/<function>/<hash>"}`: looking it up by `fixture` needs an index that only the TypeScript engine can generate.

**Named bases** (for setups that are not one fixture call; only the vocabulary owner adds one, in `tools/cases/bases.ts`):

| Base | Fixture | Binds |
|---|---|---|
| `new/human-narn` | `newEngine()` | — |
| `action/human-narn` | `startAction()` | — |
| `action/human-narn-spend-three` | `startAction({ humanThird: "fixture.event.spend-three" })` | — |
| `phase3/human-home-narn-league` | `newPhase3Engine` with Human as Home Faction, Narn, League | — |
| `psi-deck-opening/forward`, `/reverse` | the Psi Corps / Human Diplomacy saved decks, engine constructed only | `deck0`, `deck1` (resolved DeckLists) |
| `service/feint` | `feintSetup()` | the fixture's fields: `seat`, `other`, `subject`, `subjectId`, `host`, … (strings as is; instances by `id`; factions by `seatId`) |
| `service/owner-275` | `serviceSetup("owner:275")` | as above |
| `monitored/owner-240`, `/owner-1128` | `monitoredSetup(id, paymentsCopySetup(id))` | as above |
| `computer-smoke/human-home-politics-23`, `-reversed` | `createComputerSmokeMatch(23, { opponentDeckId: "human-home-politics", reverseSeats })` | — |
| `clark-setup/human-narn` | clark-home.test.ts's `new Engine("clark-setup", …)`, no commands applied | — |

Open a base file to see its exact bindings and state.

### Commands

| Op | Fields | Does |
|---|---|---|
| `action` | `actor`, `option`, `prefix?`, `phase?`, `opportunitySeat?`, `allowError?` | The fixtures' `chooseAction`: sets a one-option Action prompt with decision ID `<prefix>-<nextSerial++>` and answers it. `prefix` is the helper's decision-ID prefix, any string: `wave-action` (default, `passive-wave-fixtures`), `service-action` (`finite-services-five-fixtures`, `ongoing-twenty-fixtures`), `response-action` (`aftermath-response-five-fixtures`), or whatever another helper uses. Helpers that also open the round set `phase` (`"phase": "action"`) and `actionOpportunitySeat` (`"opportunitySeat": true` sets it to the actor) first; give the op those fields instead of `set` steps. |
| `command` | `actor`, `kind`, `args?`, `allowError?` | `engine.apply` with a fresh command ID and the current version. Fails the test if rejected, unless `allowError: true` (then check `result`). |
| `choose` | `option` or `options`, `actor?`, `allowError?` | `submitChoice` on the pending decision. With `actor`, fails if someone else is choosing (as `play()`). |

### Board edits

| Op | Fields | Does |
|---|---|---|
| `set` | `path`, `value` | Assigns. |
| `merge` | `path`, `value` | `Object.assign` into the object at `path`. |
| `push` | `path`, `value` | Appends; an array `value` appends each element. A missing array is created first (`x ??= []`). `at` inserts at that index (`0` = the front, as `unshift`). |
| `delete` | `path` | Removes a key or array element. |
| any op but `expect`: `each` | a path to a list | Runs the step once per element, bound as `${item}`. Iterate over IDs: `"each": "state.instances[*zone=deck&definitionId in ${drakhIds}].$map:id"` with `"path": "state.instances.${item}.zone"`, or `invoke` `removeInstance` with `{"$ref": "state.instances.${item}"}` (the original's `for (const card of …) …`). Pick definitions by card field with `catalog[*printedRace=Drakh].$map:id`. |
| `scope` | `method` or `function`, `args?`, `steps` | The original's `withX(…, () => { … })`: calls the engine method (`withDiscardBatch`) or module function (`stats.withProjectionStatCache`) with `args` and then a callback that runs the nested `steps` (expectations included). `throws` works as on `invoke` (the scope must end with that error) and counts as an expectation. A nested `{"op": "raise", "message": "abort"}` is the original's own `throw new Error("abort")` inside the callback. Prefer `engineFlag` when the original only reads a field the scope sets. TypeScript only. |
| `refused` | `steps` | A state outside the typed model: the original writes a field no type has, or a value of the wrong shape (a `privateCanary` object, an `unreviewed` field, a removed required field), to prove a runtime check refuses it. The nested `steps` are the writes followed by the original's checks. TypeScript runs them all (the checks must refuse the state); Rust runs the leading `set` / `delete` / `merge` / `push` steps, expects its typed model to refuse the result (one expectation, failed if the state deserializes) and puts the state back. So the nested steps must restore what they wrote (the original's own `delete`) or end the test. Never for a partial object the engine should accept: build it complete instead. |
| `engineFlag` | `name`, `value` | Sets an engine field that stays set for the following steps (`recordingEventEffects`); `invoke` `flags` last for one call only. `value` is an argument (below), so a scope a method opens around a callback is written as the field it sets: `{"state": {"$ref": "state"}, "text": {"$newMap": true}, "entries": {"$newMap": true}}`, then `null` to close it. |
| `serial` | `as` | Binds `state.nextSerial` and increments it (fixtures that name things `x-${engine.state.nextSerial++}`). |
| `inject` | `seat`, `definition`, `zone?`, `set?`, `as?` | `injectCard(engine, seat, catalog.get(definition), zone ?? "support")`, then `Object.assign(card, set)`. Binds the instance ID. |
| `find` | `definition`, `seat?`, `zone?`, `index?`, `as` | Binds the ID of the `index`-th (default 0) instance like `cards(state, seat, definition, zone)`. |
| `bind` | `path` or `value`, `as`, `default?` | Binds a copy of the value at `path`; `default` when it holds nothing (`x ?? 0`). `value` binds a literal instead, such as a lookup table standing in for an oracle the original computed. |
| `for` | `over`, `steps` | The original's nested `for` loops: `over` maps names to lists (literal, or a path such as `"$seats"`); the nested `steps` (expectations included) run once per combination, in key order with the last key varying fastest. Gate 3 changes each nested expectation once (it fails in every iteration); gate 4 counts the expectations as they run. Write a loop instead of unrolling it. A loop that runs zero times checks nothing, so gate 3 reports its expectations as surviving: leave out a loop whose list is empty in this run, as the original asserts nothing there. To loop over pairs (a zip), give one list of objects: `"over": {"pair": [{"id": "owner:1", "behavior": "x"}, …]}`, read as `${pair.id}`. A `base` step inside `for` restarts the board each time round (the original calls its setup inside the loop); its arguments must be literal, since `npm run cases:bases` writes one base per top-level step. |
| `defineCard` | `id`, `from?`, `set` | `catalog.set(id, { ...catalog.get(from), ...set, id })`. |
| `patchCard` | `id`, `set?`, `merge?` | Replaces fields of a definition; `merge` merges one level into object fields (`coverageByRuleset`, `behaviorRefsByRuleset`). |

### Engine internals and helper functions

| Op | Fields | Does |
|---|---|---|
| `spy` | `method`, `as`, `fields?`, `throwOnce?` | `vi.spyOn(engine, method)` as a pass-through recorder: each call is appended to the list bound as `as` (the plain argument array, or with `fields` such as `["0.id", "1.id", "2"]` one `":"`-joined text per call). `toHaveBeenCalledTimes(n)` is `length: n` on `$calls`; "every query unique" is `length: 0` on `$calls.$duplicates`. `throwOnce` makes the first call throw that message (`mockImplementationOnce(() => { throw ... })`). Stubs: `returns: <arg>` (`mockReturnValue`, the original is not called; `{"$undefined": true}` for `mockImplementation(() => {})`), `returnsSequence: [a, b]` (one per call, the last repeating: `mockReturnValueOnce(0).mockReturnValue(11)`), `throws: "msg"` (every call throws), `callsArg: 0` (`mockImplementation(read => read())`), `throws` + `throwOnCall: 2` (only the 2nd call throws: `if (++calls === 2) throw`), `throws` + `throwWhen: {"$in": ["${args.1.definitionId}", ["owner:5"]]}` (throws when that argument is truthy, the call's arguments bound as `$args`: `(a, card) => { if (card.definitionId === x) throw ...; return original(a, card) }`), `forwardArgs: {"2": false}` (calls the original with those arguments replaced: `function (a, b) { return original.call(this, a, b, false) }`). `capture: {"phase": "state.conflicts.0.initiatedPhase", "actor": "arg.0"}` (or `"this.state.changeLog"`: read from the engine the call runs on, for a prototype spy reaching other engines) records those values at each call instead of the arguments (`observed.push({...})` inside a pass-through `mockImplementation`). `"object": "performance"` wraps `performance.now` instead of an engine method; `"object": "prototype"` wraps `Engine.prototype` (`vi.spyOn(Engine.prototype, m)`), so engines a helper builds later are wrapped too; `"module": "stats"` wraps an engine-kernel module export (`vi.spyOn(nativeStats, "currentAbility")`), and the engine's own calls go through it under the cases config. `returnsWith: <argument>` returns a value computed from each call's arguments, bound as `$args` (`s => Object.values(s.instances)` is `{"$ref": "$args.0.instances.$values"}`). `redirect: "calculateX"` calls that method instead (`mockImplementation((...a) => engine.calculateX(...a))`). An `invoke` with `original: true` calls a spied method as it was before the spy (`const oracle = engine.x.bind(engine)` taken earlier). Without `object`/`module`, only the case's current engine instance is wrapped. Pair with `unspy` (`method`, same `object` or `module`) where the original calls `mockRestore`. TypeScript only. |
| `watch` / `unwatch` | `path`, `field`, `as` | Counts reads of one field (a getter installed with `Object.defineProperty`): each read appends 1 to `$as`, so `reads === 3` is `length: 3`. `unwatch` restores a plain field. TypeScript only. |
| `unspy` | `method` | Restores a method wrapped by `spy`. |
| `agent` | `create` + `kind`, or `decide` + `observation`, or `run` | Computer seat controllers (the computer player), run by both harnesses. `{"op": "agent", "create": "p", "kind": "legal-pass"}` makes a named controller: `legal-pass` (`new LegalPassAgent()`), `legal-random` with `seed` (`new LegalRandomAgent(seed)`, default 1), `scripted` with `steps` (`new ScriptedController([["c", "a"]])`), `heuristic` (`new HeuristicAgent(engine.deps.catalog.values())` on the current engine; `catalogMap().values()` is the same catalog for a base board; created before any `base` it has an empty catalog, `new HeuristicAgent([])`, for tests on a hand-built observation bound with `bind` `value`). A controller keeps its state across steps (a random seed, a script position), so `new LegalRandomAgent(42)` called 20 times is one `create` and 20 `decide`s. `{"op": "agent", "decide": "p", "observation": "$obs", "as": "r"}` is `await p.decide({observation, decision: observation.pending.decision, ...})`; bind the observation from `view.<seat>` first and `set` fields on it for a hand-built decision (`input()` helpers). `$r.command.args.optionIds` holds the answer. `{"op": "agent", "rank": "h", "observation": "$obs", "as": "ranked"}` is a heuristic controller's `rank(input)`: a list of `{id, score, reason, factors?, coverage?}`, best first (`rank(input).find(o => o.id === x).score` is `$ranked[id=x].score`). `{"op": "agent", "run": {"seat-human": "p", "seat-narn": "q"}, "limit": 30, "deadlineMs": 1000, "as": "report"}` is `await runSeatAgents(engine, {...}, {deadlineMs}, limit)` on the current engine (`run: {}` for `{}`); the report is `{reason, decisions, decisionKinds}`, and commands applied before an error stay applied. `throws` (a regex, or `true`) expects the decide or run to throw and counts as an expectation. `{"op": "agent", "apply": "${r.command}", "actor": "seat-human"}` submits a command an agent returned unchanged (`engine.apply(HUMAN, (await agent.decide(input)).command)`): its own `matchId` and `commandId`, which `choose` and `command` would replace; `allowError` as on `command`. A heuristic controller copies the catalog when it is created, so `create` it after the test's `defineCard` / `patchCard` steps, as the original builds its agent after setup. Hand-written test policies (a custom `decide` body) have no form. Rust only: a `heuristic` `create` takes `settings`, the values that differ from the released player (`crates/b5-player/player-settings.json`), to test one rule without another. Rust only: `turn-planning` makes the turn planner (`TurnPlanningAgent`, 0.69.1 on the released settings); create it after setup, like `heuristic`. Its `decide` plans from the current engine as the server does (`Engine::seat_start` against a fresh state of the same factions) and binds `{command, path, plan, diagnostics, revisions, priorityChecks}`; `maxSteps` (default 192) and `deadlineMs` (default 5000) set the budget, and the search is untimed unless `"timed": true` (`"timed": true, "deadlineMs": 0` reaches the deadline fallback). `{"op": "agent", "inspect": "tp", "as": "x"}` binds the same fields without deciding (`inspectPlan()`). A `run` that seats a planner answers each pending chooser with its seat's controller, `limit` decisions at most (default 400), and stops early when no decision is pending, the chooser has no controller, the match is finished, or the optional `until` expectation holds after a decision; its report is `{reason, decisions}`. |
| `invoke` | `method`, `args?`, `as?`, `flags?`, `throws?` | Calls an engine method by its TypeScript name, private ones included (`resolveDeclare`, `scoreConflict`). `flags` sets engine fields for the call only (`{"bypassDamageProtection": true}`). `throws` is a case-insensitive regex the call must throw, or `true` for any error, and counts as an expectation. `live: true` binds the result itself instead of a copy, for code that compares objects by identity (pass a part on with `{"$ref": "$beh.conflict"}`). |
| `call` | `function`, `args?`, `as?`, `live?`, `throws?` | `throws` works as on `invoke` (the call must throw that error; it counts as an expectation). Calls a function and binds its result: a name exported by `@b5/engine-kernel` (`deckKnowledgeFor`), or `<module>.<function>` from `packages/engine-kernel/src/<module>.ts` (`stats.currentAbility`, `stats.powerOf`, `action-lifetime.setActionDisposition`), or `card-behaviors.<function>` from the rule-content package (`card-behaviors.getBehavior`). |

Arguments of `invoke` and `call` (also inside plain objects and arrays, so `{"from": {"$ref": "state.factions[0]"}}` passes a live faction):

| Form | Passes |
|---|---|
| plain JSON (with `${x}`) | as written |
| `{"$ref": "<path>"}` | the live object at a state path, for methods that change their argument (`scoreConflict(conflict)`) |
| `{"$path": "<path>"}` | a copy of any path's value (`{"$path": "view.seat-human"}`) |
| `{"$set": [...]}` or `{"$set": "${ids}"}` | a `Set` (of a literal or a bound list) |
| `{"$invoke": {"method": "...", "args": [...]}}` | the live result of another engine method (`drawOne(seat, deck(seat))`); a `"path": "agenda.major"` key inside the `$invoke` object reads one part of it (`behavior(x)?.agenda?.major`) |
| `{"$not": <argument>}` | the negation of an argument, inside a `$fn` too: `card => !engine.hostTextBlanked(card)` is `{"$fn": {"$not": {"$invoke": {"method": "hostTextBlanked", "args": ["${card}"]}}}, "param": "card"}`. TypeScript only. |
| `{"$fn": <argument>}` | a callback that evaluates that argument each time it is called (`() => engine.behavior(x)?.agenda?.major` is `{"$fn": {"$invoke": {…, "path": "agenda.major"}}}`). With `"param": "card"` the callback binds its first argument as `card` first: the predicate `card => characterIds.includes(card.definitionId)` is `{"$fn": {"$in": ["${card.definitionId}", "${characterIds}"]}, "param": "card"}`. TypeScript only. |
| `{"$out": "rows"}` | a new empty array the callee fills (an out-parameter), bound as `rows` for later steps (`$rows.$sum:amount`) |
| `{"$newMap": true}` | a new empty `Map` |
| `{"$card": "<card id>"}` | the card definition from the engine's catalog (`currentAbility(state, card, def, ability, catalog)` takes one) |
| `{"$catalogValues": true}` | `catalog.values()` |
| `{"$min": [a, b]}` / `{"$max": [a, b]}` | the smallest / largest: `Math.min(5, before + 1)` is `{"$min": [5, {"$add": ["${before}", 1]}]}` |
| `{"$add": [a, b]}` / `{"$mul": [a, b]}` | the sum / product of numbers or `${name}` reads, anywhere a value goes (also `set` values and `invoke` arguments): `{"equals": {"$add": ["${before}", 2]}}` for `toBe(before + 2)`. Prefer it to a hand-computed literal. Arithmetic goes on the expected side: `expect(a - b).toBe(3)` is `{"path": "<a>", "equals": {"$add": ["${b}", 3]}}`. |
| `{"$undefined": true}` | JavaScript's `undefined`: an argument the method tells apart from `null`, or a member to find (`entries.has(undefined)` is `contains: {"$undefined": true}` on the Set's path) |
| `{"$in": [value, list]}` | whether the list holds the value (as text): `{"equals": {"$in": ["${prefix}:${id}", "${covered}"]}}` checks a lookup against a sparse table of the `true` cases |
| `{"$floorDiv": [a, b]}` / `{"$ceilDiv": [a, b]}` | `Math.floor(a / b)` / `Math.ceil(a / b)`: `Math.ceil(military / 5)` is `{"$ceilDiv": ["${mil}", 5]}` |
| `{"$number": "NaN"}` | a number JSON cannot hold (`NaN`, `Infinity`, `-Infinity`), anywhere a value goes |
| `{"$jsonCopy": "<path>"}` | `JSON.parse(JSON.stringify(value))`: a JSON copy, without functions or undefined fields |
| `{"$engine": true}` / `{"$catalog": true}` | the engine itself / its catalog Map, for helpers that take them (`capturePublicState(engine, seat, catalog, view)`) |

### Expectations

`{"op": "expect", "path": "...", <one kind>}`; optional `default` is the value checked when the path holds nothing (the original's `?? value`).

| Kind | Passes when | Typical original |
|---|---|---|
| `equals` | deep-equal (undefined fields ignored) | `toBe`, `toEqual`, `toStrictEqual` |
| `notEquals` | not deep-equal (a missing value counts as not equal, as in vitest) | `not.toEqual`, `not.toBe` |
| `partial` | every given key matches, recursively | `toMatchObject` |
| `contains` | a string contains it, or an array has an equal element | `toContain`, `toContainEqual` |
| `notContains` | a string does not contain it, or no array element equals it | `not.toContain`, `.includes(x)).toBe(false)` |
| `length` | `.length` equals | `toHaveLength` |
| `some` / `none` | an / no array element matches (partially); `none` also passes on a missing list | `.some(...)).toBe(true/false)`, `(x?.some(...) ?? false)).toBe(false)` |
| `every` | every array element matches (partially) | `.every(...)).toBe(true)` |
| `typeOf` | JavaScript's `typeof` of the value (`"number"`, `"undefined"`, ...); `"finite"` is `Number.isFinite` | `expect(typeof x).toBe("number")`, `expect(Number.isFinite(x)).toBe(true)` |
| `absent` / `defined` | `undefined` / not `undefined` or `null` | `toBeUndefined`, `toBeDefined` |
| `closeTo` (+ `digits`, default 2) | numerically close | `toBeCloseTo` |
| `matches` (+ `flags`) | the string matches the regex | `toMatch` |
| `notMatches` (+ `flags`) | the string does not match the regex | `not.toMatch` (`not.toMatch(/unmodeled/i)` is `"notMatches": "unmodeled", "flags": "i"`) |
| `greaterThan` / `lessThan` | numeric comparison | `toBeGreaterThan` |
| `atLeast` / `atMost` | numeric comparison including equality | `toBeGreaterThanOrEqual`, `toBeLessThanOrEqual` |
| `noKey` | no object at any depth has this key (a key holding `undefined` counts as absent, as in JSON) | `expect(JSON.stringify(x).includes('"key":')).toBe(false)` |

Inside the expected value of `partial`, `some`, `none` and `every`, a field may be a matcher instead of a value: `{"$includes": "passes"}` (a string containing it), `{"$matches": "<regex>"}`, `{"$absent": true}` (the field is missing, `=== undefined`), `{"$length": n}` (an array or string of that length), `{"$none": <expected>}` (an array with no element matching it; a missing list passes), `{"$every": <expected>}` (an array whose every element matches it), `{"$absent": false}` (the field is present, `!== undefined`), `{"$gt": 0}` / `{"$lt": 5}` (a number above / below: `targets.some(t => t.ref === id && t.amount > 0)` is `some: {"ref": "${id}", "amount": {"$gt": 0}}`), `{"$eqField": "before"}` / `{"$atLeastField": "requiredMargin"}` / `{"$ltField": "after"}` (the field equals / is at least / is strictly below a sibling field of the same element: `rows.every(r => r.after === r.before)` is `every: {"after": {"$eqField": "before"}}`), `{"$all": [<expected>, <expected>]}` (the value matches each one: a plan holding two assets is `some: {"assets": {"$all": [{"$some": A}, {"$some": B}]}}`), or `{"$some": <expected>}` (an array with an element matching it: a nested `.some(...)`, as in `conflicts.some(c => c.commitments.some(m => m.instanceId === id))` = `"some": {"commitments": {"$some": {"instanceId": "${id}"}}}`). For example `events.some(e => e.summary.includes("passes"))` is `{"op": "expect", "path": "state.events", "some": {"summary": {"$includes": "passes"}}}`.

A list filtered by engine predicates (`cards.filter(c => engine.inPlay(c) && !engine.hostTextBlanked(c))`) is a `bind` with `where` and `param`: `{"op": "bind", "path": "state.instances[*zone=support]", "as": "live", "param": "c", "where": {"$and": [{"$invoke": {"method": "inPlay", "args": [{"$ref": "state.instances.${c.id}"}]}}, {"$not": {"$invoke": {"method": "hostTextBlanked", "args": [{"$ref": "state.instances.${c.id}"}]}}}]}}` (TypeScript only, like `$fn`). Arguments `{"$and": [...]}` / `{"$or": [...]}` combine predicates. `{"$record": "calls"}` is a callback that appends each call's arguments to the list bound as `calls` (`() => { settled = true }` is checked as `length: 0` on `$calls`). `{"$catalogCopy": {"set": {"<id>": <definition>}}}` is `new Map(catalog)` with those definitions replaced. `{"$partial": [<value>, <expected>]}` is whether the value matches `expected` with the partial matchers (`traits.some(t => /ranger one/i.test(t))` is `{"$partial": [{"$invoke": ...}, {"$some": {"$matches": "[Rr]anger [Oo]ne"}}]}`).

An `a || b` over two different reads is one `anyOf` step: `{"op": "expect", "anyOf": [{"path": "state.pending", "defined": true}, {"path": "state.phase", "notEquals": "resolution"}]}`. Each alternative is an expectation with its own path; the step passes when one passes and counts as one assertion. Never write a disjunction as summed counts or pin the alternative that happens to hold. Gate 3 mutates an `anyOf` into its negation (no alternative may pass).

An `expect(() => …).toThrow(/x/)` becomes `invoke` with `throws`, or a `command` with `allowError` followed by an expectation on `result`.

## Translating

1. Run `npm run cases:show -- <test file>`. It lists each test's full name, assertion count, engines and the exact commands it applied, in order. Fixture loops (`settle`, `answerUntil`, "choose until …") become those concrete commands.
2. Pick the base that matches the test's setup fixture. Commands of the base's own fixture are already applied, so the test's steps start after them.
3. Write the steps in the original's order: board edits, commands and expectations interleaved as they happen. Expand fixture helpers into the ops they perform (read the helper's code). Use concrete values from `cases:show` where the original searched for them.
4. One expectation per original assertion, run as many times as the original runs it (loops included). A computed expected value becomes the literal value, or a `${name}` reference to the value it was computed from.
5. Run `npm run cases:verify -- <test file>` and fix until it passes.

## Common patterns

- **Fabricated Action prompt.** `chooseAction(engine, actor, option)` is the `action` op with the helper's prefix. Other helpers that build a different pending object: `serial`, `set` `state.pending` to the same object, then `choose`.
- **Starter decks.** `starterDeck(race)` anywhere a value goes is `{"$deck": "<race>"}` (for example in `submitDeck` args).
- **Derived reads.** `currentAbility(engine.state, card, def, "diplomacy", catalog)` is `call` `stats.currentAbility` with args `[{"$ref": "state"}, {"$ref": "state.instances.${card}"}, {"$card": "<definition id>"}, "diplomacy", {"$catalog": true}]`.
- **Computed values.** `$add` / `$mul` / `$floorDiv` / `$ceilDiv` cover arithmetic on earlier reads (bind the read with `bind`, then refer to it); `$sum` sums an array field. Where the original computed a value some other way (`starterDeck`, `indexOf`), write the literal.
- **Reading a method's result.** `invoke` or `call` with `as`, then a path into it: `$beh.aftermath` for `engine.behavior(card).aftermath`.
- **`undefined`.** JSON has none: an argument the original leaves `undefined` is `null`, unless the method treats `null` and `undefined` differently (a default parameter, `=== undefined`); then pass a true `undefined` as `{"$path": "<a path that holds nothing>"}` (attachment-query.json). "Is undefined" is `{"absent": true}`, or `{"typeOf": "undefined"}` when `null` must fail.
- **Deck injections.** `inject` with `zone: "deck"` does not add the card to `state.deckOrder`; some fixtures' wrappers do. Follow it with `push` to `state.deckOrder.<seat>` when the original's helper does. Likewise, wrappers that clear `marks` on the new card (the ongoing fixtures' `put`) need `"set": {"marks": {}}` on the `inject`; gate 2 shows which.
- **Pushing a bound list.** `push` with `"${list}"` appends the list as one element; to append its elements, `set` the array or push each.
- **Callback wrappers that only set an engine field.** `engine["withConflictBenefit"](c, () => engine["applyOps"](…))` sets `conflictRewardContextId` to the conflict for the call: write the inner call as `invoke` with `"flags": {"conflictRewardContextId": "${conflict}"}`. Check the wrapper's code; if it does more than set fields, request a form instead.
- **Membership in any order.** `~=` on an array field matches its comma-joined text, so "a war between these two seats, in either order" is `{"path": "state.relations[kind=war&parties~=seat-human&parties~=seat-narn]", "defined": true}`. Do not use `$json` + `contains` over a whole list for this: any element would satisfy it.
- **IDs with dots.** `catalog.fixture.growth.learner` splits at the dots: write `catalog["fixture.growth.learner"]` (or `catalog[id=…]`), `state.instances["matrix-fixture.x-12"]`, or bind the ID and use `${name}` (a `${…}` value is never split).
- **Comparing states without some fields** (the fixtures' `stable()`): `bind` the state, `delete` the fields on the bound copy (`$copy.receipts`), compare the copies. Where the original computed a value (`starterDeck(race)`, `turnOrder().indexOf(seat)`, a before/after difference), write the concrete value from `cases:show` or the base file, or a `${name}` reference to a bound value. Gate 2 checks the result is the same board.
- **Assertions inside helpers.** `expect` calls inside fixture helpers count in the original's assertion total. Translate them as expectations at the point the helper runs them, not as notes.
- **Command results.** Only the last `command` / `choose` result is readable (`result`). Check it right after the step.
- **Fixture-object checks.** An assertion about the test's own objects rather than the engine (`expect(s.engine).toBe(engine)`: the helper kept the same engine object) has no expectation; give it a note saying so.
- **`$sum` on nothing.** A missing array sums to nothing; the original's `?? 0` is `"default": 0`.
- **Command IDs.** The harness numbers commands itself. Where the outcome depends on the ID (the original applies the same `commandId` to two engines and compares them), give `command`, `choose` or `action` a `commandId`.

## Gates (`npm run cases:verify`)

1. **runs**: every step succeeds and every expectation holds.
2. **same**: the case applies the same commands, with the same results and after-states, and leaves every engine in the same final state as the original test. A failure names the first command or engine and the first differing path.
3. **can-fail**: each expectation fails when its expected value is changed.
4. **complete**: expectations plus notes are at least the original's runtime assertion count.

Never weaken an expectation, drop one, or add a note to get past a gate.

## When something is missing

If a test needs an op, a base, a path form or an argument form that is not listed, do not work around it. Append to `packages/rules-fixtures/cases/requests.md`:

```
- <test file> :: <test name>: needs <what>, because <the helper or assertion>. Proposed: <shape>.
```

Then translate the rest of the file, leave that test out of `tests`, and report the file as `needs-primitive`.
