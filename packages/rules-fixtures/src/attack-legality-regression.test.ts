import { describe, expect, it } from "vitest";
import { currentAbility } from "@b5/engine-kernel";
import { HUMAN, NARN, cards, must, play, startAction } from "./helpers";

function setup() {
  const engine = startAction({ humanThird: "fixture.conflict.diplomacy", declareHuman: true });
  const conflict = engine.state.conflicts[0];
  const attacker = cards(engine.state, HUMAN, "fixture.human.ambassador")[0];
  const target = cards(engine.state, NARN, "fixture.narn.ambassador")[0];
  attacker.printedDelta.diplomacy = 5;
  attacker.printedDelta.leadership = target.printedDelta.leadership = 30;
  must(play(engine, HUMAN, "pass"));
  must(play(engine, NARN, `oppose:${target.id}:${conflict.id}`));
  const attack = `attack:${attacker.id}:${target.id}:${conflict.id}`;
  expect(engine.state.pending!.options.some(o => o.id === attack)).toBe(true);
  return { engine, conflict, attacker, target, attack };
}

// R1 p. 21: target eligibility, matching nonzero ability and simultaneous damage.
describe("ordinary attack rules audit", () => {
  it.each(["nonparticipant", "leader only", "own faction", "neutralized target", "rotated attacker", "neutralized this turn", "zero matching ability", "canceled conflict"])("rejects %s in both refreshed options and a stale command", reason => {
    const s = setup(), { engine, conflict, attacker, target, attack } = s;
    const pending = structuredClone(engine.state.pending);
    if (reason === "nonparticipant") conflict.commitments = [];
    if (reason === "leader only") conflict.commitments[0].role = "leader";
    if (reason === "own faction") target.controllerSeat = HUMAN;
    if (reason === "neutralized target") target.neutralized = true;
    if (reason === "rotated attacker") attacker.rotated = true;
    if (reason === "neutralized this turn") attacker.neutralizedAtTurn = engine.state.turn;
    if (reason === "zero matching ability") attacker.printedDelta.diplomacy = -(engine["deps"].catalog.get(attacker.definitionId)!.printedAbilities.diplomacy ?? 0);
    if (reason === "canceled conflict") conflict.status = "canceled";
    engine["promptAction"](false);
    expect(engine.state.pending!.options.some(o => o.id === attack)).toBe(false);
    engine.state.pending = pending;
    const { receipts: beforeReceipts, ...before } = engine.snapshot();
    expect(play(engine, HUMAN, attack).ok).toBe(false);
    // Rejected commands retain their idempotency receipt, without changing gameplay.
    const { receipts: afterReceipts, ...after } = engine.snapshot();
    expect(Object.keys(afterReceipts)).toHaveLength(Object.keys(beforeReceipts).length + 1);
    expect(after).toEqual(before);
  });

  it.each([0, 2])("uses pre-exchange abilities and adds two damage per Strife mark (%s marks)", marks => {
    const { engine, attacker, target, attack } = setup();
    attacker.marks.strife = marks;
    const catalog = engine["deps"].catalog;
    const outgoing = currentAbility(engine.state, attacker, catalog.get(attacker.definitionId)!, "diplomacy", catalog);
    const returned = currentAbility(engine.state, target, catalog.get(target.definitionId)!, "diplomacy", catalog);
    must(play(engine, HUMAN, attack));
    expect(target.normalDamage).toBe(outgoing + 2 * marks);
    expect(attacker.normalDamage).toBe(returned);
    expect(attacker.rotated).toBe(true);
    expect(engine.state.attackHistory!.at(-1)).toMatchObject({ completed: true, sourceAbility: "diplomacy", asAbility: "diplomacy" });
  });
});
