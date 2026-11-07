import {describe, expect, it} from "vitest";
import {getBehavior} from "@b5/card-behaviors";
import {diplomaticRatingBonusFor} from "../../engine-kernel/src/stats";
import {startAction, HUMAN, NARN} from "./helpers";

describe("diplomatic rating query scope", () => {
  it("matches sequential unscoped reconciliation as treaty sources change", () => {
    const engine = startAction(), state = engine.state, catalog = engine["deps"].catalog;
    const host = Object.values(state.instances).find(card => card.zone === "innerCircle")!;
    const definition = [...catalog.values()].find(d => getBehavior(d.behaviorRefsByRuleset[state.manifest.rulesetId])?.enhancement?.suspendAllFreeTrade)!;
    expect(definition).toBeDefined();
    const source = {...structuredClone(host), id: "rating-query-source", definitionId: definition.id, zone: "hand" as typeof host.zone};
    state.instances[source.id] = source;
    state.relations.push({id: "trade-a", kind: "free-trade", parties: [HUMAN,NARN], ratingBonus: 2});
    const check = () => {
      const before = engine.snapshot();
      for (const seat of engine.state.factions) {
        const desired = diplomaticRatingBonusFor(engine.state, seat, catalog), prior = seat.diplomaticRatingBonus ?? 0;
        if (desired !== prior) {
          seat.influenceRating = Math.max(seat.eliminated ? 0 : 3, seat.influenceRating + desired - prior);
          if (desired) seat.diplomaticRatingBonus = desired; else delete seat.diplomaticRatingBonus;
        }
      }
      const expected = engine.snapshot();
      engine.restore(before); engine["reconcileDiplomaticRatings"]();
      expect(engine.snapshot()).toEqual(expected);
    };
    check(); engine.state.instances[source.id].zone = "support"; check();
    engine.state.instances[source.id].suppressed = true; check();
    engine.state.instances[source.id].suppressed = false; engine.state.instances[source.id].zone = "discard"; check();
    engine.state.relations = []; check();
  });
});
