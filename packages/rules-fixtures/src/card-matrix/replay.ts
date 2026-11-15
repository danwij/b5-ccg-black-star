import { expect } from "vitest";
import type { CardDefinition } from "@b5/rules-api";
import { HUMAN, NARN, startAction } from "../helpers";
import { injectCard } from "./inject";
import { auditChoice, auditMenu } from "../audit-protection-fixtures";

/** Supplement the subject's mechanism fixture with actual same-engine command replay. */
export function probeCommandReplay(definition: CardDefinition) {
  const engine = startAction();
  const subject = injectCard(engine, HUMAN, definition, "hand");
  auditMenu(engine);
  const before = engine.snapshot();
  const run = () => {
    expect(engine.state.pending!.options.some(o => o.id === "pass")).toBe(true);
    const result = auditChoice(engine, "pass");
    expect(result.ok, result.error?.message).toBe(true);
    expect(engine.state.version).toBeGreaterThan(before.version);
    expect(engine.state.pending?.chooserSeat).toBe(NARN);
    expect(engine.state.passMarks).toContain(HUMAN);
    expect(engine.state.instances[subject.id].zone).toBe("hand");
    for (const seat of engine.state.factions) {
      expect(seat.influenceRating).toBeGreaterThanOrEqual(0);
      expect(seat.appliedInfluence).toBeGreaterThanOrEqual(0);
    }
    for (const card of Object.values(engine.state.instances)) {
      expect(engine.state.factions.some(f => f.seatId === card.ownerSeat)).toBe(true);
      expect(card.normalDamage).toBeGreaterThanOrEqual(0);
      expect(card.severeDamage).toBeGreaterThanOrEqual(0);
    }
    return { state: engine.snapshot(), human: engine.project(HUMAN), other: engine.project(NARN) };
  };
  const after = run();
  expect(after.state).not.toEqual(before);
  engine.restore(before);
  expect(engine.snapshot()).toEqual(before);
  expect(run()).toEqual(after);
}
