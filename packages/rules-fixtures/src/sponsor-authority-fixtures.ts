import {expect} from "vitest";
import {getBehavior} from "@b5/card-behaviors";
import type {CardDefinition} from "@b5/rules-api";
import {factionStatSetup,statPeer} from "./faction-stat-fixtures";
import {HUMAN,NARN,must,play,factionOf} from "./helpers";
import {chooseAction} from "./passive-wave-fixtures";
import {injectCard} from "./card-matrix/inject";
export const sponsorAuthorityIds=["owner:175","owner:1292","owner:1703","owner:1461","owner:750"];
export function authoritySetup(id:string,counterpart?:CardDefinition){
 const s=factionStatSetup(id),catalog=s.engine["deps"].catalog,other=factionOf(s.engine,NARN);
 s.sponsor.marks={conspiracy:10};
 const matchSponsor=statPeer(s,"Minbari","character",3,HUMAN);matchSponsor.zone="innerCircle";matchSponsor.rotated=true;
 let target;
 if(counterpart)target=injectCard(s.engine,HUMAN,counterpart,"hand");
 else if(id==="owner:1292"){
  const base=[...catalog.values()].find(d=>d.primaryType==="group")!,def={...base,id:"fixture.foreign-authority-group",identityKey:"fixture.foreign-authority-group",printedCost:4,printedRace:"Minbari",raceRestricted:true,boldTraits:[],printedMarks:{},behaviorRefsByRuleset:{},identityClass:"multiple" as const};catalog.set(def.id,def);target=injectCard(s.engine,HUMAN,def,"hand");
 }else if(id==="owner:175"){
  const base=catalog.get("fixture.human.diplomat")!,def={...base,id:"fixture.corps-authority-character",identityKey:"fixture.corps-authority-character",boldTraits:["Psi Corps Character."],identityClass:"multiple" as const,personalityKey:null,printedCost:3,printedRace:"Human",printedMarks:{}};catalog.set(def.id,def);target=injectCard(s.engine,HUMAN,def,"hand");
 }else{target=statPeer(s,id==="owner:1703"||id==="owner:750"?"Narn":"Human","character",3,HUMAN);target.zone="hand";target.faceDown=true;}
 if(getBehavior(catalog.get(target.definitionId)!.behaviorRefsByRuleset["published-original-v1"])?.enhancement?.requireLinkedLocation){const linked=injectCard(s.engine,HUMAN,catalog.get("fixture.human.outpost")!,"support");linked.faceDown=false;}
 return {...s,catalog,other,matchSponsor,target,targetDef:catalog.get(target.definitionId)!};
}
export type AuthoritySetup=ReturnType<typeof authoritySetup>;
export function enterAuthority(s:AuthoritySetup,race="Narn"){
 let result=chooseAction(s.engine,HUMAN,`sponsor:${s.subject.id}`);if(!result.ok)return result;
 for(let n=0;n<8;n++){
  const p=s.engine.state.pending;if(!p || p.resume.flow==="action")break;
  const option=p.resume.flow==="sponsor-pick"?s.sponsor.id:p.resume.flow==="enhance-faction"?HUMAN:p.resume.flow==="sponsorship-race"?race:s.sponsor.id;
  result=play(s.engine,p.chooserSeat,option);if(!result.ok)throw new Error(`${p.resume.flow}: ${option}: ${p.options.map(o=>o.id).join(",")}: ${result.error?.message}`);
 }
 return result;
}
export function sponsorTarget(s:AuthoritySetup,sponsor=s.sponsor){
 const before=factionOf(s.engine,HUMAN).appliedInfluence;
 const result=chooseAction(s.engine,HUMAN,`sponsor:${s.target.id}`);if(!result.ok)return result;
 if(s.engine.state.pending?.resume.flow==="sponsor-pick")return play(s.engine,HUMAN,sponsor.id);
 expect(factionOf(s.engine,HUMAN).appliedInfluence).toBeGreaterThanOrEqual(before);return result;
}
export function probeSponsorAuthority(id:string,counterpart?:CardDefinition){
 const s=authoritySetup(id,counterpart),cost=s.definition.printedCost!;must(enterAuthority(s));expect(s.seat.appliedInfluence).toBe(cost);expect(s.subject.zone).toBe("support");
 if(id==="owner:750"){
  expect(s.seat.influenceRating).toBe(51);expect(s.engine["canPromote"](s.seat,s.subject)).toBe(false);
  const before=s.engine["sponsorCost"](s.seat,s.targetDef);must(chooseAction(s.engine,HUMAN,`activate:${s.subject.id}`));const after=s.engine["sponsorCost"](s.seat,s.targetDef);
  expect(after).toBe(typeof before==="number" && s.targetDef.primaryType==="character" && s.targetDef.printedRace==="Narn"?Math.max(0,before-2):before);
 }else if(id==="owner:175"){
  s.sponsor.marks={destiny:2};s.sponsor.rotated=false;
  const corps=s.engine["psiCorpsCard"](s.targetDef),needed=getBehavior(s.targetDef.behaviorRefsByRuleset["published-original-v1"])?.character?.sponsorMarksRequired??getBehavior(s.targetDef.behaviorRefsByRuleset["published-original-v1"])?.group?.sponsorMarksRequired;
  expect(s.engine["sponsorshipConspiracy"](s.seat,s.targetDef)).toBe(corps?2:0);
  if(!counterpart){must(sponsorTarget(s));expect(s.target.zone).toBe("support");expect(s.sponsor.marks).toEqual({destiny:2});}
  else if(corps && (!needed || needed.mark!=="conspiracy" || needed.amount<=2) && s.engine["canSponsor"](s.seat,s.target))must(sponsorTarget(s));
 }else if(id==="owner:1292"){
  s.matchSponsor.rotated=false;s.sponsor.rotated=false;
  const foreign=s.targetDef.primaryType==="group" && s.targetDef.raceRestricted && s.targetDef.printedRace!==s.seat.race && s.targetDef.printedRace!=="Neutral";
  s.catalog.set(s.matchSponsor.definitionId,{...s.catalog.get(s.matchSponsor.definitionId)!,printedRace:s.targetDef.printedRace});
  if(s.targetDef.printedRace==="Drakh"&&!s.seat.drakh){expect(s.engine["sponsorCost"](s.seat,s.targetDef,undefined,s.matchSponsor.id)).toBe("illegal");expect(s.engine["canSponsor"](s.seat,s.target)).toBe(false);return s;}
  if(foreign){expect(s.engine["sponsorCost"](s.seat,s.targetDef,undefined,s.sponsor.id)).toBe("illegal");expect(s.engine["sponsorCost"](s.seat,s.targetDef,undefined,s.matchSponsor.id)).toBe(s.targetDef.printedCost!*2);}
  if(s.engine["canSponsor"](s.seat,s.target))must(sponsorTarget(s,foreign?s.matchSponsor:s.sponsor));
 }else if(id==="owner:1703"){
  expect(s.subject.attachedTo).toBe(s.sponsor.id);expect(s.subject.chosenSponsorshipRace).toBe("Narn");s.sponsor.rotated=false;
  const own=s.engine["sponsorCost"](s.seat,s.targetDef,undefined,s.sponsor.id),other=s.engine["sponsorCost"](s.seat,s.targetDef,undefined,s.matchSponsor.id);
  expect(own).toBe(typeof other==="number" && s.targetDef.primaryType==="character" && s.targetDef.printedRace==="Narn"?Math.max(0,other-2):other);
  if(!counterpart)must(sponsorTarget(s));
 }else{
  expect(s.engine["legalSponsors"](s.seat,"build").some(c=>c.id===s.subject.id)).toBe(false);
  expect(s.engine["legalSponsors"](s.seat,"promote").some(c=>c.id===s.subject.id)).toBe(true);
  if(s.engine["canSponsor"](s.seat,s.target))must(sponsorTarget(s,s.subject));
 }
 return s;
}
export {HUMAN,NARN,must,play,factionOf,chooseAction,injectCard,statPeer};
