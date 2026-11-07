import { describe, expect, it } from "vitest";
import { HUMAN, startAction } from "./helpers";

describe("neutralization query fast path", () => {
  it("settles medical treatment even without normal damage", () => {
    const engine = startAction();
    const ambassador = engine.state.instances[engine.state.factions.find(f => f.seatId === HUMAN)!.ambassadorInstanceId!];
    const card = {...structuredClone(ambassador), id: "recovering-character", medicalTreatment: {generation: ambassador.entryGeneration}, faceDown: true, normalDamage: 0, severeDamage: 2, neutralized: false, zeroed: true};
    engine.state.instances[card.id] = card;
    engine["checkNeutralization"](card);
    expect(card.medicalTreatment).toBeUndefined();
    expect(card.zone).toBe("support");
    expect(card.faceDown).toBe(false);
    expect(card.neutralized).toBe(false);
    expect(card.severeDamage).toBe(2);
  });

  it("still neutralizes positive normal damage at a zero threshold and refreshes after changes", () => {
    const engine = startAction();
    const card = engine.state.instances[engine.state.factions.find(f => f.seatId === HUMAN)!.ambassadorInstanceId!];
    const check = () => {
      const before = engine.snapshot();
      expect(engine["neutralizationThreshold"](card)).toBe(engine["calculateNeutralizationThreshold"](card));
      expect(engine.snapshot()).toEqual(before);
    };
    check(); card.zeroed = true; check();
    card.normalDamage = 0; card.severeDamage = 0;
    engine["checkNeutralization"](card); expect(card.neutralized).toBe(false);
    card.normalDamage = 1;
    engine["checkNeutralization"](card);
    expect(card.neutralized).toBe(true);
    expect(card.normalDamage).toBe(0);
    expect(card.severeDamage).toBe(1);
  });
});
