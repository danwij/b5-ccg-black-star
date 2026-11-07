import {setActionDisposition,reverseActionDisposition} from "../../engine-kernel/src/action-lifetime";
import {describe,it,expect} from "vitest";
import {Engine,currentAbility} from "@b5/engine-kernel";
import {fleetSetup,babylonFleetIds,probeBabylonFleet,attackFleet,rating,HUMAN,NARN,must,play,chooseAction,injectCard,conflictFor} from "./babylon-fleet-fixtures";
describe("five Babylon fleet owner printings / R1 effects, R2:p55:e3,p123:e11,p124:e1,p138:e11",()=>{

 for(const restricted of ["fixture.conflict.elder-mark","fixture.conflict.drakh-only"])it(`Victory applies seven only while actually opposing ${restricted} at resolution`,()=>{
  const s=fleetSetup("owner:1624"),c=conflictFor(s.engine,s.fleet.id,"military");c.behaviorId=restricted;const amount=rating(s);s.engine["scoreConflict"](c);expect(c.opposition).toBe(amount+7);c.behaviorId="conflict.military";s.engine["scoreConflict"](c);expect(c.opposition).toBe(amount);c.behaviorId=restricted;c.commitments=[];s.engine["scoreConflict"](c);expect(c.opposition).toBe(0);
 });
 it("White Star Fleet's elder assault preserves halving but bypasses flat resistance and target Strife",()=>{
  const s=fleetSetup("owner:1685"),definition={...s.catalog.get("fixture.narn.cruiser")!,id:"fixture.elder-half",printedRace:"Vorlon",behaviorRefsByRuleset:{"published-original-v1":"fleet.markab"}};s.catalog.set(definition.id,definition);const target=injectCard(s.engine,NARN,definition,"support");target.marks={strife:2};target.attackDamageResistUntilEot=9;s.engine.state.attackContext={attackerId:s.fleet.id,targetId:target.id,conflictId:"test"};expect(s.engine["markTotal"](s.fleet,"strife")).toBe(1);expect(s.engine["strifeAttackDamage"](target)).toBe(0);expect(s.engine["resist"](target,12,"military",true,s.fleet,true)).toBe(6);s.engine.state.attackContext=null;expect(s.engine["markTotal"](s.fleet,"strife")).toBe(0);expect(s.engine["strifeAttackDamage"](target)).toBe(4);expect(s.engine["resist"](target,12,"military",true,s.fleet,true)).toBe(0);
 });
 it("White Star Fleet gains no assault mark while defending or attacking an ordinary fleet",()=>{
  const s=fleetSetup("owner:1685"),target=injectCard(s.engine,NARN,s.catalog.get("fixture.narn.cruiser")!,"support");s.engine.state.attackContext={attackerId:target.id,targetId:s.fleet.id,conflictId:"test"};expect(s.engine["markTotal"](s.fleet,"strife")).toBe(0);s.engine.state.attackContext={attackerId:s.fleet.id,targetId:target.id,conflictId:"test"};expect(s.engine["markTotal"](s.fleet,"strife")).toBe(0);
 });
 it("White Star aid excludes self, enemy fleets and characters before payment",()=>{
  const s=fleetSetup("owner:1516"),enemy=injectCard(s.engine,NARN,s.catalog.get("fixture.narn.cruiser")!,"support"),own=injectCard(s.engine,HUMAN,s.catalog.get("fixture.human.cruiser")!,"support");injectCard(s.engine,HUMAN,s.catalog.get("owner:1624")!,"support");must(chooseAction(s.engine,HUMAN,`activate:${s.fleet.id}`));const options=s.engine.state.pending!.options.map(o=>o.id);expect(options).toContain(own.id);expect(options).not.toContain(enemy.id);expect(options).not.toContain(s.fleet.id);expect(options).not.toContain(s.host.id);expect(s.fleet.rotated).toBe(false);
 });
 it("White Star target choice rejects a changed entry across a snapshot before rotation",()=>{
  const s=fleetSetup("owner:1516"),target=injectCard(s.engine,HUMAN,s.catalog.get("fixture.human.cruiser")!,"support");injectCard(s.engine,HUMAN,s.catalog.get("owner:1624")!,"support");must(chooseAction(s.engine,HUMAN,`activate:${s.fleet.id}`));const restored=new Engine(s.engine.state.matchId,s.engine.state.manifest,[],1,{catalog:s.catalog},s.engine.snapshot());restored.state.instances[target.id].entryGeneration++;expect(play(restored,HUMAN,target.id).ok).toBe(false);expect(restored.state.instances[s.fleet.id].rotated).toBe(false);
 });
 it("Intervention mandatory opposition does not interrupt an atomic attack or act while blanked",()=>{
  const s=fleetSetup("owner:708"),c=conflictFor(s.engine,s.host.id,"military");c.commitments=[];c.targetLocationId="location";s.fleet.suppressed=true;expect(s.engine["promptMandatoryFleetOpposition"]()).toBe(false);s.fleet.suppressed=false;s.fleet.rotated=true;expect(s.engine["promptMandatoryFleetOpposition"]()).toBe(false);
 });

 it("White Star aid follows cancellation/reversal receipts rather than restoring a match snapshot",()=>{
  const s=fleetSetup("owner:1516"),target=injectCard(s.engine,HUMAN,s.catalog.get("fixture.human.cruiser")!,"support"),def=s.catalog.get(target.definitionId)!,value=()=>currentAbility(s.engine.state,target,def,"military",s.catalog),before=value(),amount=rating(s);must(chooseAction(s.engine,HUMAN,`activate:${s.fleet.id}`));if(s.engine.state.pending?.resume.flow==="activate-target")must(play(s.engine,HUMAN,target.id));expect(value()).toBe(before+amount);const receipt=setActionDisposition(s.engine.state,s.fleet,false)!;expect(value()).toBe(before);expect(reverseActionDisposition(s.engine.state,receipt)).toBe(true);expect(value()).toBe(before+amount);expect(s.fleet.rotated).toBe(true);
 });
 it("White Star aid ends when its source leaves; target neutralization cannot hit a departed generation",()=>{
  const s=fleetSetup("owner:1516"),target=injectCard(s.engine,HUMAN,s.catalog.get("fixture.human.cruiser")!,"support"),def=s.catalog.get(target.definitionId)!,before=currentAbility(s.engine.state,target,def,"military",s.catalog);must(chooseAction(s.engine,HUMAN,`activate:${s.fleet.id}`));if(s.engine.state.pending?.resume.flow==="activate-target")must(play(s.engine,HUMAN,target.id));s.engine["removeInstance"](s.fleet,"discard");expect(currentAbility(s.engine.state,target,def,"military",s.catalog)).toBe(before);s.engine["enterPlay"](s.fleet,"support",HUMAN,"sponsor");s.engine["markNeutralized"](target);expect(s.fleet.neutralized).toBe(false);
 });
 it("White Star protection applies to the actual simultaneous attack exchange",()=>{
  const s=fleetSetup("owner:1516"),targetDef={...s.catalog.get("fixture.narn.cruiser")!,id:"fixture.white-star-target",printedAbilities:{military:1},behaviorRefsByRuleset:{}};s.catalog.set(targetDef.id,targetDef);const target=injectCard(s.engine,NARN,targetDef,"support");const c=conflictFor(s.engine,target.id,"military");must(chooseAction(s.engine,HUMAN,`attack:${s.fleet.id}:${target.id}:${c.id}`));expect(s.fleet.normalDamage).toBe(0);expect(s.fleet.neutralized).toBe(false);expect(target.neutralized).toBe(true);
 });
 it("Victory applies no resolution bonus after its opposition action is canceled",()=>{
  const s=fleetSetup("owner:1624"),c=conflictFor(s.engine,s.host.id,"military");c.commitments=[];c.behaviorId="fixture.conflict.elder-mark";must(chooseAction(s.engine,HUMAN,`oppose:${s.fleet.id}:${c.id}`));s.engine["scoreConflict"](c);expect(c.opposition).toBe(12);setActionDisposition(s.engine.state,s.fleet,false);s.engine["scoreConflict"](c);expect(c.opposition).toBe(0);
 });
 for(const id of babylonFleetIds)it(`${id} legal command path, full owner text and snapshot`,()=>{probeBabylonFleet(id);});
 it("White Star Fleet cannot support during the active war but can attack / R2:p138:e11",()=>{
  const s=fleetSetup("owner:1685"),c=conflictFor(s.engine,s.host.id,"military");c.commitments=[];s.engine.state.shadowWar=true;expect(s.engine["canParticipate"](s.fleet,c,"support")).toBe(false);expect(s.engine["cannotDeclareAttack"](s.fleet,c)).toBe(false);s.engine.state.shadowWar=false;expect(s.engine["canParticipate"](s.fleet,c,"support")).toBe(true);
 });
 it("Victory repair is another ISA faction's action and rechecks the ambassador after snapshot",()=>{
  const s=fleetSetup("owner:1624");s.fleet.normalDamage=4;must(chooseAction(s.engine,NARN,`isa-repair:${s.fleet.id}`));expect(s.engine.state.pending?.options.map(o=>o.id)).toEqual(["1","2","3","4"]);
  const restored=new Engine(s.engine.state.matchId,s.engine.state.manifest,[],1,{catalog:s.catalog},s.engine.snapshot());must(play(restored,NARN,"3"));expect(restored.state.instances[s.fleet.id].normalDamage).toBe(1);expect(restored.state.instances[s.other.ambassadorInstanceId!].rotated).toBe(true);expect(restored.state.instances[s.fleet.id].controllerSeat).toBe(HUMAN);
 });
 it("Victory rejects a nonmember repair atomically",()=>{
  const s=fleetSetup("owner:1624");s.fleet.normalDamage=4;must(chooseAction(s.engine,NARN,`isa-repair:${s.fleet.id}`));s.engine.state.isa.members=[HUMAN];expect(play(s.engine,NARN,"2").ok).toBe(false);expect(s.engine.state.instances[s.fleet.id].normalDamage).toBe(4);expect(s.engine.state.instances[s.other.ambassadorInstanceId!].rotated).toBe(false);
 });
 it("Intervention chooses between military location conflicts without spending an ordinary action",()=>{
  const s=fleetSetup("owner:708"),first=conflictFor(s.engine,s.host.id,"military"),second={...structuredClone(first),id:"second-location-conflict"};first.commitments=[];second.commitments=[];first.targetLocationId="location-a";second.targetLocationId="location-b";s.engine.state.conflicts=[first,second];const cursor=s.engine.state.cursor,prior=structuredClone(s.engine.state.pending);expect(s.engine["promptMandatoryFleetOpposition"]()).toBe(true);expect(s.engine.state.pending?.options.map(o=>o.id)).toEqual([first.id,second.id]);const restored=new Engine(s.engine.state.matchId,s.engine.state.manifest,[],1,{catalog:s.catalog},s.engine.snapshot());must(play(restored,HUMAN,second.id));expect(restored.state.instances[s.fleet.id].rotated).toBe(true);expect(restored.state.conflicts[1].commitments.some(c=>c.instanceId===s.fleet.id&&c.role==="oppose")).toBe(true);expect(restored.state.cursor).toBe(cursor);expect(prior).not.toBeUndefined();
 });
 it("White Star aid uses current Military including leadership fixed at activation / R2:p124:e1",()=>{
  const s=fleetSetup("owner:1516"),target=injectCard(s.engine,HUMAN,s.catalog.get("fixture.human.cruiser")!,"support");s.host.leaderOf=s.fleet.id;s.host.printedDelta.leadership=4;const amount=rating(s),def=s.catalog.get(target.definitionId)!,before=currentAbility(s.engine.state,target,def,"military",s.catalog);must(chooseAction(s.engine,HUMAN,`activate:${s.fleet.id}`));if(s.engine.state.pending?.resume.flow==="activate-target")must(play(s.engine,HUMAN,target.id));s.host.printedDelta.leadership=9;expect(currentAbility(s.engine.state,target,def,"military",s.catalog)).toBe(before+amount);s.engine["stopSustainedAbility"](s.fleet);s.engine["markNeutralized"](target);expect(s.fleet.neutralized).toBe(false);
 });
 it("White Star first-point protection survives resistance bypass and never prevents ordinary damage",()=>{
  const s=fleetSetup("owner:1516"),opponent=injectCard(s.engine,NARN,s.catalog.get("fixture.narn.cruiser")!,"support"),packet=s.engine["attackDamageProposal"](opponent,s.fleet,3,"military",true,false);packet.ignoreResistance=true;expect(s.engine["attackPacketAmount"](packet,s.fleet,opponent)).toBe(2);packet.attack=false;expect(s.engine["attackPacketAmount"](packet,s.fleet,opponent)).toBe(3);s.fleet.suppressed=true;packet.attack=true;expect(s.engine["attackPacketAmount"](packet,s.fleet,opponent)).toBe(3);
 });
});
