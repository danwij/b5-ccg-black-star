import { getBehavior } from "@b5/card-behaviors";
import { expect } from "vitest";
import { OWNER_POOL, catalogMap } from "@b5/card-catalog";
import type { CardDefinition, AbilityName } from "@b5/rules-api";
import { currentAbility, powerOf } from "../../engine-kernel/src/stats";
import { HUMAN, NARN, factionOf, must, play, startAction } from "./helpers";
import { injectCard } from "./card-matrix/inject";
import { chooseAction, conflictFor } from "./passive-wave-fixtures";
export const factionStatIds=["owner:782","owner:987","owner:929","owner:1012","owner:946"];
export const factionStatCard=(id:string)=>OWNER_POOL.find(card=>card.id===id)!;
export function factionStatSetup(id:string) {
 const engine=startAction(), definition=factionStatCard(id), seat=factionOf(engine,HUMAN); seat.influenceRating=50; seat.appliedInfluence=0; seat.race=definition.printedRace ?? "Human";
 if(id==="owner:1012") factionOf(engine,NARN).race="Non-Aligned";
 for(const card of Object.values(engine.state.instances)) if(card.controllerSeat===HUMAN && card.zone==="agenda") engine["removeInstance"](card,"discard");
 const sponsor=engine.state.instances[seat.ambassadorInstanceId!]; sponsor.rotated=false; sponsor.marks={};
 // A race's enhancement needs a sponsor of that race (R1 "Sponsoring Cards with a Race Type").
 if(definition.primaryType==="enhancement" && definition.raceRestricted) sponsor.loyaltyRace=definition.printedRace!;
 // Mechanism-only setup: a converted Drakh faction and its Drakh Inner Circle sponsor.
 if(definition.printedRace==="Drakh"){seat.drakh=true;sponsor.loyaltyRace="Drakh";}
 const subject=injectCard(engine,HUMAN,definition,"hand"); subject.marks={};
 return {engine,definition,seat,sponsor,subject};
}
export function enterFactionStat(s:ReturnType<typeof factionStatSetup>) { must(chooseAction(s.engine,HUMAN,"sponsor:"+s.subject.id)); if(s.engine.state.pending?.resume.flow==="sponsor-pick") must(play(s.engine,HUMAN,s.sponsor.id)); expect(s.engine.state.instances[s.subject.id].zone).toBe(s.definition.primaryType==="agenda"?"agenda":"support"); }
export function statPeer(s:ReturnType<typeof factionStatSetup>, race="Human", type:"character"|"fleet"="character", ability=10, seat=NARN) {
 const def:CardDefinition={...catalogMap().get(type==="fleet"?"fixture.human.cruiser":"fixture.human.diplomat")!,id:"fixture.faction-stat-"+s.engine.state.nextSerial,identityKey:"fixture.faction-stat-"+s.engine.state.nextSerial,personalityKey:null,printedCost:3,printedRace:race,printedAbilities:type==="fleet"?{military:ability}:{diplomacy:ability,intrigue:ability,psi:ability,leadership:ability},boldTraits:[]}; s.engine["deps"].catalog.set(def.id,def); return injectCard(s.engine,seat,def,"support");
}
export function statRating(s:ReturnType<typeof factionStatSetup>,card=s.subject,ability:AbilityName="diplomacy") { return currentAbility(s.engine.state,s.engine.state.instances[card.id],s.engine["deps"].catalog.get(card.definitionId)!,ability,s.engine["deps"].catalog); }
export function statPower(s:ReturnType<typeof factionStatSetup>) {return powerOf(factionOf(s.engine,HUMAN),s.engine.state,s.engine["deps"].catalog);}
export function probeFactionStat(definition:CardDefinition,counterpart?:CardDefinition) {
 const s=factionStatSetup(definition.id); enterFactionStat(s);
 if(definition.id==="owner:782") {
  const peer=statPeer(s,"Neutral","character",10,HUMAN); peer.zone="innerCircle"; const before=statPower(s); peer.zone="support"; expect(statPower(s)).toBe(before-1); s.sponsor.marks.destiny=2; expect(s.engine["sponsorCost"](s.seat,s.engine["deps"].catalog.get(peer.definitionId)!)).toBe(1); // fixture diplomat costs three
 } else if(definition.id==="owner:987") {
  const fleet=statPeer(s,"Human","fleet",5,HUMAN), before=statPower(s); fleet.rotated=true; expect(statPower(s)).toBe(before-1); fleet.rotated=false; const base=statRating(s,fleet,"military"), conflict=conflictFor(s.engine,fleet.id,"military"); conflict.targetFactionSeat=HUMAN; expect(statRating(s,fleet,"military")).toBe(base+2); conflict.targetFactionSeat=NARN; conflict.targetCardId=null; expect(statRating(s,fleet,"military")).toBe(base);
 } else if(definition.id==="owner:929") {
  const peer=statPeer(s,"Narn","character",10,HUMAN); expect(statRating(s)).toBe(1); peer.zone="discard"; expect(statRating(s)).toBe(4);
 } else {
  const peer=statPeer(s,definition.id==="owner:1012"?"Non-Aligned":"Human"), ability=definition.id==="owner:1012"?"intrigue":"psi";
  expect(s.engine["characterAttackModifier"](s.subject,peer,ability,true,"outgoing")).toBe(2); expect(s.engine["characterAttackModifier"](s.subject,peer,"diplomacy",false,"outgoing")).toBe(0);
  if(definition.id==="owner:946") expect(s.engine["resist"](s.subject,5,"psi",false,peer,true)).toBe(3);
 }
 if(counterpart) {
  const peer=injectCard(s.engine,NARN,counterpart,"support"); peer.marks={};
  if(definition.id==="owner:1012") expect(s.engine["characterAttackModifier"](s.subject,peer,"intrigue",true,"outgoing")).toBe(counterpart.primaryType==="character" && counterpart.printedRace==="Non-Aligned"?2:0);
  if(definition.id==="owner:946") {expect(s.engine["characterAttackModifier"](s.subject,peer,"psi",true,"outgoing")).toBe(2); expect(s.engine["characterAttackModifier"](s.subject,peer,"intrigue",true,"outgoing")).toBe(0);}
  if(definition.id==="owner:929" && counterpart.primaryType==="character") {const before=statRating(s); peer.controllerSeat=HUMAN; peer.zone="support"; expect(statRating(s)).toBe(counterpart.printedRace==="Human"?before:Math.max(0,before-3));}
  if(definition.id==="owner:987" && counterpart.primaryType==="fleet") {peer.controllerSeat=HUMAN; const conflict=conflictFor(s.engine,peer.id,"military"); conflict.targetFactionSeat=HUMAN; s.subject.suppressed=true; const baseline=statRating(s,peer,"military"); s.subject.suppressed=false; expect(statRating(s,peer,"military")).toBe(baseline+2);}
  if(definition.id==="owner:782" && counterpart.primaryType==="character") {const before=statPower(s), represented=Object.values(s.engine.state.instances).some(card=>card.controllerSeat===HUMAN && card.zone==="innerCircle" && s.engine["deps"].catalog.get(card.definitionId)?.printedRace===(counterpart.printedRace ?? "Neutral"));peer.controllerSeat=HUMAN;peer.zone="innerCircle";expect(statPower(s)).toBe(before+(represented?0:1));}
  if(definition.id==="owner:987" && counterpart.primaryType==="conflict") {const fleet=statPeer(s,"Human","fleet",5,HUMAN),conflict=conflictFor(s.engine,fleet.id,"military");conflict.type=getBehavior(counterpart.behaviorRefsByRuleset["published-original-v1"])?.conflict?.conflictType ?? "diplomacy";conflict.targetFactionSeat=HUMAN;expect(statRating(s,fleet,"military")).toBe(conflict.type==="military"?7:5);}
 }
 return s;
}
