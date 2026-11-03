import { describe, expect, it } from "vitest";
import { OWNER_POOL } from "@b5/card-catalog";
import { getBehavior } from "@b5/card-behaviors";
import { controlled, instancesOf, withProjectionStatCache } from "../../engine-kernel/src/stats";
import { ledFleetIds } from "../../engine-kernel/src/action-lifetime";
import { participationSetup } from "./participation-upgrade-fixtures";
import { injectCard } from "./card-matrix/inject";

describe("board query allocation reductions", () => {
  it("preserves owned/controlled order and fresh result arrays across zone and control changes", () => {
    const {engine} = participationSetup("owner:932"), state = engine.state;
    const [first, second] = Object.values(state.instances);
    state.instances = Object.assign(Object.create({inherited: {...first, id: "inherited"}}), state.instances);
    const check = () => {
      const before = engine.snapshot();
      for (const seat of state.factions) for (const zone of [undefined, "hand", "support", "innerCircle"] as const) {
        const expected = Object.values(state.instances).filter(c => c.ownerSeat === seat.seatId && (!zone || c.zone === zone));
        const owned = instancesOf(state, seat.seatId, zone);
        expect(owned).toEqual(expected); owned.reverse().pop();
        expect(instancesOf(state, seat.seatId, zone)).toEqual(expected);
        const eligible = Object.values(state.instances).filter(c => !c.uncontrolledGlobal && c.controllerSeat === seat.seatId && (!zone || c.zone === zone));
        expect(controlled(state, seat.seatId, zone)).toEqual(eligible);
        if (zone === "hand") expect(engine["hand"](seat.seatId)).toEqual(expected);
      }
      expect(engine.snapshot()).toEqual(before);
    };
    check(); withProjectionStatCache(state, engine["deps"].catalog, check);
    first.zone = "hand"; first.controllerSeat = second.ownerSeat; first.uncontrolledGlobal = true;
    second.ownerSeat = state.factions.at(-1)!.seatId;
    check(); withProjectionStatCache(state, engine["deps"].catalog, check);
  });

  it.each(["hostRotateInfluenceCost", "ledFleetReciprocalAttack"])("preserves %s scan results after relationships and status change", key => {
    const {engine, host, target} = participationSetup("owner:932");
    const definition = OWNER_POOL.find(def => {
      const b = getBehavior(def.behaviorRefsByRuleset[engine.state.manifest.rulesetId]);
      return key === "hostRotateInfluenceCost" ? b?.aftermath?.hostRotateInfluenceCost : b?.character?.ledFleetReciprocalAttack;
    });
    expect(definition).toBeDefined();
    const source = injectCard(engine, host.controllerSeat, definition!, "support");
    source.attachedTo = host.id; source.leaderOf = host.id;
    const check = () => {
      const before = engine.snapshot();
      const all = Object.values(engine.state.instances);
      const cost = all.filter(c => c.attachedTo === host.id && !c.neutralized && ["support", "innerCircle"].includes(c.zone)).reduce((n,c) => n + (engine["behavior"](c)?.aftermath?.hostRotateInfluenceCost ?? 0), 0);
      const permissions = all.filter(c => engine["inPlay"](c) && engine["behavior"](c)?.character?.ledFleetReciprocalAttack && ledFleetIds(engine.state, c).includes(host.id) && !engine["hostTextBlanked"](c)).flatMap(c => [engine["behavior"](c)!.character!.ledFleetReciprocalAttack!]);
      expect(engine["hostRotateInfluenceCost"](host)).toBe(cost);
      expect(engine["ledFleetAttackPermissions"](host)).toEqual(permissions);
      expect(engine.snapshot()).toEqual(before);
    };
    if (key === "hostRotateInfluenceCost") expect(engine["hostRotateInfluenceCost"](host)).toBeGreaterThan(0);
    else expect(engine["ledFleetAttackPermissions"](host).length).toBeGreaterThan(0);
    const both = () => { check(); withProjectionStatCache(engine.state, engine["deps"].catalog, check); };
    both(); source.neutralized = true; both(); source.neutralized = false;
    source.suppressed = true; both(); source.suppressed = false;
    source.attachedTo = target.id; source.leaderOf = target.id; both();
    source.attachedTo = host.id; source.leaderOf = host.id; source.zone = "discard"; both();
  });
});
