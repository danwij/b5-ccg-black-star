import {expect} from "vitest";
import {Engine} from "@b5/engine-kernel";
import type {CardDefinition} from "@b5/rules-api";
import {getBehavior} from "@b5/card-behaviors";
import {powerSetup,HUMAN,NARN,must,play,chooseAction,injectCard,conflictFor,command} from "./power-basis-card-fixtures";
export const markPressureRefs:Record<string,string>={"owner:388":"enhancement.do-as-you-are-told","owner:1329":"character.shadow-contact","owner:1373":"character.sogayu","owner:1393":"enhancement.stasis","owner:1454":"character.techno-mage"};
export const markPressureIds=Object.keys(markPressureRefs);
export function markPressureSetup(id:string,enter=true){
 const s=powerSetup(id,"hand");for(const [key,ref]of Object.entries(markPressureRefs))s.catalog.set(key,{...s.catalog.get(key)!,behaviorRefsByRuleset:{"published-original-v1":ref}});
 s.seat.influenceRating=80;s.other.influenceRating=30;s.engine.state.vorlonInfluence=10;s.host.marks={};
 if(id==="owner:1329")s.host.marks.shadow=1;
 if(enter){must(chooseAction(s.engine,HUMAN,`sponsor:${s.subject.id}`));if(s.engine.state.pending?.resume.flow==="sponsor-pick")must(play(s.engine,HUMAN,s.host.id));}
 return {...s,definition:s.catalog.get(id)!};
}
export type MarkPressureSetup=ReturnType<typeof markPressureSetup>;
export function markPeer(s:MarkPressureSetup,seat=HUMAN,corporate=true,peer?:CardDefinition){
 const base=peer??s.catalog.get("fixture.human.diplomat")!,definition:CardDefinition=peer??{...base,id:`mark-peer-${s.engine.state.nextSerial++}`,identityKey:`mark-peer-${s.engine.state.nextSerial++}`,printedAbilities:{diplomacy:6,intrigue:6,leadership:4},boldTraits:corporate?["Corporate"]:[],printedMarks:{},printedRace:seat===HUMAN?"Human":"Narn"};s.catalog.set(definition.id,definition);return injectCard(s.engine,seat,definition,"support");
}
export function markedEvent(s:MarkPressureSetup,mark:"shadow"|"vorlon"="vorlon",actor=NARN,definition?:CardDefinition){
 const chosen=definition??[...s.catalog.values()].find(c=>c.primaryType==="event" && getBehavior(c.behaviorRefsByRuleset["published-original-v1"])?.event?.requireFactionMarks?.mark===mark && getBehavior(c.behaviorRefsByRuleset["published-original-v1"])?.event?.target==="none" && !getBehavior(c.behaviorRefsByRuleset["published-original-v1"])?.event?.rotateControlledCharacter && !getBehavior(c.behaviorRefsByRuleset["published-original-v1"])?.event?.chooseInfluence)!;
 const body=getBehavior(chosen.behaviorRefsByRuleset["published-original-v1"])?.event,need=body?.requireFactionMarks?.amount??1,amb=s.engine.state.instances[s.engine.state.factions.find(f=>f.seatId===actor)!.ambassadorInstanceId!];amb.marks[mark]=Math.max(need+2,amb.marks[mark]??0);const event=injectCard(s.engine,actor,chosen,"hand");return event;
}
export function triggerCorporate(s:MarkPressureSetup,target=markPeer(s)){
 target.normalDamage=30;s.engine["checkNeutralization"](target);s.engine["pump"]();return target;
}
export function snapshotMarkPressure(s:MarkPressureSetup){const engine=new Engine(s.engine.state.matchId,s.engine.state.manifest,[],1,{catalog:s.catalog},s.engine.snapshot());for(const actor of [HUMAN,NARN,"spectator"])expect(engine.project(actor)).toEqual(s.engine.project(actor));return engine;}
export function acceptedMarkedOccurrence(s:MarkPressureSetup,peer:CardDefinition){
 const card=injectCard(s.engine,NARN,peer,"support"),id=`accepted-${s.engine.state.nextSerial++}`,turn=s.engine.state.turn;
 if(peer.primaryType==="event")s.engine.state.eventPlays.push({id,sourceInstanceId:card.id,definitionId:peer.id,playerSeat:NARN,sequence:s.engine.state.sequence,turn,influencePaid:0,marksRequired:0,operationIds:[],reversed:false});
 else if(peer.primaryType==="aftermath")s.engine.state.aftermathPlays.push({id,definitionId:peer.id,playerSeat:NARN,sequence:s.engine.state.sequence,turn,conflictId:"accepted-conflict",operationIds:[],targets:[],opsJson:"[]",reversed:false});
 else if(peer.primaryType==="conflict"){const conflict=conflictFor(s.engine,s.host.id);conflict.cardInstanceId=card.id;conflict.behaviorId=peer.behaviorRefsByRuleset["published-original-v1"];conflict.initiatedTurn=turn;conflict.faceDown=false;}
 else if(peer.primaryType!=="contingency")(s.engine.state.sponsoredCardHistory??=[]).push({definitionId:peer.id,playerSeat:NARN,turn});
 else card.faceDown=true;
 s.engine["pump"]();return card;
}
export function probeMarkPressure(definition:CardDefinition,peer?:CardDefinition){
 const s=markPressureSetup(definition.id);
 if(peer && ["owner:1329","owner:1454"].includes(definition.id)){
   const vorlon=s.engine["definitionPlayedMark"](peer.id,"vorlon"),shadow=s.engine["definitionPlayedMark"](peer.id,"shadow"),played=peer.primaryType!=="contingency";
   acceptedMarkedOccurrence(s,peer);
   if(definition.id==="owner:1329")expect(s.subject.rotated).toBe(Boolean(played && vorlon));
   else expect(s.subject.normalDamage).toBe(played && (vorlon||shadow)?1:0);
   return s;
 }

 if(definition.id==="owner:388"){s.host.marks={shadow:4,vorlon:3};s.seat.unrest=0;s.engine.state.turn++;s.engine["beginReady"]();expect(s.seat.unrest).toBe(3);}
 if(definition.id==="owner:1393"){s.host.marks.vorlon=3;s.seat.appliedInfluence=0;s.engine["applyEndReadyMarkPayments"]();expect(s.seat.appliedInfluence).toBe(3);}
 if(definition.id==="owner:1373"){const target=markPeer(s,HUMAN,true,peer?.primaryType==="character"?peer:undefined);const corporate=s.engine["effectiveBoldTraits"](target).some(t=>/\bCorporate\b/i.test(t));triggerCorporate(s,target);if(corporate){expect(s.engine.state.pending?.resume.flow).toBe("corporate-promotion");must(play(s.engine,HUMAN,"promote"));expect(s.subject.zone).toBe("innerCircle");}else expect(s.engine.state.pending?.resume.flow).not.toBe("corporate-promotion");}
 if(definition.id==="owner:1329"){expect(s.engine["requiredPlayMarks"]({mark:"vorlon",amount:1})).toBe(2);const event=markedEvent(s);must(chooseAction(s.engine,NARN,`play:${event.id}`));expect(s.subject.rotated).toBe(true);expect(s.engine["requiredPlayMarks"]({mark:"vorlon",amount:1})).toBe(1);}
 if(definition.id==="owner:1454"){const event=markedEvent(s);must(chooseAction(s.engine,NARN,`play:${event.id}`));expect(s.subject.normalDamage).toBe(1);s.host.marks.shadow=1;s.engine["pump"]();expect(s.subject.zone).toBe("discard");}
 return s;
}
export {HUMAN,NARN,must,play,chooseAction,injectCard,conflictFor,command};
