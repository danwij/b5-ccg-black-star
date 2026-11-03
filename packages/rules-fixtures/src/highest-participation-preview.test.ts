import {expect, it, vi} from "vitest";
import {Engine} from "@b5/engine-kernel";
import {startAction, HUMAN, NARN, factionOf, must, play} from "./helpers";
import {chooseAction} from "./passive-wave-fixtures";
import {injectCard} from "./card-matrix/inject";

function setup() {
  const engine = startAction(), catalog = engine["deps"].catalog;
  const definition = (name: string) => [...catalog.values()].find(c => c.name === name)!;
  factionOf(engine, HUMAN).influenceRating = 20;
  const fleet = injectCard(engine, HUMAN, definition("First Battle Fleet"), "support");
  const event = injectCard(engine, HUMAN, definition("Level the Playing Field"), "hand");
  const conflicts = (["intrigue", "diplomacy"] as const).map(type => {
    const card = injectCard(engine, NARN, catalog.get("fixture.conflict.diplomacy")!, "support");
    const conflict = engine["addConflict"]({origin: "card", initiatorSeat: NARN, type, cardInstanceId: card.id,
      behaviorId: `conflict.${type}`, faceDown: false, resolveFirst: false, rewardMargin: null, multiSide: false, war: false, automaticOpposition: 0});
    conflict.status = "initiated";
    return conflict;
  });
  return {engine, fleet, event, conflicts};
}

it("matches uncached highest-ability quotes without leaking speculative policies or hidden information", () => {
  const {engine, fleet, event, conflicts} = setup();
  const check = () => {
    const before = engine.snapshot(), actual = engine["highestParticipationPreviews"](HUMAN, event);
    const uncached = vi.spyOn(Engine.prototype as any, "bestPublicParticipation").mockImplementation(function(this: Engine, ...args: any[]) {
      return this["bestPublicParticipationUncached"](args[0], args[1], args[2]);
    });
    try { expect(actual).toEqual(engine["highestParticipationPreviews"](HUMAN, event)); }
    finally { uncached.mockRestore(); }
    expect(engine.snapshot()).toEqual(before);
    return actual;
  };
  expect(check()?.some(q => q.targets.some(t => t.targetRef === fleet.id && t.amount > 0))).toBe(true);
  fleet.printedDelta.military = 4; check();
  fleet.rotated = true; check(); fleet.rotated = false;
  fleet.controllerSeat = NARN; check(); fleet.controllerSeat = HUMAN;
  fleet.faceDown = true; expect(check()).toBeUndefined(); fleet.faceDown = false;
  conflicts[0].status = "resolved"; check();
  fleet.zone = "discard"; check();
});

it("refreshes standalone participation strength across policy insertion and removal", () => {
  const {engine, fleet, event, conflicts: [conflict]} = setup();
  const read = () => {
    const before = engine.snapshot();
    const result = engine["bestPublicParticipation"](fleet, conflict, "oppose");
    expect(result).toBe(engine["bestPublicParticipationUncached"](fleet, conflict, "oppose"));
    expect(engine.snapshot()).toEqual(before);
    return result;
  };
  const baseline = read();
  (engine.state.participationPolicies ??= []).push({id: "test-highest", kind: "highest", actorSeat: HUMAN,
    turn: engine.state.turn, sourceId: event.id, targetId: fleet.id, generation: fleet.entryGeneration, conflictId: conflict.id});
  expect(read()).toBeGreaterThan(baseline);
  engine.state.participationPolicies!.pop();
  expect(read()).toBe(baseline);
});

it("replays the conflict selection to identical state and recipient views", () => {
  const {engine, fleet, event, conflicts} = setup();
  must(chooseAction(engine, HUMAN, `play:${event.id}`));
  must(play(engine, HUMAN, fleet.id));
  expect(engine.state.pending?.resume.flow).toBe("event-target-conflict");
  const snapshot = engine.snapshot();
  const command = {matchId: engine.state.matchId, commandId: "highest-preview-replay", expectedVersion: engine.state.version,
    kind: "submitChoice", args: {decisionId: engine.state.pending!.decisionId, optionIds: [conflicts[0].id]}};
  must(engine.apply(HUMAN, command));
  expect(engine.state.participationPolicies?.some(p => p.targetId === fleet.id && p.conflictId === conflicts[0].id)).toBe(true);
  const settled = engine.snapshot(), views = [engine.project(HUMAN), engine.project(NARN), engine.project("spectator")];
  engine.restore(snapshot); must(engine.apply(HUMAN, command));
  expect(engine.snapshot()).toEqual(settled);
  expect([engine.project(HUMAN), engine.project(NARN), engine.project("spectator")]).toEqual(views);
});
