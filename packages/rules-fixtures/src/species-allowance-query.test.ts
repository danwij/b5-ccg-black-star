import {describe, expect, it} from "vitest";
import {HUMAN, NARN, startAction} from "./helpers";
import {controlled,effectiveLoyalties} from "../../engine-kernel/src/stats";
import {injectCard} from "./card-matrix/inject";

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
      const expected = engine["nonAlignedSpecies"]().filter(species => controlled(state, source.controllerSeat, "innerCircle").some(card => engine["def"](card).primaryType === "character" && engine["loyalTo"](card,"Non-Aligned") && engine["isSpeciesMember"](card, species))).length;
      expect(engine["speciesAllowance"](source)).toBe(expected);
      expect(engine.snapshot()).toEqual(before);
    };
    expect(engine["isSpeciesMember"](member, "Vree")).toBe(false);
    expect(engine["isSpeciesMember"](member, "Brakiri")).toBe(true);
    check(); member.suppressed = true; check();
    member.loyaltyRace = "Narn"; expect(engine["isSpeciesMember"](member,"Drazi")).toBe(true); expect(engine["speciesAllowance"](source)).toBe(0); check(); member.loyaltyRace = "Non-Aligned"; expect(engine["speciesAllowance"](source)).toBe(3); check();
    member.controllerSeat = NARN; check(); member.controllerSeat = HUMAN; member.zone = "support"; check();
  });
});

it("retains Pak species identity while its four non-League loyalties exclude Fulcrum allowance",()=>{
 const engine=startAction(),catalog=engine["deps"].catalog,source=engine.state.instances[engine.state.factions.find(f=>f.seatId===HUMAN)!.ambassadorInstanceId!],definition=catalog.get("owner:1026")!;
 expect(definition).toBeDefined();const host=injectCard(engine,HUMAN,definition,"innerCircle");expect(engine["isSpeciesMember"](host,"Pak'ma'ra")).toBe(true);expect(engine["speciesAllowance"](source)).toBe(1);
 const enhancement=injectCard(engine,HUMAN,catalog.get("owner:1688")!,"support");enhancement.attachedTo=host.id;
 expect(effectiveLoyalties(host,definition,engine.state,catalog)).toEqual(["Centauri","Human","Minbari","Narn"]);expect(engine["isSpeciesMember"](host,"Pak'ma'ra")).toBe(true);expect(engine["speciesAllowance"](source)).toBe(0);
 engine["removeInstance"](enhancement,"discard");expect(engine["isSpeciesMember"](host,"Pak'ma'ra")).toBe(true);expect(engine["speciesAllowance"](source)).toBe(1);
});
