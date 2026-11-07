import { describe, expect, it } from "vitest";
import { captureReconstructionContract, assessReconstruction } from "@b5/engine-kernel";
import { HUMAN, NARN, startAction } from "./helpers";

describe("reconstruction contract", () => {
  it("separates private knowledge, unknown cards and unavailable semantics across JSON", () => {
    const engine = startAction(), view = engine.project(HUMAN), captured = captureReconstructionContract(view);
    expect(captured.known.privateHand.map(c => c.ref)).toEqual(view.hand.map(c => c.viewRef));
    expect(captured.known.publicCards.some(c => c.zone === "hand")).toBe(false);
    const roundtrip = JSON.parse(JSON.stringify(captured));
    expect(assessReconstruction(roundtrip, captured.binding)).toEqual(assessReconstruction(captured, captured.binding));
    expect(assessReconstruction(roundtrip, captured.binding).executable).toBe(false);
    roundtrip.known.privateHand[0].marks.destiny = 999;
    expect(view.hand[0].marks.destiny).not.toBe(999);
    const hidden = Object.values(engine.state.instances).find(c => c.ownerSeat === NARN && c.zone === "hand")!;
    hidden.definitionId = "fixture.event.power"; engine.state.deckOrder[NARN].reverse();
    expect(captureReconstructionContract(engine.project(HUMAN))).toEqual(captured);
  });
  it.each(["recipient", "manifestHash", "version", "decisionId"] as const)("rejects mismatched %s", key => {
    const contract = captureReconstructionContract(startAction().project(HUMAN));
    const expected = { ...contract.binding, [key]: key === "version" ? contract.binding.version + 1 : "different" };
    expect(assessReconstruction(contract, expected).reasons).toContain(`Reconstruction binding mismatch: ${key}.`);
  });
  it("never treats missing or forged evidence as complete", () => {
    const contract = captureReconstructionContract(startAction().project(HUMAN));
    const altered = JSON.parse(JSON.stringify(contract));
    delete altered.fidelity["action-lifetimes"];
    altered.fidelity["pending-continuation"] = { status: "complete", data: [] };
    const result = assessReconstruction(altered, contract.binding);
    expect(result.executable).toBe(false);
    expect(result.reasons).toContain("Unrecognized reconstruction evidence: action-lifetimes.");
    expect(result.reasons).toContain("Unrecognized reconstruction evidence: pending-continuation.");
  });
});
