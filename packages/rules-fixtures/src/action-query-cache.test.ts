import {expect, it} from "vitest";
import {getBehavior} from "@b5/card-behaviors";
import type {Engine} from "@b5/engine-kernel";
import {attachedCards, controlled, withProjectionStatCache, withoutProjectionStatCache} from "../../engine-kernel/src/stats";
import {HUMAN, NARN, startAction} from "./helpers";
import {injectCard} from "./card-matrix/inject";
import {pricingIds, pricingSetup, enterPricing, markCop} from "./pricing-five-fixtures";
import {actionSetup} from "./sponsor-action-fixtures";

function compareQueries(engine: Engine) {
  for (const seat of [HUMAN, NARN]) for (const mercenary of [false, true]) {
    const before = engine.snapshot();
    const expected = engine["actionOptionsUncached"](seat, mercenary);
    const settled = engine.snapshot();
    const views = [engine.project(HUMAN), engine.project(NARN), engine.project("spectator")];
    engine.restore(before);
    expect(engine["actionOptions"](seat, mercenary)).toEqual(expected);
    expect(engine.snapshot()).toEqual(settled);
    expect([engine.project(HUMAN), engine.project(NARN), engine.project("spectator")]).toEqual(views);
  }
}

it.each(pricingIds)("keeps complete action offers identical with temporary pricing: %s", id => {
  const s = pricingSetup(id); enterPricing(s);
  if (id === "owner:1234") markCop(s);
  compareQueries(s.engine);
  s.subject.suppressed = true; compareQueries(s.engine);
  s.subject.suppressed = false; s.subject.rotated = true; compareQueries(s.engine);
});

it.each(["owner:37", "owner:1311"])("keeps sponsor-action mode previews and views identical: %s", id => {
  const s = actionSetup(id); s.subject.zone = "hand";
  compareQueries(s.engine);
});

it("keeps event-mode and replacement previews identical to uncached queries", () => {
  const engine = startAction(), catalog = engine["deps"].catalog;
  const definitions = [...catalog.values()];
  const modeCard = definitions.find(d => getBehavior(d.behaviorRefsByRuleset[engine.state.manifest.rulesetId])?.event?.modes?.length)!;
  expect(modeCard).toBeDefined(); injectCard(engine, HUMAN, modeCard, "hand");
  const replacement = definitions.find(d => getBehavior(d.behaviorRefsByRuleset[engine.state.manifest.rulesetId])?.character?.zathrasReplacement)!;
  expect(replacement).toBeDefined();
  injectCard(engine, HUMAN, replacement, "support"); injectCard(engine, HUMAN, replacement, "hand");
  compareQueries(engine);
});

it("refreshes attachment and controller indexes after speculative mutations, including exceptions", () => {
  const engine = startAction(), state = engine.state, catalog = engine["deps"].catalog;
  const [host, source, other] = Object.values(state.instances);
  source.attachedTo = host.id; source.controllerSeat = HUMAN;
  withProjectionStatCache(state, catalog, () => {
    expect(attachedCards(state, host.id)).toContain(source);
    expect(controlled(state, HUMAN)).toContain(source);
    expect(() => withoutProjectionStatCache(state, () => {
      source.attachedTo = other.id; source.controllerSeat = NARN;
      expect(attachedCards(state, host.id)).not.toContain(source);
      expect(controlled(state, NARN)).toContain(source);
      throw new Error("preview failed");
    })).toThrow("preview failed");
    expect(attachedCards(state, host.id)).not.toContain(source);
    expect(attachedCards(state, other.id)).toContain(source);
    expect(controlled(state, HUMAN)).not.toContain(source);
    expect(controlled(state, NARN)).toContain(source);
  });
  delete state.instances[source.id];
  expect(attachedCards(state, other.id)).not.toContain(source);
});
