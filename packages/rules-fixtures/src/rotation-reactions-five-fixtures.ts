import {expect} from "vitest";
import {catalogMap,OWNER_POOL} from "@b5/card-catalog";
import {currentAbility,preDamageAbility} from "../../engine-kernel/src/stats";
import type {CardDefinition,AbilityName} from "@b5/rules-api";
import {HUMAN,NARN,factionOf,must,play,startAction} from "./helpers";
import {injectCard} from "./card-matrix/inject";
import {chooseAction,conflictFor} from "./passive-wave-fixtures";
import {elderFleetSetup,probeElderFleet} from "./elder-fleets-five-fixtures";
export const reactionIds=["owner:186","owner:417","owner:790","owner:1628","owner:1644"];
export const reactionCard=(id:string)=>OWNER_POOL.find(c=>c.id===id)!;
export function reactionSetup(id:string,enter=true){
 const engine=startAction(),definition=reactionCard(id),seat=factionOf(engine,HUMAN);seat.race=definition.printedRace??"Human";seat.influenceRating=80;seat.appliedInfluence=0;engine.state.shadowWar=true;
 const sponsor=engine.state.instances[seat.ambassadorInstanceId!];sponsor.rotated=false;sponsor.marks={vorlon:6};
 const subject=injectCard(engine,HUMAN,definition,"hand");
 if(enter){must(chooseAction(engine,HUMAN,`sponsor:${subject.id}`));if(engine.state.pending?.resume.flow==="sponsor-pick")must(play(engine,HUMAN,sponsor.id));for(let i=0;i<20 && engine.state.pending?.kind==="response";i++)must(play(engine,engine.state.pending.chooserSeat,"decline"));}
 return {engine,definition,seat,subject,sponsor};
}
export function reactionPeer(s:ReturnType<typeof reactionSetup>,race="Narn",seat=NARN){const base=catalogMap().get("fixture.human.diplomat")!,definition:CardDefinition={...base,id:`fixture.reaction-${s.engine.state.nextSerial++}`,identityKey:`fixture.reaction-${s.engine.state.nextSerial++}`,printedRace:race,printedAbilities:{diplomacy:10,intrigue:10,leadership:4},personalityKey:null,boldTraits:[]};s.engine["deps"].catalog.set(definition.id,definition);return injectCard(s.engine,seat,definition,"support");}
export function reactionRating(s:ReturnType<typeof reactionSetup>,ability:AbilityName="diplomacy",resting=false){const c=s.engine.state.instances[s.subject.id];return (resting?preDamageAbility:currentAbility)(s.engine.state,c,s.definition,ability,s.engine["deps"].catalog);}
function damageOracle(s:ReturnType<typeof reactionSetup>,id:string,amount:number){
 const target=s.engine.state.instances[id],definition=s.engine["deps"].catalog.get(target.definitionId)!;
 const threshold=Math.max(...(["diplomacy","intrigue","psi","leadership"] as const).map(a=>preDamageAbility(s.engine.state,target,definition,a,s.engine["deps"].catalog)));
 return ()=>{const current=s.engine.state.instances[id];if(amount>=threshold){expect(current.neutralized).toBe(true);expect(current.normalDamage).toBe(0);expect(current.severeDamage).toBe(amount-threshold);}else {expect(current.neutralized).toBe(false);expect(current.normalDamage).toBe(amount);}};
}
export function probeReaction(definition:CardDefinition,counterpart?:CardDefinition){
 if(definition.id==="owner:1644"){probeElderFleet(definition,counterpart);return;}
 const s=reactionSetup(definition.id);expect(s.subject.zone).toBe("support");expect(s.seat.appliedInfluence).toBe(definition.printedCost);
 const peer=counterpart?injectCard(s.engine,definition.id==="owner:1628"?HUMAN:NARN,counterpart,"support"):reactionPeer(s,"Narn",HUMAN);
 if(definition.id==="owner:186"){
  expect(reactionRating(s)).toBe(2);s.engine["enterPlay"](peer,"support",peer.controllerSeat,"sponsor");expect(reactionRating(s)).toBe(s.engine["race"](peer)==="Minbari"?1:2);
  must(chooseAction(s.engine,HUMAN,`activate:${s.subject.id}`));expect(s.subject.neutralized).toBe(true);expect(reactionRating(s,"diplomacy",true)).toBe(s.engine["race"](peer)==="Minbari"?2:3);
 }else if(definition.id==="owner:417"){
  s.engine["removeInstance"](s.subject,"discard");s.engine["pump"]();
  if(s.engine["race"](peer)==="Narn"){const verify=damageOracle(s,peer.id,4);must(play(s.engine,HUMAN,peer.id));verify();}else {expect(s.engine.state.pending?.options.some(o=>o.id===peer.id)).toBe(false);}
 }else if(definition.id==="owner:790"){
  const before=s.seat.powerBonus;must(chooseAction(s.engine,HUMAN,`activate:${s.subject.id}`));expect(s.seat.powerBonus).toBe(before+1);expect(s.engine["readyTargetLegal"](HUMAN,{preserve:false},s.subject)).toBe(false);s.engine["removeInstance"](s.subject,"discard");s.engine["expireEndOfTurn"]();expect(s.seat.powerBonus).toBe(before-1);
 }else{
  const enemy=reactionPeer(s),c=conflictFor(s.engine,enemy.id);must(chooseAction(s.engine,HUMAN,`support:${s.subject.id}:${c.id}`));expect(s.engine.state.pending?.resume.flow).toBe("character-reaction");const verify=damageOracle(s,peer.id,1);must(play(s.engine,HUMAN,peer.id));verify();
 }
}
