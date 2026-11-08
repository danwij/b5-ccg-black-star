import { describe, it, expect } from "vitest";
import type { SeatObservation } from "@b5/rules-api";
import { legalCardActions, cardTargetOption, targetedCardActions } from "./card-actions";

function observation(): SeatObservation {
  const options = ["build:c1", "activate:c1", "heal:c10", "attack:c1:enemy:conflict", "lead:c1:fleet"]
    .map(id => ({ id, label: id, explanation: id }));
  return { recipient: "you", cards: [{ viewRef: "enemy" }, { viewRef: "fleet" }], legalActions: options,
    pending: { decision: { chooserSeat: "you", kind: "action", options } } } as unknown as SeatObservation;
}
describe("contextual card actions", () => {
  it("maps a generated token only to an offered conflict choice", () => {
    const input = observation();
    input.conflicts = [{id: "pawn", status: "initiated", tokenCard: {viewRef: "conflict-token:pawn"}}] as SeatObservation["conflicts"];
    input.pending!.decision!.options = [{id: "pawn", label: "Pawn conflict"}];
    expect(cardTargetOption(input, "conflict-token:pawn")).toBe("pawn");
    input.pending!.decision!.options = [{id: "enemy", label: "Character target"}];
    expect(cardTargetOption(input, "conflict-token:pawn")).toBeUndefined();
    input.pending!.decision!.options = [{id: "pawn", label: "Pawn conflict"}];
    input.conflicts[0]!.status = "resolved";
    expect(cardTargetOption(input, "conflict-token:pawn")).toBeUndefined();
  });
  it("shows all offered actions for the exact card without invoking one on click", () => {
    const input = observation();
    expect(legalCardActions(input, "c1").map(action => action.id)).toEqual(["build:c1", "activate:c1", "attack:c1:enemy:conflict", "lead:c1:fleet"]);
    expect(cardTargetOption(input, "c1")).toBeUndefined();
  });
  it("selects only current offered targets and never another player's decision", () => {
    const input = observation();
    input.pending!.decision!.options = [{ id: "enemy", label: "Enemy" }];
    expect(cardTargetOption(input, "enemy")).toBe("enemy");
    expect(cardTargetOption(input, "fleet")).toBeUndefined();
    input.pending!.decision!.chooserSeat = "other";
    expect(cardTargetOption(input, "enemy")).toBeUndefined();
  });
  it("allows attack target selection without inventing or silently choosing an action", () => {
    const input = observation();
    const options = targetedCardActions(input, "c1", "attack");
    expect(options[0]?.targetRefs).toEqual(["enemy"]);
    input.pending!.decision!.kind = "target";
    input.pending!.decision!.options = options;
    expect(cardTargetOption(input, "enemy")).toBe("attack:c1:enemy:conflict");
    input.pending!.decision!.options.push({ ...options[0]!, id: "attack:c1:enemy:second-conflict" });
    expect(cardTargetOption(input, "enemy")).toBeUndefined();
  });
});

describe("hand discard targeting",()=>{
 it.each(["discard","hand-discard"] as const)("selects only offered %s choices by tapping their card",kind=>{
  const input=observation();input.pending!.decision!.kind=kind;
  input.pending!.decision!.options=[{id:"discard:c1",label:"Discard card"}];
  expect(cardTargetOption(input,"c1")).toBe("discard:c1");
  expect(cardTargetOption(input,"c10")).toBeUndefined();
  input.pending!.decision!.chooserSeat="other";
  expect(cardTargetOption(input,"c1")).toBeUndefined();
 });
});
