import { describe, expect, it } from "vitest";
import { createPlanningContext } from "@b5/engine-kernel";
import { HUMAN, NARN, startAction } from "./helpers";

describe("public planning boundary", () => {
  it("is invariant under unseen hands and deck order and cannot mutate the observation", () => {
    const engine = startAction(), view = engine.project(HUMAN), budget = { maxSteps: 20, deadlineMs: 1000 };
    const before = createPlanningContext(view, budget);
    const hidden = Object.values(engine.state.instances).find(c => c.ownerSeat === NARN && c.zone === "hand")!;
    hidden.definitionId = "fixture.event.power"; engine.state.deckOrder[NARN].reverse();
    expect(createPlanningContext(engine.project(HUMAN), budget)).toEqual(before);
    before.cards[0].marks.destiny = 999;
    expect(view.cards[0].marks.destiny).not.toBe(999);
    expect(before.engineRollout.supported).toBe(false);
  });
  it("bounds expansions, rejects foreign decisions and excludes concealed identities", () => {
    const view = startAction().project(HUMAN);
    view.cards[0].hidden = true;
    const context = createPlanningContext(view, { maxSteps: 10000, deadlineMs: 1000 });
    expect(context.maxExpansions).toBe(256);
    expect(context.cards.some(c => c.ref === view.cards[0].viewRef)).toBe(false);
    view.pending!.decision!.chooserSeat = NARN;
    expect(() => createPlanningContext(view, { maxSteps: 1, deadlineMs: 1000 })).toThrow("authorized");
  });
});
