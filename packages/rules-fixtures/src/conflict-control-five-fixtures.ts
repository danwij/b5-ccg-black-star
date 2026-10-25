import {expect} from "vitest";
import {getBehavior} from "@b5/card-behaviors";
import {Engine} from "@b5/engine-kernel";
import type {CardDefinition} from "@b5/rules-api";
import {powerSetup,HUMAN,NARN,must,play,chooseAction,conflictFor,injectCard} from "./power-basis-card-fixtures";
export const controlRefs:Record<string,string>={"owner:372":"event.directing-events","owner:646":"event.hollow-victory","owner:1107":"event.pointing-fingers","owner:1532":"event.this-was-a-mistake","owner:1549":"event.too-predictable"};
export const conflictControlIds=Object.keys(controlRefs);
export function addNarnTarget(s:Pick<ReturnType<typeof powerSetup>,"engine"|"catalog"|"other">,seatId="seat-narn-two"){
 const entry=structuredClone(s.other);entry.seatId=seatId;entry.factionId=seatId;entry.displayName=seatId;entry.ambassadorInstanceId=null;entry.influenceRating=20;s.engine.state.factions.push(entry);
 const definitions=[...s.catalog.values()].filter(c=>c.primaryType==="character" && c.printedRace==="Narn" && s.engine["identityAllows"](c)).sort((a,b)=>Number(b.startingAmbassador)-Number(a.startingAmbassador));
 const ambassador=injectCard(s.engine,seatId,definitions[0],"innerCircle");entry.ambassadorInstanceId=ambassador.id;return entry;
}

export function controlSetup(id="owner:646",peer?:CardDefinition){
 const s=powerSetup(id,"hand");for(const [key,ref]of Object.entries(controlRefs))s.catalog.set(key,{...s.catalog.get(key)!,behaviorRefsByRuleset:{"published-original-v1":ref}});
 s.seat.influenceRating=50;s.other.influenceRating=30;s.host.marks.vorlon=1;
 const conflict=conflictFor(s.engine,s.host.id,"diplomacy");conflict.commitments=[];conflict.initiationInfluenceCost=4;
 const physical=injectCard(s.engine,HUMAN,peer?.primaryType==="conflict"?peer:[...s.catalog.values()].find(c=>c.primaryType==="conflict" && c.behaviorRefsByRuleset["published-original-v1"]==="conflict.diplomacy")!,"support");
 conflict.cardInstanceId=physical.id;
 if(["owner:646","owner:1549"].includes(id)){conflict.origin="agenda";conflict.cardInstanceId=null;}
 if(id==="owner:1107"){
  conflict.targetFactionSeat=NARN;
  addNarnTarget(s);
 }
 return {...s,conflict,physical};
}
export function playControl(s:ReturnType<typeof controlSetup>,actor=HUMAN){
 must(chooseAction(s.engine,actor,`play:${s.subject.id}`));
 if(s.engine.state.pending?.resume.flow==="target")must(play(s.engine,actor,s.conflict.id));
 if(s.engine.state.pending?.resume.flow==="event-conflict-retarget")must(play(s.engine,actor,"seat-narn-two"));
}
export function reverseControl(s:ReturnType<typeof controlSetup>){
 const definition=[...s.catalog.values()].find(c=>c.behaviorRefsByRuleset["published-original-v1"]==="event.not-meant-to-be")!,event=injectCard(s.engine,NARN,definition,"hand");
 must(chooseAction(s.engine,NARN,`play:${event.id}`));if(s.engine.state.pending?.resume.flow==="target")must(play(s.engine,NARN,s.engine.state.eventPlays.find(p=>p.sourceInstanceId===s.subject.id)!.id));
}
export function snapshotControl(s:ReturnType<typeof controlSetup>){const restored=new Engine(s.engine.state.matchId,s.engine.state.manifest,[],1,{catalog:s.catalog},s.engine.snapshot());for(const seat of [HUMAN,NARN,"spectator"])expect(restored.project(seat)).toEqual(s.engine.project(seat));return restored;}
export {HUMAN,NARN,must,play,chooseAction,conflictFor,injectCard};

export function probeConflictControl(definition:CardDefinition,peer?:CardDefinition){
 let s=controlSetup(definition.id,peer);
 if(peer?.primaryType==="conflict"){
  const behavior=getBehavior(peer.behaviorRefsByRuleset["published-original-v1"])?.conflict;
  if(["owner:646","owner:1549"].includes(definition.id)){
   const printed={...s.conflict,origin:"card" as const,cardInstanceId:s.physical.id,behaviorId:peer.behaviorRefsByRuleset["published-original-v1"]??s.conflict.behaviorId};
   expect(s.engine["conflictControlTargetLegal"](HUMAN,s.engine["behavior"](s.subject)!.event!,printed)).toBe(false);
  }else{
   s.conflict.behaviorId=peer.behaviorRefsByRuleset["published-original-v1"]??s.conflict.behaviorId;
   s.conflict.type=behavior?.conflictType??s.conflict.type;s.conflict.automaticOpposition=behavior?.automaticOpposition??0;s.conflict.resolveFirst=behavior?.resolveFirst??false;s.conflict.multiSide=behavior?.multiSide??false;
   if(definition.id==="owner:1107" && !behavior?.targetFaction)s.conflict.targetFactionSeat=null;
   if(definition.id!=="owner:372" && !s.engine["conflictControlTargetLegal"](HUMAN,s.engine["behavior"](s.subject)!.event!,s.conflict)){
    expect(chooseAction(s.engine,HUMAN,`play:${s.subject.id}`).ok).toBe(false);s=controlSetup(definition.id);
   }
  }
 }
 if(definition.id==="owner:372"){
  const first=s.conflict,second={...structuredClone(first),id:"control-second",resolveFirst:false,resolveLast:false,declarationOrder:1};s.engine.state.conflicts.push(second);
  must(chooseAction(s.engine,HUMAN,`play:${s.subject.id}`));
  if(s.engine.state.pending?.resume.flow==="event-conflict-order")must(play(s.engine,HUMAN,second.id));
  expect(s.engine.state.conflictOrderEffects?.at(-1)?.conflictIds).toEqual(first.resolveFirst?[second.id]:[second.id,first.id]);
 }else{
  playControl(s);
  if(definition.id==="owner:646")expect(s.engine.state.conflictPolicies).toContainEqual(expect.objectContaining({kind:"no-conflict-gains",conflictId:s.conflict.id}));
  if(definition.id==="owner:1549")expect(s.conflict.status).toBe("canceled");
  if(definition.id==="owner:1107")expect(s.conflict.targetFactionSeat).toBe("seat-narn-two");
  if(definition.id==="owner:1532"){expect(s.conflict.status).toBe("canceled");expect(s.physical.zone).toBe("discard");}
 }
 snapshotControl(s);return s;
}
