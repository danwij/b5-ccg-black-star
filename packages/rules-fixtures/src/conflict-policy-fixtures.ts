import { expect } from "vitest";
import { OWNER_POOL,catalogMap } from "@b5/card-catalog";
import { getBehavior } from "@b5/card-behaviors";
import type { CardDefinition } from "@b5/rules-api";
import { gainInfluence } from "../../engine-kernel/src/stats";
import { HUMAN,NARN,factionOf,must,play,startAction } from "./helpers";
import { injectCard } from "./card-matrix/inject";
import { chooseAction,conflictFor } from "./passive-wave-fixtures";
export const conflictPolicyIds=["owner:1396","owner:1467","owner:698","owner:817","owner:1578"];
export const conflictPolicyCard=(id:string)=>OWNER_POOL.find(card=>card.id===id)!;
export function policySetup(id:string) {
 const engine=startAction(),definition=conflictPolicyCard(id),seat=factionOf(engine,HUMAN);seat.influenceRating=50;seat.appliedInfluence=0;
 const ambassador=engine.state.instances[seat.ambassadorInstanceId!];ambassador.marks.vorlon=1;
 const subject=injectCard(engine,HUMAN,definition,"hand");subject.marks={};
 const target=injectCard(engine,NARN,catalogMap().get("fixture.narn.diplomat")!,"support");target.printedDelta.intrigue=10;
 const conflict=conflictFor(engine,target.id,"intrigue");
 return {engine,definition,seat,ambassador,subject,target,conflict};
}
export function usePolicy(s:ReturnType<typeof policySetup>) {must(chooseAction(s.engine,HUMAN,"play:"+s.subject.id));if(s.engine.state.pending?.resume.flow==="target")must(play(s.engine,HUMAN,s.conflict.id));}
export function neutralPeer(s:ReturnType<typeof policySetup>,type:"character"|"fleet"="character",seat=HUMAN) {
 const def:CardDefinition={...catalogMap().get(type==="fleet"?"fixture.human.cruiser":"fixture.human.diplomat")!,id:"fixture.policy-neutral-"+s.engine.state.nextSerial,identityKey:"fixture.policy-neutral-"+s.engine.state.nextSerial,personalityKey:null,printedRace:"Neutral",printedCost:3,printedAbilities:type==="fleet"?{military:10}:{diplomacy:10,intrigue:10,leadership:10}};s.engine["deps"].catalog.set(def.id,def);return injectCard(s.engine,seat,def,"support");
}
export function probeConflictPolicy(definition:CardDefinition,counterpart?:CardDefinition) {
 const s=policySetup(definition.id);const neutral=neutralPeer(s);usePolicy(s);
 if(definition.id==="owner:1396") {const card=injectCard(s.engine,HUMAN,catalogMap().get("fixture.aftermath.won")!,"hand");s.conflict.status="resolved";s.conflict.won=true;expect(s.engine["aftermathLegal"](HUMAN,card,s.conflict)).toBe(false);}
 else if(definition.id==="owner:1467") {expect(s.engine["canParticipate"](neutral,s.conflict,"support")).toBe(false);expect(s.engine["participationTextAllows"](s.target,s.conflict)).toBe(true);}
 else if(definition.id==="owner:698") {const before=s.seat.influenceRating;gainInfluence(s.engine.state,s.seat,1,{conflictId:s.conflict.id});expect(s.seat.influenceRating).toBe(before);}
 else if(definition.id==="owner:817") {s.engine["scoreConflict"](s.conflict);expect(s.conflict.opposition).toBeGreaterThanOrEqual(5);}
 else {const def=s.engine["deps"].catalog.get(neutral.definitionId)!;expect(s.engine["sponsorCost"](s.seat,def)).toBe(5);expect(s.engine["promotionCost"](s.seat,neutral)).toBe(3+Object.values(s.engine.state.instances).filter(card=>card.controllerSeat===HUMAN && card.zone==="innerCircle").length);}
 if(counterpart) {
  const peer=injectCard(s.engine,NARN,counterpart,counterpart.primaryType==="aftermath"?"hand":"support");peer.marks={};
  if(definition.id==="owner:1467" && ["character","fleet"].includes(counterpart.primaryType)) expect(s.engine["participationTextAllows"](peer,s.conflict)).toBe(Boolean(counterpart.printedRace && counterpart.printedRace!=="Neutral") && (!getBehavior(counterpart.behaviorRefsByRuleset["published-original-v1"])?.character?.participationRequiresOwnOrTargetedConflict || s.conflict.initiatorSeat===NARN));
  if(definition.id==="owner:817" && counterpart.primaryType==="conflict") {const c=conflictFor(s.engine,s.target.id,"intrigue"),spec=getBehavior(counterpart.behaviorRefsByRuleset["published-original-v1"])?.conflict;c.type=spec?.conflictType ?? "diplomacy";c.multiSide=spec?.multiSide ?? false;c.commitments=[];s.engine["scoreConflict"](c);expect(c.opposition).toBe(c.type==="intrigue"?5:0);}
  if(definition.id==="owner:698" && ["character","fleet"].includes(counterpart.primaryType)) {s.conflict.commitments=[{instanceId:peer.id,entryGeneration:peer.entryGeneration,seatId:NARN,sideSeat:HUMAN,role:"support",sourceAbility:"intrigue",asAbility:"intrigue"}];const before=s.seat.influenceRating;gainInfluence(s.engine.state,s.seat,1,{conflictId:s.conflict.id});expect(s.seat.influenceRating).toBe(before);}
  if(definition.id==="owner:1396" && ["character","fleet"].includes(counterpart.primaryType)) {peer.controllerSeat=HUMAN;s.conflict.commitments.push({instanceId:peer.id,entryGeneration:peer.entryGeneration,seatId:HUMAN,sideSeat:HUMAN,role:"support",sourceAbility:"intrigue",asAbility:"intrigue"});expect(s.engine["aftermathTargets"](NARN,s.conflict,counterpart.primaryType==="fleet"?"participant-fleet":"any-participant")).not.toContain(peer.id);}
  if(definition.id==="owner:1578" && counterpart.primaryType==="character") {const before=s.engine["sponsorCost"](factionOf(s.engine,NARN),counterpart);s.engine.state.conflictPolicies=[];const base=s.engine["sponsorCost"](factionOf(s.engine,NARN),counterpart);expect(before).toEqual(typeof base==="number"?base+(!counterpart.printedRace || counterpart.printedRace==="Neutral"?2:0):base);}
  if(definition.id==="owner:1396" && counterpart.primaryType==="aftermath") {const protectedTargets=s.engine["aftermathTargets"](NARN,s.conflict,getBehavior(counterpart.behaviorRefsByRuleset["published-original-v1"])?.aftermath?.target ?? "none",undefined,getBehavior(counterpart.behaviorRefsByRuleset["published-original-v1"])?.aftermath);expect(protectedTargets.every(id=>s.engine["targetSeat"]([id],NARN)!==HUMAN)).toBe(true);}
 }
 return s;
}
