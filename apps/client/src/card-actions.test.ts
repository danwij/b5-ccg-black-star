import { describe, it, expect } from "vitest";
import type { SeatObservation } from "@b5/rules-api";
import { legalCardActions, cardTargetOption, targetedCardActions, groupedCardActions, cardActionTargets } from "./card-actions";

function observation(): SeatObservation {
  const options = ["build:c1", "activate:c1", "heal:c10", "attack:c1:enemy:conflict", "lead:c1:fleet"]
    .map(id => ({ id, label: id, explanation: id }));
  return { recipient: "you", cards: [{ viewRef: "enemy" }, { viewRef: "fleet" }], legalActions: options,
    pending: { decision: { chooserSeat: "you", kind: "action", options } } } as unknown as SeatObservation;
}
describe("contextual card actions", () => {
  it("groups target combinations while preserving every command, cost and attack variant", () => {
    const input = observation();
    input.legalActions.push({id:"attack:c1:enemy:special",label:"Special attack (apply 3 influence)",explanation:"Cost 3"});
    const groups = groupedCardActions(input, "c1");
    const attack = groups.find(group => group.label === "Attack")!;
    expect(attack.actions.map(action => action.id)).toEqual(["attack:c1:enemy:conflict", "attack:c1:enemy:special"]);
    expect(attack.actions[1].label).toContain("3 influence");
    expect(groups.flatMap(group => group.actions).sort((a,b)=>a.id.localeCompare(b.id)))
      .toEqual(legalCardActions(input, "c1").sort((a,b)=>a.id.localeCompare(b.id)));
    const targets = cardActionTargets(input, "c1", attack.actions);
    input.pending!.decision!.kind = "target";
    input.pending!.decision!.options = targets;
    expect(cardTargetOption(input, "enemy")).toBeUndefined(); // No implicit choice between variants.
    expect(targets.map(option => option.id)).toEqual(attack.actions.map(action => action.id));
  });
  it("keeps public previews and uses conflict tokens for support without exposing hidden targets", () => {
    const input = observation();
    const action = {id:"support:c1:conflict",label:"Support conflict",explanation:""};
    input.conflicts = [{id:"conflict",status:"initiated",tokenCard:{viewRef:"token"}}] as SeatObservation["conflicts"];
    input.pending!.decision!.options = [{...action,conflictId:"conflict"}];
    const targets = cardActionTargets(input, "c1", [action]);
    expect(targets[0]).toMatchObject({id:action.id,conflictId:"conflict",targetRefs:["token"]});
    input.pending!.decision!.kind = "target";
    input.pending!.decision!.options = targets;
    expect(cardTargetOption(input,"token")).toBe(action.id);
    const otherSide = {...action,id:`${action.id}:other`,label:"Support the other side"};
    input.legalActions = [action,otherSide];
    input.pending!.decision!.options.push({...targets[0],id:otherSide.id,label:otherSide.label});
    expect(cardTargetOption(input,"token")).toBeUndefined();
    expect(legalCardActions(input,"token").map(action=>action.id)).toEqual([action.id,otherSide.id]);
    input.cards[0].hidden = true;
    expect(cardActionTargets(input,"c1",[{id:"attack:c1:enemy:conflict",label:"Attack",explanation:""}])).toEqual([]);
  });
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
