import { expect } from "vitest";
import { OWNER_POOL, catalogMap } from "@b5/card-catalog";
import { getBehavior } from "@b5/card-behaviors";
import type { CardDefinition } from "@b5/rules-api";
import { currentAbility } from "../../engine-kernel/src/stats";
import { HUMAN, NARN, factionOf, must, play } from "./helpers";
import { injectCard } from "./card-matrix/inject";
import { chooseAction, conflictFor } from "./passive-wave-fixtures";
import { factionStatSetup, statPeer } from "./faction-stat-fixtures";
export const unrestPolicyIds=["owner:597","owner:615","owner:724","owner:740","owner:1127"];
export const unrestCard=(id:string)=>OWNER_POOL.find(card=>card.id===id)!;
export function unrestSetup(id:string) {
 const s=factionStatSetup(id);s.seat.race="Human";s.seat.influenceRating=60;s.seat.unrest=3;factionOf(s.engine,NARN).unrest=3;factionOf(s.engine,NARN).influenceRating=60;factionOf(s.engine,NARN).appliedInfluence=0;
 const host=statPeer(s,"Human","character",10,HUMAN);return {...s,host};
}
export type UnrestSetup=ReturnType<typeof unrestSetup>;
export function enterUnrest(s:UnrestSetup,target=HUMAN) {
 must(chooseAction(s.engine,HUMAN,"sponsor:"+s.subject.id));
 if(s.engine.state.pending?.resume.flow==="sponsor-pick")must(play(s.engine,HUMAN,s.sponsor.id));
 if(s.engine.state.pending?.resume.flow==="enhance-faction")must(play(s.engine,HUMAN,target));
 if(s.engine.state.pending?.options.some(option=>option.id===s.host.id))must(play(s.engine,HUMAN,s.host.id));
 expect(s.engine.state.instances[s.subject.id].zone).toBe("support");
}
export function policyRating(s:UnrestSetup) {return currentAbility(s.engine.state,s.host,s.engine["deps"].catalog.get(s.host.definitionId)!,"intrigue",s.engine["deps"].catalog);}
export function policyConflict(s:UnrestSetup,ability:"intrigue"|"diplomacy"="intrigue") {const c=conflictFor(s.engine,s.host.id,ability);c.targetFactionSeat=HUMAN;return c;}
export function probeUnrestPolicy(definition:CardDefinition,counterpart?:CardDefinition) {
 const s=unrestSetup(definition.id),handBefore=Object.values(s.engine.state.instances).filter(card=>card.zone==="hand"&&card.ownerSeat===HUMAN).length;enterUnrest(s);
 if(definition.id==="owner:597") {const c=policyConflict(s);s.engine["scoreConflict"](c);expect(c.opposition).toBe(13);expect(c.commitments).toHaveLength(1);}
 if(definition.id==="owner:615") {policyConflict(s);expect(policyRating(s)).toBe(12);expect(s.engine["markTotal"](s.host,"strife")).toBe(1);}
 if(definition.id==="owner:724") {expect(Object.values(s.engine.state.instances).filter(card=>card.zone==="hand"&&card.ownerSeat===HUMAN)).toHaveLength(handBefore);const loc=injectCard(s.engine,HUMAN,catalogMap().get("fixture.human.outpost")!,"support");expect(s.engine["canRotateCard"](loc)).toBe(false);}
 if(definition.id==="owner:740") {const c=policyConflict(s);c.commitments=[];s.engine["scoreConflict"](c);expect(s.seat.unrest).toBe(4);}
 if(definition.id==="owner:1127") {const def={...catalogMap().get("fixture.narn.diplomat")!,id:"fixture.prejudice-sponsored",identityKey:"fixture.prejudice-sponsored",personalityKey:null};s.engine["deps"].catalog.set(def.id,def);const card=injectCard(s.engine,HUMAN,def,"hand");s.sponsor.rotated=false;must(chooseAction(s.engine,HUMAN,"sponsor:"+card.id));if(s.engine.state.pending?.resume.flow==="sponsor-pick")must(play(s.engine,HUMAN,s.sponsor.id));expect(s.seat.unrest).toBe(4);}
 if(counterpart) {
  if(definition.id==="owner:724" && counterpart.primaryType==="location") {const loc=injectCard(s.engine,HUMAN,counterpart,"support");expect(s.engine["canRotateCard"](loc,HUMAN)).toBe(false);expect(s.engine["canRotateCard"](loc,NARN)).toBe(true);s.seat.unrest=2;expect(s.engine["canRotateCard"](loc,HUMAN)).toBe(true);}
  if(definition.id==="owner:1127" && counterpart.primaryType==="character") {const before=s.seat.unrest;const card=injectCard(s.engine,HUMAN,counterpart,"support");s.engine["foreignCharacterSponsored"](HUMAN,card);expect(s.seat.unrest).toBe(Math.min(5,before+(counterpart.printedRace&&counterpart.printedRace!=="Neutral"&&counterpart.printedRace!=="Human"?1:0)));}
  if(["owner:597","owner:740"].includes(definition.id)&&counterpart.primaryType==="conflict") {const c=policyConflict(s);c.type=getBehavior(counterpart.behaviorRefsByRuleset["published-original-v1"])?.conflict?.conflictType??"diplomacy";expect(s.engine["unrestOpposition"](c)).toBe(definition.id==="owner:597"?s.seat.unrest:0);if(definition.id==="owner:740"){const before=s.seat.unrest;c.won=true;s.engine["applyOutcomeUnrest"](c);expect(s.seat.unrest).toBe(Math.max(1,before-1));}}
  if(definition.id==="owner:615"&&counterpart.primaryType==="character") {const host=injectCard(s.engine,HUMAN,counterpart,"support");host.printedDelta.intrigue=20;s.subject.attachedTo=host.id;s.host=host;policyConflict(s);s.subject.suppressed=true;const before=policyRating(s);s.subject.suppressed=false;expect(policyRating(s)).toBe(before+2);expect(s.engine["markTotal"](host,"strife")).toBeGreaterThanOrEqual(1);}
  if(definition.id==="owner:615"&&counterpart.primaryType==="conflict") {const c=policyConflict(s);c.type=getBehavior(counterpart.behaviorRefsByRuleset["published-original-v1"])?.conflict?.conflictType??"diplomacy";c.commitments[0].asAbility=c.type as "intrigue";expect(policyRating(s)).toBe(c.type==="intrigue"?12:10);expect(s.engine["markTotal"](s.host,"strife")).toBe(c.type==="intrigue"?1:0);}
 }
 return s;
}
