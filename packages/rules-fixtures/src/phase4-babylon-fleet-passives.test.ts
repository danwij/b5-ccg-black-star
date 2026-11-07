import {describe,it,expect} from "vitest";
import {conflictFor} from "./passive-wave-fixtures";
import {Engine} from "@b5/engine-kernel";
import {currentAbility} from "../../engine-kernel/src/stats";
import {isaPolicySetup,HUMAN,NARN,injectCard,must,play} from "./isa-policy-card-fixtures";
function setup(behavior:string){
 const s=isaPolicySetup("owner:1505");
 const definition={...s.catalog.get("fixture.human.cruiser")!,id:"fixture.babylon-passive",identityKey:"fixture.babylon-passive",behaviorRefsByRuleset:{"published-original-v1":behavior}};
 s.catalog.set(definition.id,definition);const fleet=injectCard(s.engine,HUMAN,definition,"support");
 return {...s,definition,fleet};
}
describe("Babylon fleet passive foundations",()=>{
 it("leaves a successful Forced Impairment result intact without creating an enhancement / R2:p123:e11",()=>{
  const s=setup("fixture.fleet.unenhanceable"),conflict=conflictFor(s.engine,s.fleet.id,"military");conflict.targetCardId=s.fleet.id;conflict.status="resolved";conflict.won=true;
  s.engine["applyOps"](HUMAN,s.subject,[{op:"attachSelfAsEnhancementOnConflictTarget"}],[]);expect(conflict.won).toBe(true);expect(s.subject.attachedTo).toBeNull();
  s.fleet.suppressed=true;s.engine["applyOps"](HUMAN,s.subject,[{op:"attachSelfAsEnhancementOnConflictTarget"}],[]);expect(s.subject.attachedTo).toBe(s.fleet.id);
 });

 it("rejects direct enhancement attachment but permits it while the prohibition is blanked",()=>{
  const s=setup("fixture.fleet.unenhanceable"),definition={...s.definition,id:"fixture.direct-enhancement",primaryType:"enhancement" as const,behaviorRefsByRuleset:{"published-original-v1":"enhancement.repeating-lasers"}};s.catalog.set(definition.id,definition);const enhancement=injectCard(s.engine,HUMAN,definition,"hand");
  expect(s.engine["enhancementAttachmentLegal"](enhancement,s.fleet)).toBe(false);s.fleet.suppressed=true;expect(s.engine["enhancementAttachmentLegal"](enhancement,s.fleet)).toBe(true);
 });

 it("requires a nonmember controller to choose a recipient without changing ownership, across a snapshot",()=>{
  const s=setup("fixture.fleet.isa-custody"),third="third";s.engine.state.factions.push({...structuredClone(s.other),seatId:third});s.engine.state.isa.members=[NARN,third];
  const prior=structuredClone(s.engine.state.pending);expect(s.engine["promptRangersTransfer"]()).toBe(true);expect(s.engine.state.pending?.chooserSeat).toBe(HUMAN);expect(s.engine.state.pending?.options.map(o=>o.id)).toEqual([NARN,third]);
  const restored=new Engine(s.engine.state.matchId,s.engine.state.manifest,[],1,{catalog:s.catalog},s.engine.snapshot());must(play(restored,HUMAN,NARN));const fleet=restored.state.instances[s.fleet.id];expect(fleet.controllerSeat).toBe(NARN);expect(fleet.ownerSeat).toBe(HUMAN);expect(fleet.zone).toBe("support");expect(restored.state.isaFleetTransfer).toBeUndefined();expect(prior).not.toBeUndefined();
 });
 it("discards a fleet with its own custody clause when no ISA recipient exists",()=>{
  const s=setup("fixture.fleet.isa-custody");s.engine.state.isa.exists=false;expect(s.engine["promptRangersTransfer"]()).toBe(true);expect(s.fleet.zone).toBe("discard");expect(s.fleet.ownerSeat).toBe(HUMAN);
 });
 it("does not discard for The Rangers alone, or enforce a blanked custody clause",()=>{
  const s=setup("fixture.fleet.isa-custody");s.engine["enterPlay"](s.subject,"support",HUMAN,"sponsor");s.engine.state.isa.exists=false;s.fleet.suppressed=true;expect(s.engine["promptRangersTransfer"]()).toBe(false);expect(s.fleet.zone).toBe("support");
 });
 it("does not transfer a member-controlled fleet or offer a departed recipient",()=>{
  const s=setup("fixture.fleet.isa-custody");expect(s.engine["promptRangersTransfer"]()).toBe(false);s.engine.state.isa.members=[NARN];expect(s.engine["promptRangersTransfer"]()).toBe(true);s.engine.state.isa.members=[];expect(play(s.engine,HUMAN,NARN).ok).toBe(false);expect(s.engine.state.instances[s.fleet.id].controllerSeat).toBe(HUMAN);
 });

 it("adds the marked-leader bonus once and follows current marks and leadership",()=>{
  const s=setup("fixture.fleet.marked-leadership"),value=()=>currentAbility(s.engine.state,s.fleet,s.definition,"military",s.catalog);
  const baseline=value();s.host.leaderOf=s.fleet.id;const led=value();expect(led).toBeGreaterThanOrEqual(baseline);
  s.host.marks.destiny=1;expect(value()).toBe(led+3);s.host.marks.destiny=2;expect(value()).toBe(led+3);
  s.host.marks.destiny=0;expect(value()).toBe(led);s.host.marks.destiny=1;s.host.leaderOf=null;expect(value()).toBe(baseline);
 });
 it("removes the marked-leader bonus on neutralization, departure and text blanking",()=>{
  const s=setup("fixture.fleet.marked-leadership"),value=()=>currentAbility(s.engine.state,s.fleet,s.definition,"military",s.catalog);
  const base=value();s.host.leaderOf=s.fleet.id;s.host.marks.destiny=1;s.host.neutralized=true;expect(value()).toBe(base);
  s.host.neutralized=false;s.host.zone="discard";expect(value()).toBe(base);s.host.zone="innerCircle";
  const active=value();s.fleet.suppressed=true;expect(value()).toBe(active-3);
 });
 for(const race of ["Drakh","Shadow","Vorlon","Human"])for(const attacked of [true,false])it(`resists ${race} fleets, attacked=${attacked}`,()=>{
  const s=setup("fixture.fleet.elder-resistance"),definition={...s.definition,id:"fixture.opponent",printedRace:race,behaviorRefsByRuleset:{}};
  s.catalog.set(definition.id,definition);const opponent=injectCard(s.engine,HUMAN,definition,"support");
  expect(s.engine["dynamicAttackResistance"](s.fleet,attacked,opponent)).toBe(race==="Human"?0:3);
  s.fleet.suppressed=true;expect(s.engine["dynamicAttackResistance"](s.fleet,attacked,opponent)).toBe(0);
 });
 it("does not treat an elder character or an absent opponent as an elder fleet",()=>{
  const s=setup("fixture.fleet.elder-resistance"),definition={...s.catalog.get("fixture.human.diplomat")!,id:"fixture.elder-character",printedRace:"Vorlon"};s.catalog.set(definition.id,definition);
  const opponent=injectCard(s.engine,HUMAN,definition,"innerCircle");expect(s.engine["dynamicAttackResistance"](s.fleet,true,opponent)).toBe(0);expect(s.engine["dynamicAttackResistance"](s.fleet,true)).toBe(0);
 });
 it("stacks the marked-leader bonus once across several marked leaders",()=>{
  const s=setup("fixture.fleet.marked-leadership"),value=()=>currentAbility(s.engine.state,s.fleet,s.definition,"military",s.catalog);
  const second=injectCard(s.engine,HUMAN,s.catalog.get("fixture.human.diplomat")!,"innerCircle");s.host.leaderOf=s.fleet.id;second.leaderOf=s.fleet.id;
  const led=value();s.host.marks.destiny=1;second.marks.destiny=1;expect(value()).toBe(led+3);s.host.marks.destiny=0;expect(value()).toBe(led+3);
 });
 it("subtracts contextual resistance from actual attack damage without granting immunity",()=>{
  const s=setup("fixture.fleet.elder-resistance"),definition={...s.definition,id:"fixture.elder-damage",printedRace:"Shadow",behaviorRefsByRuleset:{}};s.catalog.set(definition.id,definition);
  const opponent=injectCard(s.engine,HUMAN,definition,"support");expect(s.engine["resist"](s.fleet,8,"military",false,opponent,true)).toBe(5);expect(s.engine["resist"](s.fleet,2,"military",false,opponent,false)).toBe(0);
  s.fleet.suppressed=true;expect(s.engine["resist"](s.fleet,8,"military",false,opponent,true)).toBe(8);
 });
 it("preserves the contextual resistance through snapshot restoration",()=>{
  const s=setup("fixture.fleet.elder-resistance"),definition={...s.definition,id:"fixture.elder",printedRace:"Shadow"};s.catalog.set(definition.id,definition);const opponent=injectCard(s.engine,HUMAN,definition,"support");
  const restored=new Engine(s.engine.state.matchId,s.engine.state.manifest,[],1,{catalog:s.catalog},s.engine.snapshot());expect(restored["dynamicAttackResistance"](restored.state.instances[s.fleet.id],false,restored.state.instances[opponent.id])).toBe(3);
 });
});
