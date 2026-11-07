import {getBehavior} from "@b5/card-behaviors";
import { expect } from "vitest";
import { OWNER_POOL,catalogMap } from "@b5/card-catalog";
import type { CardDefinition } from "@b5/rules-api";
import { currentAbility,cardTextBlanked } from "../../engine-kernel/src/stats";
import { HUMAN,NARN,factionOf,must,play,startAction } from "./helpers";
import { injectCard } from "./card-matrix/inject";
import { chooseAction } from "./passive-wave-fixtures";
export const hostPolicyIds=["owner:431","owner:479","owner:1476","owner:1562","owner:424"];
export const hostCard=(id:string)=>OWNER_POOL.find(card=>card.id===id)!;
export function hostSetup(id:string) {
 const engine=startAction(),definition=hostCard(id),seat=factionOf(engine,HUMAN);seat.influenceRating=60;seat.appliedInfluence=0;
 const sponsor=engine.state.instances[seat.ambassadorInstanceId!];sponsor.rotated=false;
 let host;
 if(id==="owner:1562") {seat.race="Minbari";const def={...catalogMap().get("fixture.minbari.ambassador")!,id:"fixture.host-minbari",identityKey:"fixture.host-minbari",startingAmbassador:false};engine["deps"].catalog.set(def.id,def);host=injectCard(engine,HUMAN,def,"innerCircle");seat.ambassadorInstanceId=host.id;}
 else if(id==="owner:479") {host=injectCard(engine,HUMAN,[...catalogMap().values()].find(card=>card.primaryType==="location" && card.printedRace==="Narn" && !getBehavior(card.behaviorRefsByRuleset["published-original-v1"])?.location?.usableTextWhileCaptured)!,"support");host.capturedFromSeat=NARN;host.suppressed=true;}
 else {const def={...catalogMap().get("fixture.human.diplomat")!,id:"fixture.host-corps",identityKey:"fixture.host-corps",boldTraits:["Psi Corps Character.","Psi Cop."],printedAbilities:{diplomacy:10,intrigue:10,psi:10}};engine["deps"].catalog.set(def.id,def);host=injectCard(engine,HUMAN,def,"support");}
 // The Corps enhancement and its existing Corps host each require a quota slot.
 if(id==="owner:1476") sponsor.marks.conspiracy=2;
 const subject=injectCard(engine,HUMAN,definition,"hand");subject.marks={};return {engine,definition,seat,sponsor,host,subject};
}
export function enterHost(s:ReturnType<typeof hostSetup>) {
 must(chooseAction(s.engine,HUMAN,"sponsor:"+s.subject.id));
 for(let n=0;n<5;n++) {const p=s.engine.state.pending;if(p?.resume.flow==="sponsor-pick")must(play(s.engine,HUMAN,s.definition.id==="owner:1562"?s.host.id:s.sponsor.id));else if(p?.resume.flow==="attach-enhancement")must(play(s.engine,HUMAN,s.host.id));else if(p?.resume.flow==="enhance-faction")must(play(s.engine,HUMAN,HUMAN));else break;}
 expect(s.subject.zone).toBe("support");if(s.definition.id!=="owner:424")expect(s.subject.attachedTo).toBe(s.host.id);
}
export function hostRating(s:ReturnType<typeof hostSetup>) {return currentAbility(s.engine.state,s.engine.state.instances[s.host.id],s.engine["deps"].catalog.get(s.host.definitionId)!,"diplomacy",s.engine["deps"].catalog);}
export function probeHostPolicy(definition:CardDefinition,counterpart?:CardDefinition) {
 const s=hostSetup(definition.id),before=hostRating(s);enterHost(s);
 if(definition.id==="owner:431") {expect(s.engine["eventHostProtected"](NARN,s.host.id,"character")).toBe(true);expect(s.engine["eventHostProtected"](HUMAN,s.host.id,"character")).toBe(false);}
 else if(definition.id==="owner:479")expect(cardTextBlanked(s.engine.state,s.host,s.engine["deps"].catalog)).toBe(false);
 else if(definition.id==="owner:1476") {expect(s.engine["markTotal"](s.host,"conspiracy")).toBe(1);s.host.zone="innerCircle";expect(s.engine["resist"](s.host,5,"intrigue")).toBe(4);}
 else if(definition.id==="owner:1562") {expect(hostRating(s)).toBe(before+2);expect(s.engine["markTotal"](s.host,"destiny")).toBe(1);expect(s.engine["markTotal"](s.host,"vorlon")).toBe(1);s.engine["setTension"]("Minbari->Human",5);expect(s.engine.state.tensions["Minbari->Human"]).toBe(4);}
 else {const fleet=injectCard(s.engine,HUMAN,catalogMap().get("fixture.human.cruiser")!,"support");fleet.normalDamage=1;expect(s.engine["canRepair"](s.seat,fleet)).toBe(false);}
 if(counterpart) {
  const peer=injectCard(s.engine,NARN,counterpart,counterpart.primaryType==="agenda"?"agenda":"support");peer.marks={};
  if(definition.id==="owner:431") {const legal=s.engine["enhancementAttachmentLegal"](s.subject,peer);expect(legal).toBe(!s.engine.state.factions.some(seat=>seat.ambassadorInstanceId===peer.id));if(legal){s.subject.attachedTo=peer.id;expect(s.engine["eventHostProtected"](HUMAN,peer.id,counterpart.primaryType)).toBe(true);}}
  if(definition.id==="owner:479" && counterpart.primaryType==="location") {peer.controllerSeat=HUMAN;peer.capturedFromSeat=NARN;peer.suppressed=true;s.subject.attachedTo=peer.id;expect(cardTextBlanked(s.engine.state,peer,s.engine["deps"].catalog)).toBe(false);s.subject.suppressed=true;expect(cardTextBlanked(s.engine.state,peer,s.engine["deps"].catalog)).toBe(!getBehavior(counterpart.behaviorRefsByRuleset["published-original-v1"])?.location?.usableTextWhileCaptured);}
  if(definition.id==="owner:1476" && counterpart.primaryType==="character") {const before=s.engine["resist"](s.host,50,"intrigue");peer.controllerSeat=HUMAN;peer.zone="innerCircle";expect(s.engine["resist"](s.host,50,"intrigue")).toBe(before-(counterpart.boldTraits.some(trait=>/Psi Cop/i.test(trait))?1:0));}
  if(definition.id==="owner:1562" && counterpart.primaryType==="character") expect(s.engine["enhancementAttachmentLegal"](s.subject,peer)).toBe(false);
  if(definition.id==="owner:424" && counterpart.primaryType==="location") {for(let n=0;n<2;n++)injectCard(s.engine,NARN,counterpart,"support");expect(s.engine["legalFactionEnhancementTargets"](s.subject)).not.toContain(NARN);}
  if(definition.id==="owner:424" && counterpart.primaryType==="fleet") {peer.controllerSeat=HUMAN;peer.normalDamage=1;expect(s.engine["canRepair"](s.seat,peer)).toBe(false);}
 }
 return s;
}
