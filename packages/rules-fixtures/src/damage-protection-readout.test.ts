import {describe,it,expect} from "vitest";
import {drakhSearchSetup,HUMAN,NARN,injectCard,conflictFor,chooseAction,must} from "./drakh-search-five-fixtures";

function setup(){
  const s=drakhSearchSetup("owner:1252");
  const merchant=injectCard(s.engine,NARN,s.catalog.get("owner:165")!,"support");merchant.rotated=true;
  const agenda=injectCard(s.engine,NARN,s.catalog.get("owner:1269")!,"agenda");
  for(let n=0;n<3;n++)injectCard(s.engine,NARN,s.catalog.get("owner:1010")!,"innerCircle");
  const conflict=conflictFor(s.engine,merchant.id,"diplomacy");
  const read=(recipient=HUMAN)=>s.engine.project(recipient).cards.find(card=>card.viewRef===merchant.id)?.damageProtection;
  return {...s,merchant,agenda,conflict,read};
}

describe("recipient-safe attack protection explanations",()=>{
  it("explains the actual Safety in Numbers deduction without changing state",()=>{
    const s=setup(),before=JSON.stringify(s.engine.snapshot());
    expect(s.read()).toMatchObject({resistance:2,conditional:false,sources:[{sourceRef:s.agenda.id,sourceName:"Safety in Numbers",kind:"resistance",amount:2,active:true}]});
    expect(JSON.stringify(s.engine.snapshot())).toBe(before);
    must(chooseAction(s.engine,HUMAN,`attack:${s.subject.id}:${s.merchant.id}:${s.conflict.id}`));
    expect(s.merchant.normalDamage).toBe(1);
    expect(s.engine.state.attackHistory?.at(-1)?.damage).toBe(1);
  });
  it("shows an unmet participation condition with a hollow-shield readout",()=>{
    const s=setup();s.conflict.commitments=[];
    expect(s.read()).toMatchObject({resistance:0,conditional:true,sources:[{sourceName:"Safety in Numbers",amount:2,active:false}]});
  });
  it("does not retain protection from a stale commitment generation",()=>{
    const s=setup();s.conflict.commitments[0].entryGeneration=s.merchant.entryGeneration+1;
    expect(s.read()).toMatchObject({resistance:0,conditional:true});
  });
  it("does not show blanked or hidden opposing agenda sources",()=>{
    const s=setup();s.agenda.suppressed=true;
    expect(s.read()).toBeUndefined();
    s.agenda.suppressed=false;s.agenda.faceDown=true;
    expect(s.read()).toBeUndefined();
    expect(JSON.stringify(s.engine.project(HUMAN).cards.find(card=>card.viewRef===s.agenda.id)??null)).not.toContain("Safety in Numbers");
  });
  it("totals simultaneous resistance sources and names both",()=>{
    const s=setup();injectCard(s.engine,NARN,s.catalog.get("owner:937")!,"support");
    expect(s.read()?.resistance).toBe(3);
    expect(s.read()?.sources.map(source=>source.sourceName)).toEqual(expect.arrayContaining(["Safety in Numbers","Monks"]));
  });
  it("does not reveal concealed Inner Circle inputs through an agenda's numeric total",()=>{
    const s=setup();
    const member=Object.values(s.engine.state.instances).find(card=>card.controllerSeat===NARN && card.zone==="innerCircle" && card.definitionId==="owner:1010")!;
    member.faceDown=true;
    const view=s.read();
    expect(view).toMatchObject({resistance:0,conditional:true});
    expect(view?.sources.find(source=>source.sourceName==="Safety in Numbers")?.amount).toBeUndefined();
  });
  it("keeps conflict-specific resistance conditional when participation contexts differ",()=>{
    const s=setup();s.engine["removeInstance"](s.agenda,"discard");
    const source=injectCard(s.engine,NARN,s.catalog.get("owner:1423")!,"support");source.enhancedFactionSeat=NARN;
    const intrigue=conflictFor(s.engine,s.merchant.id,"intrigue");s.engine.state.conflicts=[s.conflict,intrigue];
    expect(s.read()).toMatchObject({resistance:0,conditional:true,sources:[{sourceName:"Supplement Security",amount:2,condition:"When attacked in intrigue conflicts"}]});
    s.engine.state.conflicts=[intrigue];
    expect(s.read()).toMatchObject({resistance:2,conditional:false});
  });
  it("names Counterintelligence as halving rather than adding a flat resistance",()=>{
    const s=setup();s.engine["removeInstance"](s.agenda,"discard");
    s.merchant.controllerSeat=HUMAN;
    s.conflict.type="intrigue";
    s.conflict.commitments[0].seatId=HUMAN;
    s.conflict.commitments[0].sideSeat=HUMAN;
    const counter=injectCard(s.engine,HUMAN,s.catalog.get("owner:288")!,"support");
    must(chooseAction(s.engine,HUMAN,`activate:${counter.id}`));
    expect(s.read()).toMatchObject({resistance:0,sources:[{sourceName:"Counterintelligence",kind:"half",active:true}]});
  });
  it("rebuilds the same readout after restoring a snapshot",()=>{
    const s=setup(),snapshot=s.engine.snapshot(),first=s.read();s.engine.restore(snapshot);
    expect(s.read()).toEqual(first);
  });
});
