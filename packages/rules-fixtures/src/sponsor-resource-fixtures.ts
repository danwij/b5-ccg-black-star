import { getBehavior } from "@b5/card-behaviors";
import { expect } from "vitest";
import type { CardDefinition } from "@b5/rules-api";
import { factionStatSetup, statPeer, statRating } from "./faction-stat-fixtures";
import { HUMAN, NARN, must, play } from "./helpers";
import { chooseAction, conflictFor } from "./passive-wave-fixtures";
import { injectCard } from "./card-matrix/inject";
export const sponsorResourceIds = ["owner:34","owner:428","owner:582","owner:1177","owner:1190"];
export function resourceSetup(id:string) {
 const s=factionStatSetup(id);s.seat.race=s.definition.printedRace??"Human";s.sponsor.marks.conspiracy=4;
 return s;
}
export function sponsorResource(s:ReturnType<typeof resourceSetup>,id=s.subject.id,source=s.sponsor.id) {
 const result=chooseAction(s.engine,HUMAN,`sponsor:${id}`);
 if(result.ok&&s.engine.state.pending?.resume.flow==="sponsor-pick")return play(s.engine,HUMAN,source);
 return result;
}
export function enterResource(s:ReturnType<typeof resourceSetup>) {must(sponsorResource(s));expect(s.subject.zone).toBe("support");s.sponsor.rotated=false;}
export function activateResource(s:ReturnType<typeof resourceSetup>) {return chooseAction(s.engine,HUMAN,`activate:${s.subject.id}`);}
export function resourceTarget(s:ReturnType<typeof resourceSetup>,counterpart?:CardDefinition) {
 if(counterpart)return injectCard(s.engine,HUMAN,counterpart,"hand");
 const type=s.definition.id==="owner:34"?"character":"fleet",target=statPeer(s,s.seat.race,type,6,HUMAN),d=s.engine["deps"].catalog.get(target.definitionId)!;
 s.engine["deps"].catalog.set(d.id,{...d,primaryType:s.definition.id==="owner:428"?"enhancement":d.primaryType,printedRace:s.definition.id==="owner:428"?null:s.seat.race,raceRestricted:false,printedCost:6,printedAbilities:s.definition.id==="owner:428"?{}:d.printedAbilities,boldTraits:s.definition.id==="owner:34"?["Psi Corps Character"]:[],behaviorRefsByRuleset:{}});target.zone="hand";return target;
}
export function probeSponsorResource(id:string,counterpart?:CardDefinition) {
 const s=resourceSetup(id);enterResource(s);
 if(id==="owner:34"&&counterpart?.primaryType==="conflict") {
  const enemy=statPeer(s),c=conflictFor(s.engine,enemy.id);const source=injectCard(s.engine,HUMAN,counterpart,"discard");c.cardInstanceId=source.id;c.behaviorId=counterpart.behaviorRefsByRuleset["published-original-v1"];c.type=getBehavior(c.behaviorId)?.conflict?.conflictType??"diplomacy";c.targetFactionSeat=HUMAN;c.commitments.push({instanceId:s.subject.id,entryGeneration:s.subject.entryGeneration,seatId:HUMAN,sideSeat:HUMAN,role:"oppose",sourceAbility:"diplomacy",asAbility:"diplomacy"});expect(statRating(s,s.subject)).toBe(c.type==="diplomacy"?8:4);return s;
 }
 const target=resourceTarget(s,counterpart),d=s.engine["deps"].catalog.get(target.definitionId)!;
 if(id==="owner:428") {
  const sources=s.engine["sponsorshipSponsors"](s.seat,target),legal=d.primaryType==="enhancement"&&s.engine["enhancementSponsorLegal"](target,s.subject);
  // R1 card-specific sponsor restrictions survive the group substitution permission.
  const ambassadorOnly=getBehavior(d.behaviorRefsByRuleset["published-original-v1"])?.enhancement?.ambassadorOnlySponsor===true;
  expect(sources.some(c=>c.id===s.subject.id)).toBe(d.primaryType==="enhancement" && !ambassadorOnly);
  if(ambassadorOnly){expect(legal).toBe(false);expect(s.subject.rotated).toBe(false);}
  if(!counterpart){s.sponsor.rotated=true;must(sponsorResource(s,target.id,s.subject.id));expect(target.zone).toBe("support");expect(s.subject.rotated).toBe(true);}
  else {if(d.primaryType==="enhancement")expect(s.engine["enhancementSponsorLegal"](target,s.subject)).toBe(legal);if(!legal)expect(s.engine["sponsorshipSponsors"](s.seat,target).filter(source=>s.engine["enhancementSponsorLegal"](target,source)).some(source=>source.id===s.subject.id)).toBe(false);}
 } else {
  const before=s.engine["sponsorCost"](s.seat,d);must(activateResource(s));
  const matching=id==="owner:34"?d.primaryType==="character"&&d.boldTraits.some(t=>t.toLowerCase().includes("psi corps")):id==="owner:1190"||d.primaryType==="fleet",amount=id==="owner:1190"?1:2;
  expect(s.engine["sponsorCost"](s.seat,d)).toBe(typeof before==="number"?Math.max(0,before-(matching?amount:0)):"illegal");
  if(!counterpart){const applied=s.seat.appliedInfluence;must(sponsorResource(s,target.id));expect(s.seat.appliedInfluence-applied).toBe(6-amount);expect(target.zone).toBe("support");if(id==="owner:34")expect(s.seat.typedSponsorshipDiscounts).toEqual([]);else expect(s.subject.constructionTokens).toBe(0);}
 }
 return s;
}
export { HUMAN,NARN,must,play,statPeer,statRating,chooseAction,conflictFor,injectCard };
