import {getBehavior} from "@b5/card-behaviors";
import {expect} from "vitest";
import {OWNER_POOL,catalogMap} from "@b5/card-catalog";
import {currentAbility} from "@b5/engine-kernel";
import type {CardDefinition} from "@b5/rules-api";
import {HUMAN,NARN,factionOf,must,play,startAction} from "./helpers";
import {injectCard} from "./card-matrix/inject";
import {chooseAction,conflictFor} from "./passive-wave-fixtures";
export const elderFleetIds=["owner:1333","owner:1334","owner:1335","owner:1632","owner:1642"];
export const elderFleetCard=(id:string)=>OWNER_POOL.find(c=>c.id===id)!;
export function elderFleetSetup(id:string,enter=true){
 const engine=startAction(),definition=elderFleetCard(id),seat=factionOf(engine,HUMAN),mark=definition.printedRace==="Shadow"?"shadow":"vorlon";
 seat.influenceRating=80;seat.appliedInfluence=0;engine.state.shadowWar=true;
 const sponsor=engine.state.instances[seat.ambassadorInstanceId!];sponsor.marks={[mark]:id==="owner:1644"?6:4};sponsor.rotated=false;
 const location=injectCard(engine,NARN,elderFleetCard(id==="owner:1334"?"owner:1367":"owner:1641"),"support");
 const subject=injectCard(engine,HUMAN,definition,"hand");
 const s={engine,definition,seat,sponsor,subject,location,mark};
 if(enter){must(chooseAction(engine,HUMAN,`sponsor:${subject.id}`));if(engine.state.pending?.resume.flow==="sponsor-pick")must(play(engine,HUMAN,sponsor.id));settleElder(s);}
 return s;
}
export function settleElder(s:ReturnType<typeof elderFleetSetup>){for(let i=0;i<20 && s.engine.state.pending?.kind==="response";i++)must(play(s.engine,s.engine.state.pending.chooserSeat,"decline"));}
export function elderPeer(s:ReturnType<typeof elderFleetSetup>,race=s.definition.printedRace!,seat=NARN,type:"fleet"|"character"="fleet"){
 const base=catalogMap().get(type==="fleet"?"fixture.human.cruiser":"fixture.human.diplomat")!;
 const def:CardDefinition={...base,id:`fixture.elder-${s.engine.state.nextSerial++}`,identityKey:`fixture.elder-${s.engine.state.nextSerial++}`,personalityKey:null,printedRace:race,printedAbilities:type==="fleet"?{military:12}:{leadership:4,diplomacy:6},boldTraits:[]};
 s.engine["deps"].catalog.set(def.id,def);return injectCard(s.engine,seat,def,"support");
}
export function elderMilitary(s:ReturnType<typeof elderFleetSetup>,id=s.subject.id){const c=s.engine.state.instances[id];return currentAbility(s.engine.state,c,s.engine["deps"].catalog.get(c.definitionId)!,"military",s.engine["deps"].catalog);}
export function useElderAid(s:ReturnType<typeof elderFleetSetup>,target:string){must(chooseAction(s.engine,HUMAN,`activate:${s.subject.id}`));if(s.engine.state.pending?.resume.flow==="activate-target")must(play(s.engine,HUMAN,target));}
export function probeElderFleet(definition:CardDefinition,counterpart?:CardDefinition){
 const s=elderFleetSetup(definition.id);expect(s.subject.zone).toBe("support");expect(s.seat.appliedInfluence).toBe(definition.printedCost);
 const peer=counterpart?injectCard(s.engine,counterpart.primaryType==="enhancement"?HUMAN:NARN,counterpart,"support"):elderPeer(s);
 if(counterpart?.primaryType==="character"){
  expect(s.engine["fleetLeaderAllowed"](peer,s.subject)).toBe(!["owner:1334","owner:1632"].includes(definition.id) && s.engine["race"](peer)===definition.printedRace);return;
 }
 if(counterpart?.primaryType==="enhancement"){expect(s.engine["enhancementAttachmentLegal"](peer,s.subject)).toBe(false);return;}
 if(counterpart?.primaryType==="location"){
  s.location.zone="discard";expect(s.engine["sponsorBaseCost"](s.seat,definition)==="illegal").toBe(definition.id==="owner:1334"?!["Sleeping Z'ha'dum","Z'ha'dum Awakened"].includes(counterpart.name):definition.id==="owner:1632"?counterpart.printedRace!=="Vorlon":false);return;
 }
 if(counterpart?.primaryType==="conflict"){const c=conflictFor(s.engine,peer.id,"military");c.behaviorId=counterpart.behaviorRefsByRuleset["published-original-v1"];c.type=counterpart.subtypes.includes("Military")?"military":"intrigue";const gate=getBehavior(c.behaviorId)?.conflict?.requireFactionMarks;if(["owner:1335","owner:1642"].includes(definition.id) && (c.type!=="military" || gate?.mark!==s.mark))expect(s.engine["canParticipate"](s.subject,c,"support")).toBe(false);else expect(s.engine["markedFleetSupport"](s.subject,c)).toBe(c.type==="military" && gate?.mark===s.mark);return;}
 const before=elderMilitary(s,peer.id);
 if(["owner:1334","owner:1632"].includes(definition.id)){
  if(s.engine["race"](peer)!==definition.printedRace || counterpart?.primaryType && counterpart.primaryType!=="fleet"){expect(s.engine["activatedTargetLegal"](HUMAN,s.subject,s.engine["behavior"](s.subject)!.fleet!.activated!,peer)).toBe(false);return;}
  const amount=elderMilitary(s);useElderAid(s,peer.id);expect(elderMilitary(s,peer.id)).toBe(before+amount);expect(s.engine.state.conflicts.some(c=>c.commitments.some(e=>e.instanceId===s.subject.id))).toBe(false);
 }else if(definition.id==="owner:1333"){s.subject.rotated=true;expect(elderMilitary(s,peer.id)).toBe(before-(s.engine["race"](peer)==="Shadow"?1:0));}
 else {expect(s.engine["resist"](s.subject,10,"military",false,peer,true)).toBe(10-(definition.id==="owner:1335"?3:definition.id==="owner:1644"?5:4));}
}
