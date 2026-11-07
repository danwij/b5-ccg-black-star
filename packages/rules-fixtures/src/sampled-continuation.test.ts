import { expect, it } from "vitest";
import { capturePublicState, continuationObservation, continuationBoundaryProblem, sampleContinuation, type ContinuationPosition } from "@b5/engine-kernel";
import { startAction, HUMAN } from "./helpers";

function position() {
  const engine = startAction(), catalog = engine["deps"].catalog;
  const observation = engine.project(HUMAN);
  const input: ContinuationPosition = { schema: "b5.continuation-position.v1", observation, publicState: capturePublicState(engine, HUMAN, catalog), publicDecks: structuredClone(engine.state.submittedDeckLists!) };
  return { engine, catalog, input };
}
it("samples only unseen cards, preserves the chooser view and isolates each branch", () => {
  const { engine, catalog, input } = position(), before = engine.snapshot();
  const a = sampleContinuation(input, catalog.values(), 71), b = sampleContinuation(input, catalog.values(), 71), c = sampleContinuation(input, catalog.values(), 73);
  expect(a.snapshot()).toEqual(b.snapshot());
  expect(continuationObservation(a.project(HUMAN))).toEqual(continuationObservation(input.observation));
  const draws = (e: typeof a) => Object.fromEntries(Object.entries(e.state.deckOrder).map(([seat, ids]) => [seat, ids.map(id => e.state.instances[id].definitionId)]));
  expect(draws(a)).not.toEqual(draws(c));
  a.state.factions[0].influenceRating++;
  expect(a.state.factions[0].influenceRating).not.toBe(b.state.factions[0].influenceRating);
  expect(engine.snapshot()).toEqual(before);
});
it("depends on authorized inputs rather than actual hidden draw order or match RNG", () => {
  const { engine, catalog, input } = position();
  const before = sampleContinuation(input, catalog.values(), 79).snapshot();
  engine.state.randomState = 12345;
  for (const order of Object.values(engine.state.deckOrder)) order.reverse();
  const hidden = Object.values(engine.state.instances).filter(c => c.ownerSeat !== HUMAN && ["hand", "deck"].includes(c.zone));
  [hidden[0].definitionId, hidden[hidden.length - 1].definitionId] = [hidden[hidden.length - 1].definitionId, hidden[0].definitionId];
  expect(capturePublicState(engine, HUMAN, catalog)).toEqual(input.publicState);
  expect(sampleContinuation(input, catalog.values(), 79).snapshot()).toEqual(before);
  expect(input.publicState.world).not.toHaveProperty("randomState"); expect(input.publicState.world).not.toHaveProperty("deckOrder");
});
it("certifies only supported early action boundaries without leaking private contents", () => {
  const { engine } = position(); engine.state.preferences = {};
  expect(continuationBoundaryProblem(engine, HUMAN)).toBeUndefined();
  engine.state.turn = 5; expect(continuationBoundaryProblem(engine, HUMAN)).toContain("early"); engine.state.turn = 1;
  engine.state.damageCommandContinuation = { privateSecret: "never-export-this" } as any;
  const reason = continuationBoundaryProblem(engine, HUMAN)!;
  expect(reason).toContain("damageCommandContinuation"); expect(reason).not.toContain("never-export-this");
});
it("refuses hidden dependencies, stale decisions and missing public priors", () => {
  const { catalog, input } = position();
  const hidden = structuredClone(input); hidden.publicState.unknown.references = true;
  expect(() => sampleContinuation(hidden, catalog.values(), 1)).toThrow("private dependencies");
  const stale = structuredClone(input); stale.observation.version++;
  expect(() => sampleContinuation(stale, catalog.values(), 1)).toThrow("private dependencies");
  const absent = structuredClone(input); absent.publicDecks = {};
  expect(() => sampleContinuation(absent, catalog.values(), 1)).toThrow("disclosed");
});
