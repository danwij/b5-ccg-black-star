import { describe, expect, it } from "vitest";
import { catalogMap } from "@b5/card-catalog";
import { HeuristicAgent } from "@b5/engine-kernel";
import { HUMAN, NARN, cards, must, play, startAction } from "./helpers";

function setup() {
  const engine = startAction({ humanThird: "fixture.conflict.diplomacy", declareHuman: true });
  const conflict = engine.state.conflicts.find(conflict => conflict.initiatorSeat === HUMAN)!;
  const supporter = cards(engine.state, HUMAN, "fixture.human.ambassador")[0];
  return { engine, conflict, supporter };
}

describe("public current conflict strength", () => {
  it("updates committed strength without changing stored results or awarding rewards", () => {
    const { engine, conflict, supporter } = setup();
    expect(engine.project(HUMAN).conflicts[0].currentStrength?.support).toBe(0);
    must(play(engine, HUMAN, `support:${supporter.id}:${conflict.id}`));
    const before = engine.snapshot();
    const current = engine.project(HUMAN).conflicts[0].currentStrength!;
    expect(current.support).toBeGreaterThan(0);
    expect(current.opposition).toBe(0);
    expect(conflict.support).toBe(0);
    expect(conflict.won).toBeNull();
    expect(engine.project("spectator").conflicts[0].currentStrength).toEqual(current);
    expect(engine.snapshot()).toEqual(before);
    supporter.neutralized = true;
    expect(engine.project(HUMAN).conflicts[0].currentStrength?.support).toBe(0);
  });

  it("does not let opponent hand identities or deck order change the estimate", () => {
    const { engine } = setup();
    const before = engine.project(HUMAN).conflicts[0].currentStrength;
    const hidden = Object.values(engine.state.instances).find(card => card.ownerSeat === NARN && card.zone === "hand")!;
    hidden.definitionId = "fixture.event.power";
    engine.state.deckOrder[NARN].reverse();
    expect(engine.project(HUMAN).conflicts[0].currentStrength).toEqual(before);
  });

  it("withholds unsupported or concealed estimates rather than exposing hidden effects", () => {
    const { engine, conflict } = setup();
    conflict.faceDown = true;
    expect(engine.project(NARN).conflicts[0].currentStrength).toBeUndefined();
    conflict.faceDown = false; conflict.multiSide = true;
    expect(engine.project(HUMAN).conflicts[0].currentStrength).toBeUndefined();
    conflict.multiSide = false;
    const hidden = Object.values(engine.state.instances).find(card => card.ownerSeat === NARN && card.zone === "hand")!;
    hidden.zone = "support"; hidden.faceDown = true;
    expect(engine.project(HUMAN).conflicts[0].currentStrength).toBeUndefined();
    hidden.definitionId = "fixture.event.power";
    expect(engine.project(HUMAN).conflicts[0].currentStrength).toBeUndefined();
  });

  it("keeps resolution-only doubling distinct from current-phase strength", () => {
    const { engine, conflict, supporter } = setup();
    must(play(engine, HUMAN, `support:${supporter.id}:${conflict.id}`));
    supporter.resolutionDouble = true;
    const current = engine.project(HUMAN).conflicts[0].currentStrength!.support;
    const before = engine.snapshot();
    engine.state.phase = "resolution";
    expect(engine.project(HUMAN).conflicts[0].currentStrength!.support).toBe(2 * current);
    engine.restore(before);
    expect(engine.project(HUMAN).conflicts[0].currentStrength!.support).toBe(current);
  });

  it("the policy stops at the current margin even when stored totals remain zero", async () => {
    const { engine } = setup();
    const view = engine.project(HUMAN);
    const conflict = view.conflicts[0];
    conflict.currentStrength = { basis: "current-phase", support: 5, opposition: 0, requiredMargin: 1 };
    const support = view.pending!.decision!.options.find(option => option.id.startsWith("support:"))!;
    view.pending!.decision!.options = [support, { id: "pass", label: "Pass" }];
    const policy = new HeuristicAgent(catalogMap().values());
    const input = { observation: view, decision: view.pending!.decision, rememberedEvents: [], budget: { maxSteps: 1, deadlineMs: 1000 } };
    expect((await policy.decide(input)).command.args.optionIds).toEqual(["pass"]);
    conflict.currentStrength.bonusMargin = 6;
    expect((await policy.decide(input)).command.args.optionIds).toEqual([support.id]);
    conflict.currentStrength = undefined;
    expect((await policy.decide(input)).command.args.optionIds).toEqual(["pass"]);
  });
});
