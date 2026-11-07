import {describe, expect, it} from "vitest";
import {HUMAN, NARN, startAction} from "./helpers";
import {controlled} from "../../engine-kernel/src/stats";

describe("species allowance aggregation", () => {
  it("matches individual species checks across loyalty, traits, control and zone changes", () => {
    const engine = startAction(), state = engine.state;
    const source = state.instances[state.factions.find(f => f.seatId === HUMAN)!.ambassadorInstanceId!];
    const original = engine["def"](source), definition = {...original, id: "allowance-species", name: "Brakiri Visitor", printedRace: "Non-Aligned", species: ["Drazi"], boldTraits: ["Gaim", "NotVree"]};
    engine["deps"].catalog.set(definition.id, definition);
    const member = {...structuredClone(source), id: "allowance-member", definitionId: definition.id};
    state.instances[member.id] = member;
    const check = () => {
      const before = engine.snapshot();
      const expected = engine["nonAlignedSpecies"]().filter(species => controlled(state, source.controllerSeat, "innerCircle").some(card => engine["def"](card).primaryType === "character" && engine["isSpeciesMember"](card, species))).length;
      expect(engine["speciesAllowance"](source)).toBe(expected);
      expect(engine.snapshot()).toEqual(before);
    };
    expect(engine["isSpeciesMember"](member, "Vree")).toBe(false);
    expect(engine["isSpeciesMember"](member, "Brakiri")).toBe(true);
    check(); member.suppressed = true; check();
    member.loyaltyRace = "Narn"; check(); member.loyaltyRace = "Non-Aligned"; check();
    member.controllerSeat = NARN; check(); member.controllerSeat = HUMAN; member.zone = "support"; check();
  });
});
