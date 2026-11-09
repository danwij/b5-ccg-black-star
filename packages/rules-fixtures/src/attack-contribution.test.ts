import { describe, expect, it } from "vitest";
import { currentAbility } from "@b5/engine-kernel";
import { HUMAN, NARN, cards, must, play, startAction } from "./helpers";
import { injectCard } from "./card-matrix/inject";

// R1 pp. 20–21: support/opposition supply strength; attacking only joins participation.
describe("attack participation supplies no conflict strength", () => {
  it("counts a fleet leader through the fleet rather than a second contribution", () => {
    const engine = startAction({ humanThird: "fixture.conflict.military", declareHuman: true });
    const conflict = engine.state.conflicts[0], catalog = engine["deps"].catalog;
    const leader = cards(engine.state, HUMAN, "fixture.human.ambassador")[0];
    leader.printedDelta.leadership = 4;
    const fleet = injectCard(engine, HUMAN, catalog.get("fixture.human.cruiser")!, "support");
    engine["promptAction"](false);
    must(play(engine, HUMAN, `lead:${leader.id}:${fleet.id}`));
    must(play(engine, NARN, "pass"));
    must(play(engine, HUMAN, `support:${fleet.id}:${conflict.id}`));
    const expected = currentAbility(engine.state, fleet, catalog.get(fleet.definitionId)!, "military", catalog);
    expect(engine.project(HUMAN).conflicts[0].briefing!.participants.find(e => e.role === "leader")?.amount).toBe(0);
    expect(engine.project(HUMAN).conflicts[0].currentStrength!.support).toBe(expected);
    conflict.multiSide = true;
    engine.state.phase = "resolution";
    engine["scoreConflict"](conflict);
    expect(conflict.sides[HUMAN]).toBe(expected);
  });
  it.each([HUMAN, NARN])("excludes a surviving attacker from %s's strength and briefing", attackerSeat => {
    const engine = startAction({ humanThird: "fixture.conflict.diplomacy", declareHuman: true });
    const conflict = engine.state.conflicts[0];
    const targetSeat = attackerSeat === HUMAN ? NARN : HUMAN;
    const attacker = cards(engine.state, attackerSeat, attackerSeat === HUMAN ? "fixture.human.ambassador" : "fixture.narn.ambassador")[0];
    const target = cards(engine.state, targetSeat, targetSeat === HUMAN ? "fixture.human.ambassador" : "fixture.narn.ambassador")[0];
    attacker.printedDelta.diplomacy = 5;
    attacker.printedDelta.leadership = target.printedDelta.leadership = 30;
    if (attackerSeat === HUMAN) must(play(engine, HUMAN, "pass"));
    must(play(engine, targetSeat, `${targetSeat === HUMAN ? "support" : "oppose"}:${target.id}:${conflict.id}`));
    const attack = `attack:${attacker.id}:${target.id}:${conflict.id}`;
    expect(engine.state.pending!.options.some(o => o.id === attack)).toBe(true);
    must(play(engine, attackerSeat, attack));
    expect(attacker.neutralized).toBe(false);
    expect(currentAbility(engine.state, attacker, engine["deps"].catalog.get(attacker.definitionId)!, "diplomacy", engine["deps"].catalog)).toBeGreaterThan(0);
    expect(conflict.commitments.find(e => e.instanceId === attacker.id)?.role).toBe("attack");
    const remaining = currentAbility(engine.state, target, engine["deps"].catalog.get(target.definitionId)!, "diplomacy", engine["deps"].catalog);
    const expected = { support: targetSeat === HUMAN ? remaining : 0, opposition: targetSeat === NARN ? remaining : 0 };
    for (const seat of [HUMAN, NARN, "spectator"]) {
      const view = engine.project(seat).conflicts[0];
      expect(view.currentStrength).toMatchObject(expected);
      expect(view.briefing!.participants.find(e => e.role === "attack")?.amount).toBe(0);
    }
    const snapshot = engine.snapshot();
    engine.restore(snapshot);
    expect(engine.project(HUMAN).conflicts[0].currentStrength).toMatchObject(expected);
    engine.state.phase = "resolution";
    engine["scoreConflict"](engine.state.conflicts[0]);
    expect(engine.state.conflicts[0]).toMatchObject({ ...expected, won: expected.support > expected.opposition });
    const multi = engine.state.conflicts[0];
    multi.multiSide = true;
    multi.commitments.find(e => e.instanceId === target.id)!.role = "support";
    engine["scoreConflict"](multi);
    expect(multi.sides[attackerSeat] ?? 0).toBe(0);
    expect(multi.sides[targetSeat]).toBe(remaining);
  });
});
