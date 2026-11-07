import { expect } from "vitest";
import { OWNER_POOL } from "@b5/card-catalog";
import { getBehavior } from "@b5/card-behaviors";
import type { CardDefinition } from "@b5/rules-api";
import { currentAbility } from "../../engine-kernel/src/stats";
import { HUMAN, NARN, factionOf, must, play } from "./helpers";
import { injectCard } from "./card-matrix/inject";
import { chooseAction, conflictFor } from "./passive-wave-fixtures";
import { factionStatSetup, statPeer } from "./faction-stat-fixtures";
export const rotationEventIds=["owner:55","owner:426","owner:1216","owner:1296","owner:1623"];
export const rotationCard=(id:string)=>OWNER_POOL.find(card=>card.id===id)!;
export function rotationSetup(id:string) {
 const s=factionStatSetup(id);s.seat.race="Human";s.seat.influenceRating=60;for(const seat of s.engine.state.factions){seat.influenceRating=60;seat.appliedInfluence=0;}
 const caster=id==="owner:1623"?s.sponsor:statPeer(s,"Human","character",10,HUMAN);caster.marks=id==="owner:1216"?{destiny:1}:id==="owner:426"||id==="owner:1296"?{vorlon:2}:id==="owner:1623"?{destiny:2}:{};
 if(id==="owner:55")s.engine["deps"].catalog.get(caster.definitionId)!.boldTraits=["Nightwatch."];
 const target=statPeer(s,"Narn","character",20,NARN);target.marks={conspiracy:2};const conflict=conflictFor(s.engine,target.id,"intrigue");
 const ownFleet=statPeer(s,"Human","fleet",8,HUMAN),otherFleet=statPeer(s,"Narn","fleet",8,NARN);s.engine.state.tensions["Human->Narn"]=4;s.engine.state.vorlonInfluence=9;
 return {...s,caster,target,conflict,ownFleet,otherFleet};
}
export type RotationSetup=ReturnType<typeof rotationSetup>;
export function useRotation(s:RotationSetup,choice="support:"+HUMAN) {
 must(chooseAction(s.engine,HUMAN,"play:"+s.subject.id));
 for(let i=0;i<8;i++) {
  const pending=s.engine.state.pending;if(!pending||pending.resume.flow==="action")break;
  const option=pending.resume.flow==="event-rotation-cost"?s.caster.id:pending.resume.flow==="event-strength-choice"?choice:pending.resume.flow==="target"?(s.definition.id==="owner:426"||s.definition.id==="owner:1296"?s.conflict.id:s.target.id):undefined;
  if(!option)break;must(play(s.engine,pending.chooserSeat,option));
 }
 expect(s.engine.state.instances[s.subject.id].zone).toBe("discard");expect(s.engine.state.instances[s.caster.id].rotated).toBe(true);
}
export function rotationRating(s:RotationSetup,card=s.ownFleet) {return currentAbility(s.engine.state,s.engine.state.instances[card.id],s.engine["deps"].catalog.get(card.definitionId)!,"military",s.engine["deps"].catalog);}
export function probeRotationEvent(definition:CardDefinition,counterpart?:CardDefinition) {
 const s=rotationSetup(definition.id);useRotation(s);
 if(definition.id==="owner:55")expect(s.target.normalDamage).toBe(4);
 if(definition.id==="owner:1216")expect(s.engine["markTotal"](s.target,"conspiracy")).toBe(1);
 if(definition.id==="owner:1296"){s.engine["scoreConflict"](s.conflict);expect(s.conflict.support).toBe(5);expect(s.conflict.commitments).toHaveLength(1);}
 if(definition.id==="owner:426"){s.engine["scoreConflict"](s.conflict);expect(s.conflict.opposition).toBe(29);expect(s.engine.state.vorlonInfluence).toBe(10);}
 if(definition.id==="owner:1623"){expect(rotationRating(s)).toBe(10);expect(rotationRating(s,s.otherFleet)).toBe(10);}
 if(counterpart) {
  if(counterpart.primaryType==="character") {
   const peer=injectCard(s.engine,NARN,counterpart,"support");peer.marks={};
   if(definition.id==="owner:55")expect(s.engine["eventAdditionalTargetLegal"](HUMAN,getBehavior(definition.behaviorRefsByRuleset["published-original-v1"])!.event!,peer)).toBe(Boolean(counterpart.printedRace&&counterpart.printedRace!=="Neutral"&&counterpart.printedRace!=="Human"));
   if(definition.id==="owner:1216") {peer.marks.conspiracy=1;expect(s.engine["eventAdditionalTargetLegal"](HUMAN,getBehavior(definition.behaviorRefsByRuleset["published-original-v1"])!.event!,peer)).toBe(true);s.engine["applyOps"](HUMAN,s.subject,[{op:"purgeMark",mark:"conspiracy",amount:1}],[peer.id]);expect(peer.marks.conspiracy).toBe(0);}
   if((definition.id==="owner:426"||definition.id==="owner:1296") && !counterpart.printedMarks.shadow) {peer.controllerSeat=HUMAN;peer.marks.vorlon=2;const event=getBehavior(definition.behaviorRefsByRuleset["published-original-v1"])!.event!;expect(s.engine["eventRotationCandidates"](HUMAN,event).some(card=>card.id===peer.id)).toBe(true);peer.rotated=true;expect(s.engine["eventRotationCandidates"](HUMAN,event).some(card=>card.id===peer.id)).toBe(false);}
   if(definition.id==="owner:1623") {peer.controllerSeat=HUMAN;peer.marks.destiny=3;s.seat.ambassadorInstanceId=peer.id;s.engine["applyOps"](HUMAN,s.subject,[{op:"boostAllFleetsPerAmbassadorDestiny"}],[]);expect(rotationRating(s)).toBe(13 + (counterpart.printedMarks.destiny ?? 0));}
  }
  if(counterpart.primaryType==="conflict"&&(definition.id==="owner:426"||definition.id==="owner:1296")) {const c=conflictFor(s.engine,s.target.id);c.type=getBehavior(counterpart.behaviorRefsByRuleset["published-original-v1"])?.conflict?.conflictType??"diplomacy";expect(s.engine["eventStrengthConflictLegal"](getBehavior(definition.behaviorRefsByRuleset["published-original-v1"])!.event!,c)).toBe(c.type==="intrigue");}
  if(counterpart.primaryType==="fleet"&&definition.id==="owner:1623") {const peer=injectCard(s.engine,NARN,counterpart,"support");peer.marks={};const before=rotationRating(s,peer);s.engine["applyOps"](HUMAN,s.subject,[{op:"boostAllFleetsPerAmbassadorDestiny"}],[]);expect(rotationRating(s,peer)).toBe(before+2);}
 }
 return s;
}
