import {expect} from "vitest";
import {OWNER_POOL} from "@b5/card-catalog";
import type {CardDefinition,AbilityName} from "@b5/rules-api";
import {getBehavior} from "@b5/card-behaviors";
import {currentAbility} from "../../engine-kernel/src/stats";
import {HUMAN,NARN,must,play,factionOf} from "./helpers";
import {chooseAction,conflictFor} from "./passive-wave-fixtures";
import {factionStatSetup,statPeer} from "./faction-stat-fixtures";
import {injectCard} from "./card-matrix/inject";
export const sourceEconomyIds=["owner:866","owner:821","owner:530","owner:459","owner:265"];
export const sourceCard=(id:string)=>OWNER_POOL.find(card=>card.id===id)!;
export function sourceSetup(id:string) {
 const s=factionStatSetup(id);if(id==="owner:866"||id==="owner:821")s.seat.race="Human";
 const wife=statPeer(s,"Human","character",2,HUMAN);wife.zone="innerCircle";s.engine["deps"].catalog.get(wife.definitionId)!.boldTraits=["Wife of Londo."];
 const target=statPeer(s,id==="owner:459"?"Drakh":"Narn","character",10,NARN);
 if(id==="owner:459")target.marks.shadow=2;
 return {...s,wife,target};
}
export type SourceSetup=ReturnType<typeof sourceSetup>;
export function sourceRating(s:SourceSetup,card=s.target,ability:AbilityName="diplomacy"){const c=s.engine.state.instances[card.id];return currentAbility(s.engine.state,c,s.engine["deps"].catalog.get(c.definitionId)!,ability,s.engine["deps"].catalog);}
export function sponsorSource(s:SourceSetup,sponsor=s.sponsor) {
 must(chooseAction(s.engine,HUMAN,"sponsor:"+s.subject.id));if(s.engine.state.pending?.resume.flow==="sponsor-pick")must(play(s.engine,HUMAN,sponsor.id));
 expect(s.engine.state.instances[s.subject.id].zone).toBe("support");s.engine.state.pending=null;s.engine.state.phase="action";s.engine.state.activeSeat=HUMAN;s.engine.state.passMarks=[];
}
export function probeSourceEconomy(definition:CardDefinition,counterpart?:CardDefinition) {
 const s=sourceSetup(definition.id);sponsorSource(s);
 if(definition.id==="owner:866"){expect(s.seat.appliedInfluence).toBe(7);expect(s.engine["promotionCost"](s.seat,s.subject)).toBe(11+Object.values(s.engine.state.instances).filter(c=>c.controllerSeat===HUMAN&&c.zone==="innerCircle").length);}
 if(definition.id==="owner:821"){expect(sourceRating(s,s.wife)).toBe(3);s.engine["deps"].catalog.get(s.target.definitionId)!.name="Londo Mollari";expect(sourceRating(s)).toBe(9);}
 if(definition.id==="owner:530") {
  const supporter=statPeer(s,"Human","character",6,NARN);supporter.marks.shadow=1;const conflict=conflictFor(s.engine,s.target.id,"diplomacy");conflict.commitments.push({instanceId:supporter.id,entryGeneration:supporter.entryGeneration,seatId:NARN,sideSeat:HUMAN,role:"support",sourceAbility:"diplomacy",asAbility:"diplomacy"});expect(sourceRating(s)).toBe(11);
 }
 if(definition.id==="owner:459"){expect(sourceRating(s,s.target,"psi")).toBe(12);s.engine["deps"].catalog.get(s.target.definitionId)!.boldTraits=["Drakh Ambassador."];expect(sourceRating(s,s.target,"psi")).toBe(15);}
 if(definition.id==="owner:265"){must(chooseAction(s.engine,HUMAN,"activate:"+s.subject.id));expect(s.seat.bankedSponsorshipDiscount).toBe(1);}
 if(counterpart){const peer=injectCard(s.engine,NARN,counterpart,"support");peer.marks={};
  if(definition.id==="owner:866"&&counterpart.primaryType==="group"){peer.controllerSeat=HUMAN;const before=s.engine["sponsorCost"](s.seat,counterpart);s.subject.suppressed=true;const base=s.engine["sponsorCost"](s.seat,counterpart);expect(before).toEqual(typeof base==="number"?Math.max(0,base-(counterpart.boldTraits.some(t=>/ranger/i.test(t))?2:0)):base);s.subject.suppressed=false;}
  if(definition.id==="owner:459"&&counterpart.primaryType==="character"){const before=sourceRating(s,peer,"psi");peer.marks.shadow=1;expect(sourceRating(s,peer,"psi")).toBe(before+(counterpart.printedRace==="Drakh"?1:0));}
  if(definition.id==="owner:530"&&counterpart.primaryType==="character"){const conflict=s.engine.state.conflicts[0];const before=sourceRating(s,peer);if(before>0){conflict.commitments.push({instanceId:peer.id,entryGeneration:peer.entryGeneration,seatId:NARN,sideSeat:NARN,role:"oppose",sourceAbility:"diplomacy",asAbility:"diplomacy"});expect(sourceRating(s,peer)).toBe(before+(counterpart.printedRace==="Narn"?1:0));}}
  if(definition.id==="owner:821"&&counterpart.primaryType==="character"){const withAura=sourceRating(s,peer);s.subject.suppressed=true;const without=sourceRating(s,peer);s.subject.suppressed=false;const wives=Object.values(s.engine.state.instances).filter(c=>["support","innerCircle"].includes(c.zone)&&s.engine["deps"].catalog.get(c.definitionId)!.boldTraits.some(t=>/wife of londo/i.test(t))).length;const isWife=counterpart.boldTraits.some(t=>/wife of londo/i.test(t)),isLondo=["Londo Mollari","Lord Mollari","Prime Minister Mollari","Emperor Mollari","Emperor Mollari II"].includes(counterpart.name);expect(withAura).toBe(Math.max(0,without+(isLondo?-wives:isWife&&without>0?wives:0)));}
  if(definition.id==="owner:530"&&counterpart.primaryType==="conflict"){const c=s.engine.state.conflicts[0];c.type=getBehavior(counterpart.behaviorRefsByRuleset["published-original-v1"])?.conflict?.conflictType ?? "diplomacy";const ability=(["diplomacy","intrigue","psi","leadership"].includes(c.type)?c.type:"intrigue") as AbilityName;const entry=c.commitments.find(e=>e.instanceId===s.target.id)!;entry.sourceAbility=ability;entry.asAbility=ability;expect(sourceRating(s,s.target,ability)).toBe(11);}
  if(definition.id==="owner:265"){s.seat.bankedSponsorshipDiscount=0;const before=s.engine["sponsorCost"](s.seat,counterpart);s.seat.bankedSponsorshipDiscount=1;expect(s.engine["sponsorCost"](s.seat,counterpart)).toEqual(typeof before==="number"?Math.max(0,before-1):before);}
 }
 return s;
}
