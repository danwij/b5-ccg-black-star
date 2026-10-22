import {describe,it,expect} from "vitest";
import {catalogMap} from "@b5/card-catalog";
import {Engine} from "@b5/engine-kernel";
import {prepareDiscardRecovery,validateDiscardRecovery,type DiscardRecoveryQuery} from "../../engine-kernel/src/discard-recovery";
import {startAction,HUMAN,NARN} from "./helpers";
import {injectCard} from "./card-matrix/inject";

function setup() {
  const engine=startAction(),catalog=catalogMap();
  const older=injectCard(engine,HUMAN,catalog.get("fixture.human.diplomat")!,"discard");
  const newer=injectCard(engine,HUMAN,catalog.get("fixture.human.diplomat")!,"discard");
  const top=injectCard(engine,HUMAN,catalog.get("fixture.event.gain-one")!,"discard");
  return {engine,catalog,older,newer,top};
}
const topCharacter:DiscardRecoveryQuery={selection:"top",types:["character"]};
const firstCharacter:DiscardRecoveryQuery={selection:"first-matching",types:["character"]};

describe("discard recovery selection receipts / R1 Discarding and Owner",()=>{
  it("does not turn a failed top-card type condition into a search",()=>{
    const s=setup();expect(prepareDiscardRecovery(s.engine.state,HUMAN,topCharacter,s.catalog)).toBeUndefined();
    expect(prepareDiscardRecovery(s.engine.state,HUMAN,firstCharacter,s.catalog)?.instanceId).toBe(s.newer.id);
  });
  it("selects the first matching card, not the oldest match",()=>{
    const s=setup(),plan=prepareDiscardRecovery(s.engine.state,HUMAN,firstCharacter,s.catalog)!;
    expect(plan.instanceId).toBe(s.newer.id);expect(validateDiscardRecovery(s.engine.state,plan,s.catalog)).toBe(s.newer);
  });
  it("combines exact name and type predicates",()=>{
    const s=setup(),name=s.catalog.get(s.newer.definitionId)!.name;
    expect(prepareDiscardRecovery(s.engine.state,HUMAN,{selection:"first-matching",types:["character"],names:[name]},s.catalog)?.instanceId).toBe(s.newer.id);
    expect(prepareDiscardRecovery(s.engine.state,HUMAN,{selection:"first-matching",types:["event"],names:[name]},s.catalog)).toBeUndefined();
  });
  it("retains original ownership despite a former foreign controller",()=>{
    const s=setup();s.newer.controllerSeat=NARN;const plan=prepareDiscardRecovery(s.engine.state,HUMAN,firstCharacter,s.catalog)!;
    expect(plan.ownerSeat).toBe(HUMAN);expect(prepareDiscardRecovery(s.engine.state,NARN,firstCharacter,s.catalog)).toBeUndefined();
  });
  for(const mutation of ["generation","zone","owner","definition","new-match"])it(`rejects a changed ${mutation} before any hand move`,()=>{
    const s=setup(),plan=prepareDiscardRecovery(s.engine.state,HUMAN,firstCharacter,s.catalog)!;
    if(mutation==="generation")s.newer.entryGeneration++;
    if(mutation==="zone")s.engine["moveZone"](s.newer,"hand");
    if(mutation==="owner")s.newer.ownerSeat=NARN;
    if(mutation==="definition")s.newer.definitionId=s.top.definitionId;
    if(mutation==="new-match")injectCard(s.engine,HUMAN,s.catalog.get("fixture.human.diplomat")!,"discard");
    const before=JSON.stringify(s.engine.state);expect(()=>validateDiscardRecovery(s.engine.state,plan,s.catalog)).toThrow();expect(JSON.stringify(s.engine.state)).toBe(before);
  });
  it("allows a new nonmatching top card above a still-first matching character",()=>{
    const s=setup(),plan=prepareDiscardRecovery(s.engine.state,HUMAN,firstCharacter,s.catalog)!;
    injectCard(s.engine,HUMAN,s.catalog.get("fixture.event.gain-one")!,"discard");
    expect(validateDiscardRecovery(s.engine.state,plan,s.catalog)).toBe(s.newer);
  });
  it("rejects a new actual top even when it has the same eligible type",()=>{
    const s=setup(),query:DiscardRecoveryQuery={selection:"top",types:["event"]},plan=prepareDiscardRecovery(s.engine.state,HUMAN,query,s.catalog)!;
    injectCard(s.engine,HUMAN,s.catalog.get("fixture.event.gain-one")!,"discard");expect(()=>validateDiscardRecovery(s.engine.state,plan,s.catalog)).toThrow(/changed/);
  });
  it("fails closed for unavailable legacy chronology",()=>{
    const s=setup();s.engine.state.discardOrder={};s.engine.state.discardUnknown={[HUMAN]:[s.top.id,s.newer.id,s.older.id]};
    expect(()=>prepareDiscardRecovery(s.engine.state,HUMAN,firstCharacter,s.catalog)).toThrow(/history/);
  });
  it("does not retain caller-owned filter arrays",()=>{
    const s=setup(),types:Array<"character"|"event">=["character"],query:DiscardRecoveryQuery={selection:"first-matching",types};
    const plan=prepareDiscardRecovery(s.engine.state,HUMAN,query,s.catalog)!;types[0]="event";expect(plan.query.types).toEqual(["character"]);
  });
  it("serializes selection receipts through a fresh Engine without changing any zone",()=>{
    const s=setup(),plan=JSON.parse(JSON.stringify(prepareDiscardRecovery(s.engine.state,HUMAN,firstCharacter,s.catalog)));
    const saved=JSON.parse(JSON.stringify(s.engine.snapshot())),clone=new Engine(saved.matchId,saved.manifest,[],1,s.engine["deps"],saved);
    const before=JSON.stringify(clone.state);expect(validateDiscardRecovery(clone.state,plan,s.catalog).id).toBe(s.newer.id);expect(JSON.stringify(clone.state)).toBe(before);
  });
  it("rejects an empty filter rather than broadening it",()=>{const s=setup();expect(()=>prepareDiscardRecovery(s.engine.state,HUMAN,{selection:"top",types:[]},s.catalog)).toThrow(/empty/);});
  it("does not recover from an empty pile",()=>{const s=setup();expect(prepareDiscardRecovery(s.engine.state,NARN,firstCharacter,s.catalog)).toBeUndefined();});
});
